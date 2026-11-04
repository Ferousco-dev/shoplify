import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Stalled-queue recovery sweep.
 *
 * The generation runner chains one job to the next in-process (run-next →
 * after() → run-next). If that chain ever breaks — the process is killed
 * mid-batch, a deploy rolls the instance, a self-kick fetch fails — the batch is
 * orphaned: jobs sit "queued" (or stuck "generating") with the product on
 * "generating" and nothing left to advance them. Nothing self-heals because the
 * only thing that calls the runner is the runner.
 *
 * This endpoint is the external heartbeat. Point ANY scheduler at it every few
 * minutes (Netlify scheduled function, Vercel cron, an uptime monitor, curl in
 * cron). For each store that has pending work but no recent job activity, it
 * re-kicks the runner; the runner's own reclaimStaleJobs() then requeues any job
 * stranded in "generating" and the chain drains as normal.
 *
 * Safe to over-call: a store whose chain is actively progressing (a job updated
 * within the stale window) is skipped, so this never double-runs a live batch.
 */
export async function POST(req: Request) {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  if (!secret || req.headers.get("x-runner-secret") !== secret) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return runSweep(new URL(req.url).origin, secret);
}

/**
 * GET is for the Vercel Cron in vercel.json — the built-in safety net that fires
 * on a schedule so a dropped runner hand-off never leaves the queue frozen. It
 * authorises a genuine Vercel cron invocation (user-agent) or a bearer secret;
 * the action itself (advance existing jobs) is idempotent and exposes no data.
 */
export async function GET(req: Request) {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  const ua = req.headers.get("user-agent") || "";
  const authz = req.headers.get("authorization") || "";
  const cronSecret = process.env.CRON_SECRET;
  const ok =
    ua.includes("vercel-cron") ||
    (cronSecret && authz === `Bearer ${cronSecret}`) ||
    (secret && authz === `Bearer ${secret}`);
  if (!ok) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return runSweep(new URL(req.url).origin, secret);
}

async function runSweep(origin: string, secret: string) {
  // A store with pending work is considered stalled if nothing has touched its
  // jobs within this window (an active chain updates a job every generation).
  const staleMs = Number(process.env.HUB_SWEEP_STALE_MS) || 180_000; // 3 min
  const cutoff = new Date(Date.now() - staleMs).toISOString();

  const { data: pending, error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("store_id, status, updated_at")
    .in("status", ["queued", "generating"]);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  type Agg = { hasQueued: boolean; staleGenerating: boolean; latest: string };
  const byStore = new Map<string, Agg>();
  for (const j of pending ?? []) {
    const storeId = j.store_id as string;
    const updated = (j.updated_at as string) ?? "";
    const s = byStore.get(storeId) ?? { hasQueued: false, staleGenerating: false, latest: "" };
    if (j.status === "queued") s.hasQueued = true;
    if (j.status === "generating" && updated < cutoff) s.staleGenerating = true;
    if (updated > s.latest) s.latest = updated;
    byStore.set(storeId, s);
  }

  const kicked: string[] = [];
  const skipped: string[] = [];
  for (const [storeId, s] of byStore) {
    if (!s.hasQueued && !s.staleGenerating) continue; // nothing actionable
    if (s.latest > cutoff) {
      skipped.push(storeId); // chain is actively progressing — leave it alone
      continue;
    }
    kicked.push(storeId);
    after(async () => {
      await fetch(`${origin}/api/hub/jobs/run-next`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-runner-secret": secret },
        body: JSON.stringify({ storeId }),
      }).catch((e) => console.error(`[hub-sweep] re-kick failed for ${storeId}:`, e));
    });
  }

  // Everything below is best-effort background work: import recovery, storage GC,
  // and theme-access checks. None of it should hold open the HTTP response — the
  // only hard requirement is that the runner kick happens synchronously (above).
  // Move all of it into after() so the response returns immediately and the
  // 60-second function budget is never exhausted by slow Shopify / Apify calls.
  after(async () => {
    // CSV imports strand in ways the job sweep above cannot see (a scrape that died
    // before creating any job leaves no job to find). Recover those too.
    try {
      const { sweepImports } = await import("@/lib/hub/csv-import");
      await sweepImports();
    } catch (e) {
      console.error("[hub-sweep] import sweep failed:", (e as Error).message);
    }

    // Storage garbage collection.
    if (process.env.HUB_STORAGE_GC === "1") {
      try {
        const { sweepStorage } = await import("@/lib/hub/storage-gc");
        const r = await sweepStorage({ dryRun: false });
        if (r.deleted)
          console.log(
            `[hub-sweep] storage GC freed ${(r.deletedBytes / 1024 / 1024).toFixed(1)} MB (${r.deleted} objects)`,
          );
        for (const e of r.errors) console.error(`[hub-sweep] storage GC: ${e}`);
      } catch (e) {
        console.error("[hub-sweep] storage GC failed:", (e as Error).message);
      }
    }

    // Retention: drop old regenerated versions nobody approved or pushed. Opt-in (HUB_PRUNE_VERSIONS=1).
    if (process.env.HUB_PRUNE_VERSIONS === "1") {
      try {
        const { pruneSupersededVersions } = await import("@/lib/hub/storage-gc");
        const r = await pruneSupersededVersions({ dryRun: false });
        if (r.pruned) console.log(`[hub-sweep] pruned ${r.pruned} superseded image version(s)`);
        for (const e of r.errors) console.error(`[hub-sweep] prune: ${e}`);
      } catch (e) {
        console.error("[hub-sweep] prune failed:", (e as Error).message);
      }
    }

    // Database retention: run Neon prune routine (cleans unapproved jobs > 7 days, batches > 14 days)
    try {
      const { getDbPool } = await import("@/lib/neon-client");
      await getDbPool().query("SELECT prune_old_temp_records()");
      console.log("[hub-sweep] database retention routine executed successfully");
    } catch (e) {
      console.error("[hub-sweep] database retention routine failed:", (e as Error).message);
    }

    // Theme namespace watch.
    try {
      await watchThemeAccess();
    } catch (e) {
      console.error("[hub-sweep] theme watch failed:", (e as Error).message);
    }
  });

  return NextResponse.json({ ok: true, kicked, skipped, stores: byStore.size });
}


/**
 * Check whether theme access has been granted yet, and audit once it has.
 *
 * Self-terminating on purpose. The flag `theme_namespace_done` is written to
 * store_integrations the first time the audit comes back with nothing stale,
 * and a store carrying that flag is skipped forever after. A watcher that keeps
 * pinging after the work is finished is a watcher people turn off.
 */
async function watchThemeAccess(): Promise<{ checked: number; granted: string[]; stale: number }> {
  const { getShopifyToken } = await import("@/lib/shopify-token");
  const { hasThemeAccess, listThemes, auditThemeBindings, hasTemplate } = await import("@/lib/hub/theme");
  const { TEMPLATE_SUFFIX } = await import("@/lib/hub/spec");

  const { data: stores } = await supabaseAdmin
    .from("stores")
    .select("id, shop_domain")
    .eq("is_active", true);

  const granted: string[] = [];
  let checked = 0;
  let stale = 0;

  for (const s of stores ?? []) {
    const domain = s.shop_domain as string;
    if (!domain || domain === "local.dev") continue;

    // The flag lives in the existing `config` JSONB, not a new column: adding a
    // column for a one-off migration flag means a schema change on a live
    // database for something that stops mattering the moment it is true.
    const { data: integ } = await supabaseAdmin
      .from("store_integrations")
      .select("id, config")
      .eq("store_id", s.id as string)
      .eq("integration_type", "theme")
      .maybeSingle();
    if ((integ?.config as { namespace_done?: boolean } | null)?.namespace_done) continue;

    checked++;
    let creds: { shopDomain: string; accessToken: string };
    try {
      creds = { shopDomain: domain, accessToken: await getShopifyToken(domain) };
    } catch {
      continue;
    }

    const access = await hasThemeAccess(creds);
    if (!access.ok) {
      console.log(`[hub-sweep] ${domain}: theme access still pending. ${access.reason ?? ""}`);
      continue;
    }
    granted.push(domain);

    const themes = await listThemes(creds);
    const live = themes.find((t) => t.role === "MAIN");
    if (!live) continue;

    const bindings = await auditThemeBindings(creds, live.id);
    const staleOnes = bindings.filter((b) => b.stale);
    stale += staleOnes.length;

    const tpl = await hasTemplate(creds, live.id, TEMPLATE_SUFFIX);
    console.log(
      `[hub-sweep] ${domain}: THEME ACCESS GRANTED. ` +
        `${bindings.length} metafield binding(s), ${staleOnes.length} on the old namespace. ` +
        `product.${TEMPLATE_SUFFIX} present: ${tpl ? "yes" : "NO"}.`,
    );
    for (const b of staleOnes.slice(0, 40)) {
      console.log(`    ${b.file}:${b.line}  ${b.match}  ->  ${b.replacement}`);
    }

    if (!staleOnes.length) {
      // Nothing left to repoint: the job is done, so stop watching this store.
      if (integ?.id) {
        await supabaseAdmin
          .from("store_integrations")
          .update({
            config: { ...((integ.config as Record<string, unknown>) ?? {}), namespace_done: true },
            updated_at: new Date().toISOString(),
          })
          .eq("id", integ.id as string);
      } else {
        await supabaseAdmin.from("store_integrations").insert({
          store_id: s.id as string,
          integration_type: "theme",
          config: { namespace_done: true },
        });
      }
      console.log(`[hub-sweep] ${domain}: theme namespace is clean, watch disabled.`);
    }
  }

  return { checked, granted, stale };
}
