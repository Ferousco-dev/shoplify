import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { reviewRollup } from "@/lib/hub/review";
import { kickPushRunner } from "@/lib/hub/kick";

export const runtime = "nodejs";

/**
 * Approve a single generated image. Sets approved=true; M6 will push approved
 * images (+ alt text, resolutions) to Shopify. For now this advances the
 * product's Hub Status via reviewRollup.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: job } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, product_id, status, qa_pass")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  if (job.status !== "done") {
    return NextResponse.json({ error: "Only completed images can be approved" }, { status: 409 });
  }

  // A single, deliberate approval IS human review, and it outranks the machine
  // verdict - this click means a person looked at this exact image and wants
  // it. Without the override the push (which filters qa_pass=true) silently
  // skipped the shot and finalizeProduct waited for pushed >= approved
  // forever: the product could never complete, with no error anywhere.
  // Bulk approve-all keeps the strict gate; only the per-image click overrides.
  const humanOverride = job.qa_pass !== true;
  const { error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .update({
      approved: true,
      ...(humanOverride ? { qa_pass: true } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (humanOverride) {
    console.log(`[hub] job ${id}: human approval overrides QA verdict (was ${job.qa_pass === false ? "failed" : "ungraded"})`);
  }

  await reviewRollup(auth.storeId, job.product_id as string);

  // Approving pushes to Shopify immediately (spec: single approval = push now).
  const origin = new URL(req.url).origin;
  after(() => kickPushRunner(origin, auth.storeId, job.product_id as string));

  return NextResponse.json({ ok: true });
}
