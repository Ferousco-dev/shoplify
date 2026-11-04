import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { repushAltText } from "@/lib/hub/push";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import type { HubStatus } from "@/lib/hub/constants";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Resolve a Change Detected flag. The client chooses:
 *   - update_copy: keep images, accept the refreshed product data, clear the
 *     flag → Completed
 *   - regenerate:  re-open the product for image regeneration → Image Review
 *   - dismiss:     no action, clear the flag → Completed
 * Nothing is auto-updated; the client always decides (per spec).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const action = body.action;
  if (!action || !["update_copy", "regenerate", "dismiss"].includes(action)) {
    return NextResponse.json(
      { error: "action must be update_copy, regenerate, or dismiss" },
      { status: 400 },
    );
  }

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, hub_status")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  if (product.hub_status !== "change_detected") {
    return NextResponse.json({ error: "Product has no change to resolve" }, { status: 409 });
  }

  const nextStatus: HubStatus = action === "regenerate" ? "image_review" : "completed";

  const { error } = await supabaseAdmin
    .from("products")
    .update({
      hub_status: nextStatus,
      hub_change_summary: [],
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // "Update copy only" → re-generate alt text from the refreshed data and push
  // it to the existing Shopify media (no new media created). Runs after the
  // response so it survives on Vercel.
  if (action === "update_copy") {
    after(() =>
      repushAltText(auth.storeId, id).catch((e) =>
        console.error(`[change] update_copy re-push failed for ${id}:`, e),
      ),
    );
  }

  after(() => syncProductToAirtable(auth.storeId, id));

  return NextResponse.json({ ok: true, status: nextStatus });
}
