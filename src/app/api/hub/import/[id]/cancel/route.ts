import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";

/**
 * POST /api/hub/import/[id]/cancel — stop a running import.
 *
 * Only rows that have not started are cancelled. A product already generating is
 * left alone: its images are already being paid for, so it finishes and lands in
 * Image Review like any other.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const store = await requireStore();
  if ("error" in store) {
    return NextResponse.json({ error: store.error }, { status: store.status });
  }
  const { id } = await ctx.params;

  const { data: batch } = await supabaseAdmin
    .from("hub_import_batches")
    .select("id")
    .eq("id", id)
    .eq("store_id", store.storeId)
    .maybeSingle();
  if (!batch) return NextResponse.json({ error: "Import not found" }, { status: 404 });

  const { data: cancelled } = await supabaseAdmin
    .from("hub_import_rows")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("batch_id", id)
    .eq("status", "pending")
    .select("id");

  await supabaseAdmin
    .from("hub_import_batches")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id);

  return NextResponse.json({ ok: true, cancelled: (cancelled ?? []).length });
}
