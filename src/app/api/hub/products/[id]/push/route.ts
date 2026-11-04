import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { pushNextApproved } from "@/lib/hub/push";
import { productUpdateStatus } from "@/lib/shopify";
import { getShopifyToken } from "@/lib/shopify-token";

export const runtime = "nodejs";
// Draft creation pushes all images in one pass; existing-product pushes chain
// one image per loop turn. Budget generously.
export const maxDuration = 300;

/**
 * Preview-page push: send this product's generated set to Shopify.
 *   mode "draft"   → create/attach as a DRAFT product (client publishes later)
 *   mode "publish" → same, then flip the Shopify product to ACTIVE (live)
 *
 * Auto-approves all completed shots first — on the preview page the client has
 * already looked at the full set; this is the "ship it" action.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { mode?: string };
  const mode = body.mode === "publish" ? "publish" : "draft";

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, title")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  // Approve everything the QA grader passed - and NOTHING it did not. This is
  // a bulk action, so the strict gate applies (same rule as approve-all): a
  // held shot needs a per-image human click, which records the override.
  // Approving failed shots here used to deadlock completion: the push refuses
  // them, so they sat approved-but-unpushed forever.
  await supabaseAdmin
    .from("hub_generation_jobs")
    .update({ approved: true, updated_at: new Date().toISOString() })
    .eq("store_id", auth.storeId)
    .eq("product_id", id)
    .eq("status", "done")
    .eq("qa_pass", true);
  const { count: heldCount } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("store_id", auth.storeId)
    .eq("product_id", id)
    .eq("status", "done")
    .or("qa_pass.is.null,qa_pass.eq.false");
  await supabaseAdmin
    .from("products")
    .update({ hub_status: "approved", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("store_id", auth.storeId);

  // Push until the queue drains (draft path does all images in one call;
  // existing-product path chains one per turn). Cap iterations defensively.
  let error: string | undefined;
  for (let i = 0; i < 30; i++) {
    const r = await pushNextApproved(auth.storeId, id);
    if (r.error) error = r.error;
    if (!r.remaining) break;
  }

  const { data: after } = await supabaseAdmin
    .from("products")
    .select("shopify_product_id, hub_status")
    .eq("id", id)
    .maybeSingle();
  const shopifyId = after?.shopify_product_id as string | null;
  if (!shopifyId) {
    return NextResponse.json(
      { error: error || "Push did not produce a Shopify product" },
      { status: 502 },
    );
  }

  // "Post to Shopify" = publish live.
  let shopifyStatus = "DRAFT";
  if (mode === "publish") {
    try {
      const { data: store } = await supabaseAdmin
        .from("stores")
        .select("shop_domain")
        .eq("id", auth.storeId)
        .maybeSingle();
      const accessToken = await getShopifyToken(store?.shop_domain as string);
      const r = await productUpdateStatus(
        { shopDomain: store?.shop_domain as string, accessToken },
        shopifyId,
        "ACTIVE",
      );
      shopifyStatus = r.status;
    } catch (e) {
      return NextResponse.json(
        { ok: true, shopifyProductId: shopifyId, shopifyStatus: "DRAFT", warning: `Pushed as draft, but publishing failed: ${(e as Error).message}` },
      );
    }
  }

  return NextResponse.json({
    ok: true,
    shopifyProductId: shopifyId,
    shopifyStatus,
    hubStatus: after?.hub_status,
    // Shots the QA gate held back: pushed set is complete without them, and
    // each needs a per-image approval (which overrides the verdict) to ship.
    held: heldCount ?? 0,
    ...(error ? { warning: error } : {}),
  });
}
