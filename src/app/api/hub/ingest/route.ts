import { NextResponse, after } from "next/server";
import { requireStore } from "@/lib/session";
import { ingestSupplierProduct } from "@/lib/hub/ingest-supplier";
import { enqueueAnglesForReview } from "@/lib/hub/generate-standard";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { readIntake } from "@/lib/hub/intake";

// The scrape (Apify actors + content crawl, with retries) is awaited before we
// respond and can run well past a minute. Without this the route inherits the
// short serverless default and gets torn down mid-scrape — leaving the paste
// looking like "nothing happened". ingest-supplier is written to a ~300s budget.
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST /api/hub/ingest — scrape supplier URLs and create/update a merged Hub
 * product. Accepts a 1688 URL, an Amazon URL, and/or ANY other supplier URL
 * (AliExpress / Alibaba / custom store), scraped with the general crawler.
 * Returns the product id + a preview for the operator to review before generating.
 */
export async function POST(req: Request) {
  const store = await requireStore();
  if ("error" in store) {
    return NextResponse.json({ error: store.error }, { status: store.status });
  }

  const body = await req.json().catch(() => ({}));
  const url1688 = typeof body.url1688 === "string" ? body.url1688.trim() : "";
  const urlAmazon = typeof body.urlAmazon === "string" ? body.urlAmazon.trim() : "";
  // Any other supplier URL — accept `urlSupplier`, or a generic `url` alias.
  const urlSupplier =
    typeof body.urlSupplier === "string"
      ? body.urlSupplier.trim()
      : typeof body.url === "string"
      ? body.url.trim()
      : "";

  if (!url1688 && !urlAmazon && !urlSupplier) {
    return NextResponse.json(
      { error: "Provide a 1688, Amazon, or other supplier URL" },
      { status: 400 },
    );
  }

  // Auto-generate by default: paste a link + Start → scrape AND immediately start
  // the product angles; the rest of the set follows the person's approval of
  // them (enqueueAnglesForReview). Pass autoGenerate:false to only scrape and
  // review first.
  const autoGenerate = body.autoGenerate !== false;

  try {
    const result = await ingestSupplierProduct({
      storeId: store.storeId,
      url1688: url1688 || undefined,
      urlAmazon: urlAmazon || undefined,
      urlSupplier: urlSupplier || undefined,
    });
    // Scrape-only runs open on the Setup checkpoint: nothing generates until the person has confirmed
    // photos, sizing and use and approved the angles. A product that already moved past setup is left alone.
    if (!autoGenerate) {
      const { updateAttrs } = await import("@/lib/hub/product-attrs");
      await updateAttrs(result.productId, (attrs) => (readIntake(attrs) ? null : { ...attrs, intake: { stage: "setup" } }), { storeId: store.storeId });
    }
    // Mirror to Airtable immediately, before a single image exists.
    //
    // The queue only syncs once the whole set settles (queue.ts gates on
    // `active === 0`), which is right for avoiding 21 writes — but it meant a
    // product added from a link was INVISIBLE in Airtable for the ~hour it
    // takes to generate, and invisible forever if the run never finished. The
    // client treats Airtable as the source of truth, so the row needs to exist
    // from minute one with the name, SKU, measurements and source images.
    after(async () => {
      try {
        await syncProductToAirtable(store.storeId, result.productId);
      } catch (e) {
        console.error("[ingest] airtable seed failed:", (e as Error).message);
      }
    });

    if (autoGenerate) {
      after(async () => {
        try {
          // Auto-generate on paste is an AUTOMATIC trigger, so use skipIfActive —
          // same as the webhook and CSV paths. Without it, a double-submitted Start
          // (two POSTs for the same URL upsert one product but each force-enqueue a
          // full set) leaves ~42 live jobs at the same version. skipIfActive makes
          // the second a no-op once the first set is in flight.
          await enqueueAnglesForReview(store.storeId, result.productId);
        } catch (e) {
          console.error("[ingest] auto-generate failed:", (e as Error).message);
        }
      });
    }
    return NextResponse.json({ ok: true, generating: autoGenerate, ...result });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
