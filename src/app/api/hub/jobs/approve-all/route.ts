import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { reviewRollup } from "@/lib/hub/review";
import { kickPushRunner } from "@/lib/hub/kick";

export const runtime = "nodejs";

/**
 * Approve every completed (non-rejected) image for a product in one operation.
 * M6 pushes the full set to Shopify → Hub Status Completed.
 */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as { productId?: string };
  if (!body.productId) return NextResponse.json({ error: "productId required" }, { status: 400 });

  // Approve everything the QA grader passed, and NOTHING it did not.
  //
  // This used to approve every done job outright. That is how a shot the grader
  // scored 0/10 — a mat rendered with its entire acupressure spike field missing
  // — ended up on a live store under a green "Approved" badge. The verdict was
  // being written to the database and read by nobody.
  //
  // `qa_pass is null` (not yet graded, or an older row from before the column
  // existed) is also refused: an ungraded image is not an approved image. Rows
  // that need a human are returned so the caller can say how many were held.
  const { data, error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .update({ approved: true, updated_at: new Date().toISOString() })
    .eq("store_id", auth.storeId)
    .eq("product_id", body.productId)
    .eq("status", "done")
    .eq("qa_pass", true)
    .select("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: held } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, qa_score")
    .eq("store_id", auth.storeId)
    .eq("product_id", body.productId)
    .eq("status", "done")
    .or("qa_pass.is.null,qa_pass.eq.false");

  await reviewRollup(auth.storeId, body.productId);

  const origin = new URL(req.url).origin;
  const productId = body.productId;
  after(() => kickPushRunner(origin, auth.storeId, productId));

  return NextResponse.json({
    ok: true,
    approved: data?.length ?? 0,
    // Surfaced so the board can say "18 approved, 3 need a look" instead of
    // silently approving fewer shots than the person expected.
    held: (held ?? []).map((h) => ({
      id: h.id,
      shot: h.module,
      score: h.qa_score,
    })),
  });
}
