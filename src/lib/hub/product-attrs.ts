import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Safe update of products.attributes.
 *
 * attributes is one JSON blob written by several parts of the app at once (the intake stage, saved copy,
 * the chosen primary photo, manual variables). A plain read-then-write let a stale write overwrite a newer
 * one: "Approve & generate everything" set the stage to "ready", and a copy-cache write from a parallel job
 * put it back to "angles", so every later shot silently used the source photo instead of the approved angle.
 *
 * This reads the row, applies `mutate`, and writes only if updated_at is still what was read
 * (compare-and-swap), retrying with the fresh row when someone else got there first.
 */
export async function updateAttrs(
  productId: string,
  mutate: (attrs: Record<string, unknown>) => Record<string, unknown> | null,
  opts?: { storeId?: string; tries?: number },
): Promise<boolean> {
  const tries = opts?.tries ?? 10;
  for (let i = 0; i < tries; i++) {
    let q = supabaseAdmin.from("products").select("attributes, updated_at").eq("id", productId);
    if (opts?.storeId) q = q.eq("store_id", opts.storeId);
    const { data } = await q.maybeSingle();
    if (!data) return false;
    const next = mutate(((data.attributes ?? {}) as Record<string, unknown>));
    if (next === null) return true; // nothing to change
    const prev = data.updated_at as string | null;
    let u = supabaseAdmin
      .from("products")
      .update({ attributes: next, updated_at: new Date().toISOString() })
      .eq("id", productId);
    u = prev === null ? u.is("updated_at", null) : u.eq("updated_at", prev);
    const { data: rows, error } = await u.select("id");
    if (!error && rows && rows.length) return true;
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 160)); // lost the race: look again
  }
  return false;
}
