import { NextResponse, after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { ingestSupplierProduct } from "@/lib/hub/ingest-supplier";
import { enqueueAnglesForReview } from "@/lib/hub/generate-standard";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import { getStoreKeys, runWithStoreKeys } from "@/lib/hub/key-context";

export const runtime = "nodejs";
// Scraping 1688 + Amazon actors can take a couple of minutes.
export const maxDuration = 300;

/**
 * Airtable CSV-import webhook — the client imports a CSV of supplier links into
 * Airtable; an Airtable Automation ("when record created" → Send request) POSTs
 * each new record here. We scrape the row's URLs (1688 + Amazon primary, any
 * other link via the general scraper), bind the product to that exact Airtable
 * record (so images/status sync back into the SAME row), and auto-run the
 * standard 21-shot generation.
 *
 * Payload (tolerant): { secret?, recordId?, fields?: {...} } — or the URL keys
 * at the top level. URL fields are matched loosely by name: /amazon/ → Amazon,
 * /1688/ → 1688, /(supplier|aliexpress|alibaba|custom|other|url|link)/ → general.
 */
// Reachability probe — open this URL in a browser (or from Airtable) to confirm
// the endpoint is live and whether a webhook secret is configured. Never leaks
// the secret itself.
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await ctx.params;
  return NextResponse.json({
    ok: true,
    endpoint: "airtable-import",
    storeId,
    secretConfigured: Boolean(
      process.env.AIRTABLE_WEBHOOK_SECRET ||
        process.env.RUNNER_SECRET ||
        process.env.SESSION_SECRET,
    ),
    hint: 'POST here from an Airtable "Send request" action with header x-hub-secret.',
  });
}

/** Constant-time secret comparison (avoids leaking length/first-diff via timing). */
function secretsMatch(got: string, expected: string): boolean {
  if (!expected || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await ctx.params;

  // Per-store secret closes the cross-tenant hole. The global secret alone lets
  // anyone holding it POST to ANY storeId (storeId comes from the URL). If a store
  // sets its own secret (store_integrations.config.webhook_secret) that secret is
  // REQUIRED for this store and the global no longer works for it, so a leaked
  // global secret can't reach a locked-down tenant. Stores without one still
  // accept the global secret (backward compatible) — set a per-store secret to
  // lock a tenant down.
  const { data: integ } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", storeId)
    .eq("integration_type", "airtable")
    .maybeSingle();
  const perStoreSecret =
    (integ?.config as { webhook_secret?: string } | null)?.webhook_secret?.trim() || "";
  const globalSecret =
    process.env.AIRTABLE_WEBHOOK_SECRET ||
    process.env.RUNNER_SECRET ||
    process.env.SESSION_SECRET ||
    "";
  const secretExpected = perStoreSecret || globalSecret;
  const url = new URL(req.url);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const secretGot =
    req.headers.get("x-hub-secret") ||
    url.searchParams.get("secret") ||
    (typeof body.secret === "string" ? body.secret : "");
  // Log every arrival so a misconfigured automation is diagnosable from server
  // logs instead of looking like the request "never reached us".
  console.log(
    `[airtable-import] POST store=${storeId} secretPresent=${Boolean(secretGot)} fieldKeys=${Object.keys(body).length}`,
  );
  if (!secretExpected) {
    console.error(
      "[airtable-import] rejected: no webhook secret configured on the server (set AIRTABLE_WEBHOOK_SECRET)",
    );
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!secretsMatch(secretGot, secretExpected)) {
    console.error(
      `[airtable-import] rejected: secret mismatch for store=${storeId} (got ${secretGot ? "a value" : "nothing"}; check the x-hub-secret in the Airtable action matches ${perStoreSecret ? "the store's configured webhook secret" : "AIRTABLE_WEBHOOK_SECRET"})`,
    );
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("id, is_active")
    .eq("id", storeId)
    .maybeSingle();
  if (!store || !store.is_active) {
    return NextResponse.json({ error: "Store not found or inactive" }, { status: 404 });
  }

  // Record fields may arrive nested under `fields` (Airtable automation) or flat.
  const fields = {
    ...(typeof body.fields === "object" && body.fields ? (body.fields as Record<string, unknown>) : {}),
    ...body,
  };
  const recordId =
    (typeof body.recordId === "string" && body.recordId) ||
    (typeof body.id === "string" && body.id) ||
    (typeof fields.recordId === "string" && (fields.recordId as string)) ||
    null;

  const pick = (re: RegExp): string => {
    for (const [k, v] of Object.entries(fields)) {
      if (typeof v === "string" && re.test(k) && /^https?:\/\//.test(v.trim())) return v.trim();
    }
    return "";
  };
  const urlAmazon =
    (typeof fields.urlAmazon === "string" && fields.urlAmazon) || pick(/amazon/i);
  const url1688 =
    (typeof fields.url1688 === "string" && fields.url1688) || pick(/1688/i);
  const urlSupplier =
    (typeof fields.urlSupplier === "string" && fields.urlSupplier) ||
    pick(/aliexpress|alibaba|supplier|custom|other/i) ||
    // last resort: ANY url-ish field not already claimed
    ((): string => {
      const u = pick(/url|link/i);
      return u && u !== urlAmazon && u !== url1688 ? u : "";
    })();

  if (!url1688 && !urlAmazon && !urlSupplier) {
    return NextResponse.json(
      { error: "No supplier URL found in the record (looked for Amazon / 1688 / other link fields)" },
      { status: 400 },
    );
  }

  try {
    // Scrape + merge with the store's own keys in context (copy cleanup uses AI).
    const result = await runWithStoreKeys(await getStoreKeys(storeId), () =>
      ingestSupplierProduct({
        storeId,
        url1688: url1688 || undefined,
        urlAmazon: urlAmazon || undefined,
        urlSupplier: urlSupplier || undefined,
      }),
    );

    // Bind to the originating Airtable row so the sync patches THAT record.
    if (recordId) {
      const { data: prod } = await supabaseAdmin
        .from("products")
        .select("attributes")
        .eq("id", result.productId)
        .maybeSingle();
      await supabaseAdmin
        .from("products")
        .update({
          attributes: {
            ...((prod?.attributes as Record<string, unknown>) ?? {}),
            airtable_record_id: recordId,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", result.productId);
    }

    // Auto-run the full standard set (enqueue inserts jobs, sets Generating,
    // kicks the runner), then mirror the scraped state back to Airtable.
    after(async () => {
      try {
        await enqueueAnglesForReview(storeId, result.productId);
        await syncProductToAirtable(storeId, result.productId);
      } catch (e) {
        console.error("[airtable-import] auto-run failed:", (e as Error).message);
      }
    });

    return NextResponse.json({
      ok: true,
      productId: result.productId,
      sku: result.preview.sku,
      images: result.preview.images.length,
      generating: true,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
