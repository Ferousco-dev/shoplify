import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import type { HubStatus } from "@/lib/hub/constants";

export const runtime = "nodejs";

/**
 * POST /api/hub/products/[id]/stop — stop an in-flight generation.
 *
 * Removes every QUEUED job (the shots not started yet). A job already
 * "generating" is left alone: it is a paid engine call in progress and will
 * finish on its own. Any images already produced are kept. The product drops
 * out of the "generating" state so it stops looking busy and the queue stops
 * advancing it.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const { data: cancelled } = await supabaseAdmin
    .from("hub_generation_jobs")
    .delete()
    .eq("product_id", id)
    .eq("store_id", auth.storeId)
    .eq("status", "queued")
    .select("id");

  // Any finished image opens the review; otherwise the product goes back to Live
  // so it can be re-run cleanly.
  const { count: doneCount } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("product_id", id)
    .eq("status", "done");

  await supabaseAdmin
    .from("products")
    .update({
      hub_status: ((doneCount ?? 0) > 0 ? "image_review" : "live") as HubStatus,
      hub_generation_status: "stopped",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", auth.storeId);

  return NextResponse.json({ ok: true, cancelled: (cancelled ?? []).length });
}
