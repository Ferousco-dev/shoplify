import { supabaseAdmin } from "@/lib/supabase-admin";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import type { HubStatus } from "@/lib/hub/constants";

/**
 * Recompute a product's Hub Status after a review action (approve/reject).
 *
 * While any job is still queued/generating, the queue worker owns the status
 * (Generating) — we leave it alone. Once everything settles: any approved
 * image moves the product to Approved (M6 then pushes to Shopify → Completed);
 * otherwise it stays in Image Review.
 */
export async function reviewRollup(storeId: string, productId: string): Promise<void> {
  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("status, approved")
    .eq("store_id", storeId)
    .eq("product_id", productId);

  const rows = jobs ?? [];
  const active = rows.filter((r) => r.status === "queued" || r.status === "generating").length;
  if (active > 0) return;

  const done = rows.filter((r) => r.status === "done");
  const approved = done.filter((r) => r.approved).length;

  const status: HubStatus = approved > 0 ? "approved" : done.length > 0 ? "image_review" : "live";

  // A completed product stays completed unless something NEW is actually
  // waiting to push. Without this, any late review click (approving an old
  // shot again, rejecting a superseded version) yanked the product back to
  // "approved", kicked a push that had nothing to do, and churned Airtable.
  if (status === "approved") {
    const { data: current } = await supabaseAdmin
      .from("products")
      .select("hub_status")
      .eq("id", productId)
      .maybeSingle();
    if (current?.hub_status === "completed") {
      const { count: unpushed } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("id", { count: "exact", head: true })
        .eq("store_id", storeId)
        .eq("product_id", productId)
        .eq("status", "done")
        .eq("approved", true)
        .is("pushed_at", null);
      if ((unpushed ?? 0) === 0) return;
    }
  }

  await supabaseAdmin
    .from("products")
    .update({ hub_status: status, updated_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("store_id", storeId);

  await syncProductToAirtable(storeId, productId);
}
