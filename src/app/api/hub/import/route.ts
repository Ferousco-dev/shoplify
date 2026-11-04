import { NextResponse, after } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { parseImportCsv, advanceImportBatch } from "@/lib/hub/csv-import";

export const runtime = "nodejs";

const MAX_ROWS = 500;

/**
 * POST /api/hub/import — turn a CSV of supplier links into a queue.
 * Body: { csv: string, filename?: string }
 *
 * Rows are queued, not generated inline: the first product starts immediately
 * and each subsequent one begins when the previous finishes generating.
 */
export async function POST(req: Request) {
  const store = await requireStore();
  if ("error" in store) {
    return NextResponse.json({ error: store.error }, { status: store.status });
  }

  const body = await req.json().catch(() => ({}));
  const csv = typeof body.csv === "string" ? body.csv : "";
  const filename = typeof body.filename === "string" ? body.filename.slice(0, 200) : null;

  if (!csv.trim()) {
    return NextResponse.json({ error: "CSV file is empty" }, { status: 400 });
  }

  const { rows, skipped } = parseImportCsv(csv);
  if (rows.length === 0) {
    return NextResponse.json(
      {
        error:
          "No supplier links found. Give each product a row with a 1688, Amazon, or other supplier URL.",
      },
      { status: 400 },
    );
  }
  if (rows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `That file has ${rows.length} products. Import up to ${MAX_ROWS} at a time.` },
      { status: 400 },
    );
  }

  const { data: batch, error: batchError } = await supabaseAdmin
    .from("hub_import_batches")
    .insert({ store_id: store.storeId, filename, total: rows.length, status: "running" })
    .select("id")
    .single();
  if (batchError || !batch) {
    return NextResponse.json(
      { error: `Could not start the import. ${batchError?.message ?? ""}`.trim() },
      { status: 500 },
    );
  }

  const { error: rowsError } = await supabaseAdmin.from("hub_import_rows").insert(
    rows.map((r, i) => ({
      batch_id: batch.id,
      store_id: store.storeId,
      position: i,
      title: r.title ?? null,
      url_1688: r.url1688 ?? null,
      url_amazon: r.urlAmazon ?? null,
      url_supplier: r.urlSupplier ?? null,
      status: "pending",
    })),
  );
  if (rowsError) {
    await supabaseAdmin.from("hub_import_batches").delete().eq("id", batch.id);
    return NextResponse.json({ error: rowsError.message }, { status: 500 });
  }

  // Kick the queue after responding so the upload returns immediately.
  after(async () => {
    try {
      await advanceImportBatch(store.storeId);
    } catch (e) {
      console.error("[hub-import] initial advance failed:", (e as Error).message);
    }
  });

  return NextResponse.json({ ok: true, batchId: batch.id, queued: rows.length, skipped });
}

/**
 * GET /api/hub/import — the latest batches and their rows, for the progress view.
 */
export async function GET() {
  const store = await requireStore();
  if ("error" in store) {
    return NextResponse.json({ error: store.error }, { status: store.status });
  }

  const { data: batches } = await supabaseAdmin
    .from("hub_import_batches")
    .select("id, filename, total, status, created_at")
    .eq("store_id", store.storeId)
    .order("created_at", { ascending: false })
    .limit(5);

  const ids = (batches ?? []).map((b) => b.id);
  const { data: rows } = ids.length
    ? await supabaseAdmin
        .from("hub_import_rows")
        .select("id, batch_id, position, title, product_id, status, error")
        .in("batch_id", ids)
        .order("position", { ascending: true })
    : { data: [] as never[] };

  return NextResponse.json({
    batches: (batches ?? []).map((b) => ({
      ...b,
      rows: (rows ?? []).filter((r) => r.batch_id === b.id),
    })),
  });
}
