import { supabaseAdmin } from "@/lib/supabase-admin";
import { ingestSupplierProduct } from "@/lib/hub/ingest-supplier";
import { enqueueAnglesForReview } from "@/lib/hub/generate-standard";
export { parseCsv, parseImportCsv, type ParsedImportRow } from "@/lib/hub/csv-parse";

/**
 * CSV bulk import — queue many products from one spreadsheet.
 *
 * This is NOT the retired Project-1 CSV pipeline (removed in "chore: remove the
 * Project-1 CSV pipeline"). It is a feeder for the CURRENT hub flow: each CSV row
 * is just the supplier link(s) you would otherwise paste on Add Product.
 *
 * The queue is worked ONE PRODUCT AT A TIME:
 *   scrape → enqueue the 21-shot set → Image Review → notify → next row.
 *
 * Deliberately, the next row starts as soon as the previous product finishes
 * GENERATING, not when it is approved. Approval is a human step that can happen
 * hours later; blocking the queue on it would stall an overnight batch. Finished
 * products wait in Image Review for as long as needed.
 */

export type ImportRowStatus =
  | "pending"
  | "ingesting"
  | "generating"
  | "ready"
  | "failed"
  | "cancelled";

/* ────────────────────────── batch runner ────────────────────────── */

type DbRow = {
  id: string;
  batch_id: string;
  position: number;
  title: string | null;
  url_1688: string | null;
  url_amazon: string | null;
  url_supplier: string | null;
};

async function touchBatch(batchId: string, patch: Record<string, unknown> = {}) {
  await supabaseAdmin
    .from("hub_import_batches")
    .update({ updated_at: new Date().toISOString(), ...patch })
    .eq("id", batchId);
}

/**
 * Drive the queue forward. Safe to call from anywhere, any number of times:
 * a row is claimed atomically, so concurrent callers cannot double-start a
 * product, and the call is a no-op while a product is still generating.
 */
export async function advanceImportBatch(storeId: string): Promise<void> {
  // Only one product in flight per store, across ALL batches.
  const { data: busy } = await supabaseAdmin
    .from("hub_import_rows")
    .select("id")
    .eq("store_id", storeId)
    .in("status", ["ingesting", "generating"])
    .limit(1);
  if (busy && busy.length > 0) return;

  const { data: batches } = await supabaseAdmin
    .from("hub_import_batches")
    .select("id")
    .eq("store_id", storeId)
    .eq("status", "running")
    .order("created_at", { ascending: true });

  for (const batch of batches ?? []) {
    const { data: next } = await supabaseAdmin
      .from("hub_import_rows")
      .select("id, batch_id, position, title, url_1688, url_amazon, url_supplier")
      .eq("batch_id", batch.id)
      .eq("status", "pending")
      .order("position", { ascending: true })
      .limit(1);

    const row = (next ?? [])[0] as DbRow | undefined;
    if (!row) {
      // Nothing left pending — close the batch if nothing is in flight either.
      const { data: rest } = await supabaseAdmin
        .from("hub_import_rows")
        .select("id")
        .eq("batch_id", batch.id)
        .in("status", ["pending", "ingesting", "generating"])
        .limit(1);
      if (!rest || rest.length === 0) await touchBatch(batch.id, { status: "done" });
      continue;
    }

    // Atomic claim — only the caller that flips pending→ingesting proceeds.
    const { data: claimed } = await supabaseAdmin
      .from("hub_import_rows")
      .update({ status: "ingesting", updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id");
    if (!claimed || claimed.length === 0) return; // someone else took it

    await startRow(storeId, row);
    return; // one product at a time
  }
}

async function startRow(storeId: string, row: DbRow): Promise<void> {
  try {
    const result = await ingestSupplierProduct({
      storeId,
      url1688: row.url_1688 || undefined,
      urlAmazon: row.url_amazon || undefined,
      urlSupplier: row.url_supplier || undefined,
    });

    await supabaseAdmin
      .from("hub_import_rows")
      .update({
        status: "generating",
        product_id: result.productId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);

    // Same reason as the manual path: the row must appear in Airtable now, not
    // an hour later when the images settle.
    try {
      const { syncProductToAirtable } = await import("@/lib/hub/airtable-sync");
      await syncProductToAirtable(storeId, result.productId);
    } catch (e) {
      console.error("[hub-import] airtable seed failed:", (e as Error).message);
    }

    const enq = await enqueueAnglesForReview(storeId, result.productId);
    await touchBatch(row.batch_id);

    // If enqueue was SKIPPED, no fresh jobs were inserted — the row is sitting on
    // "generating" but the generation queue will only ever call onProductGenerated
    // when a job of THIS product completes. If nothing is actually in flight (the
    // CSV points at a link already imported and finished — a common duplicate),
    // no job will ever fire, this row never settles, and advanceImportBatch treats
    // the store as busy forever, stalling every later row in every batch. Settle
    // it here. (When jobs ARE in flight from another trigger, leave it: their
    // completion fires onProductGenerated, which settles the row and advances.)
    if (enq.skipped) {
      const { count } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("id", { count: "exact", head: true })
        .eq("store_id", storeId)
        .eq("product_id", result.productId)
        .in("status", ["queued", "generating"]);
      if (!count) {
        await settleRow(storeId, result.productId, "ready"); // also advances the batch
      }
    }
  } catch (e) {
    const message = (e as Error).message?.slice(0, 500) || "import failed";
    console.error(`[hub-import] row ${row.position} failed:`, message);
    await supabaseAdmin
      .from("hub_import_rows")
      .update({ status: "failed", error: message, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    await touchBatch(row.batch_id);
    // A bad link must not stall the rest of the spreadsheet.
    await advanceImportBatch(storeId);
  }
}

/**
 * Called when a product finishes generating (enters Image Review). Marks its
 * import row done and releases the queue for the next product. No-op for
 * products that did not come from a CSV.
 */
export async function onProductGenerated(storeId: string, productId: string): Promise<void> {
  await settleRow(storeId, productId, "ready");
}

/**
 * Called when a product's generation settled with no usable image. The product
 * stays Live so it can be retried by hand; the queue moves on regardless.
 */
export async function onProductFailed(
  storeId: string,
  productId: string,
  reason: string,
): Promise<void> {
  await settleRow(storeId, productId, "failed", reason);
}

/**
 * Recovery heartbeat for imports, called from the stalled-queue sweep.
 *
 * Two ways a batch can strand, neither visible to the job sweep (which only
 * looks at generation jobs):
 *  - a row stuck "ingesting" because the scrape died before any job existed;
 *  - a running batch with nothing in flight because a kick was lost.
 */
export async function sweepImports(staleMs = 900_000): Promise<{ recovered: number }> {
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  let recovered = 0;

  const { data: stuck } = await supabaseAdmin
    .from("hub_import_rows")
    .select("id, store_id")
    .eq("status", "ingesting")
    .lt("updated_at", cutoff);

  for (const row of stuck ?? []) {
    await supabaseAdmin
      .from("hub_import_rows")
      .update({
        status: "failed",
        error: "Timed out while reading the supplier page",
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("status", "ingesting");
    recovered++;
  }

  // Backstop for the "generating" strand: a row can sit on "generating" with no
  // live generation job (enqueue was skipped for an already-finished duplicate,
  // or every job settled without onProductGenerated firing). Nothing else clears
  // it and it blocks the store's whole queue. If a stale "generating" row has no
  // queued/generating job for its product, settle it as ready so the batch moves.
  const { data: genStuck } = await supabaseAdmin
    .from("hub_import_rows")
    .select("id, store_id, product_id")
    .eq("status", "generating")
    .lt("updated_at", cutoff);

  for (const row of genStuck ?? []) {
    const productId = row.product_id as string | null;
    if (!productId) continue;
    const { count } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("id", { count: "exact", head: true })
      .eq("product_id", productId)
      .in("status", ["queued", "generating"]);
    if (!count) {
      await settleRow(row.store_id as string, productId, "ready"); // also advances
      recovered++;
    }
  }

  // Restart any running batch that has nothing in flight.
  const { data: batches } = await supabaseAdmin
    .from("hub_import_batches")
    .select("store_id")
    .eq("status", "running");
  for (const storeId of new Set((batches ?? []).map((b) => b.store_id as string))) {
    await advanceImportBatch(storeId);
  }

  return { recovered };
}

async function settleRow(
  storeId: string,
  productId: string,
  status: ImportRowStatus,
  error?: string,
): Promise<void> {
  const { data: rows } = await supabaseAdmin
    .from("hub_import_rows")
    .select("id, batch_id")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .in("status", ["ingesting", "generating"])
    .limit(1);

  const row = (rows ?? [])[0];
  if (!row) return;

  await supabaseAdmin
    .from("hub_import_rows")
    .update({
      status,
      ...(error ? { error: error.slice(0, 500) } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  await touchBatch(row.batch_id as string);

  await advanceImportBatch(storeId);
}
