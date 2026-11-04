import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { reviewRollup } from "@/lib/hub/review";

export const runtime = "nodejs";

/**
 * Reject a generated image. It stays in storage but is excluded from the
 * Shopify push (status → rejected). It can still be regenerated.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: job } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, product_id")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const { error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .update({ status: "rejected", approved: false, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await reviewRollup(auth.storeId, job.product_id as string);
  return NextResponse.json({ ok: true });
}
