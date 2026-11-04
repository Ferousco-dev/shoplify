import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import type { SupplierData } from "@/lib/hub/shot-prompt";
import type { HubStatus } from "@/lib/hub/constants";

export const runtime = "nodejs";

export type HubChange = { field: string; old: string; new: string };

export type HubProductDetail = {
  id: string;
  sku: string | null;
  title: string | null;
  hub_status: HubStatus;
  source_supplier: string | null;
  supplier: SupplierData | null;
  shopify_product_id: string | null;
  shopify_handle: string | null;
  shop_domain: string | null;
  change_summary: HubChange[];
};

/** Full product detail incl. the merged 1688 + Amazon supplier record. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data, error } = await supabaseAdmin
    .from("products")
    .select("id, sku, title, hub_status, source_supplier, attributes, shopify_product_id, shopify_handle, hub_change_summary")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  // Shop domain lets the UI build the Shopify admin link for a created draft.
  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("shop_domain")
    .eq("id", auth.storeId)
    .maybeSingle();

  const supplier = (data.attributes as { supplier?: SupplierData } | null)?.supplier ?? null;
  const product: HubProductDetail = {
    id: data.id as string,
    sku: data.sku as string | null,
    title: data.title as string | null,
    hub_status: data.hub_status as HubStatus,
    source_supplier: data.source_supplier as string | null,
    supplier,
    shopify_product_id: (data.shopify_product_id as string | null) ?? null,
    shopify_handle: (data.shopify_handle as string | null) ?? null,
    shop_domain: (store?.shop_domain as string | null) ?? null,
    change_summary: ((data.hub_change_summary as HubChange[] | null) ?? []),
  };
  return NextResponse.json({ product });
}

/**
 * DELETE /api/hub/products/[id] — remove a product and everything tied to it:
 * its generation jobs, product assets, and (best-effort) its Airtable row. The
 * Shopify listing, if one was pushed, is NOT touched — that is the client's
 * published store and must be removed from Shopify deliberately.
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  // Scope every delete to this store, so an id from another store can't be hit.
  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, sku, attributes")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  // Surface child-delete failures instead of continuing blind: if any of these
  // fail and the product row survives, the dashboard is left with a product
  // whose images are half-gone.
  for (const [table, q] of [
    ["hub_generation_jobs", supabaseAdmin.from("hub_generation_jobs").delete().eq("product_id", id).eq("store_id", auth.storeId)],
    ["product_assets", supabaseAdmin.from("product_assets").delete().eq("product_id", id)],
    ["hub_import_rows", supabaseAdmin.from("hub_import_rows").delete().eq("product_id", id)],
  ] as const) {
    const { error: childError } = await q;
    if (childError) {
      return NextResponse.json({ error: `could not delete ${table}: ${childError.message}` }, { status: 500 });
    }
  }

  // Best-effort Airtable cleanup: remove the row this product created, so the
  // client's source-of-truth table doesn't keep a ghost record.
  try {
    const { getAirtableConfig } = await import("@/lib/hub/airtable-sync");
    const cfg = await getAirtableConfig(auth.storeId);
    const recId = (product.attributes as { airtable_record_id?: string } | null)?.airtable_record_id;
    if (cfg && (recId || product.sku)) {
      const base = `https://api.airtable.com/v0/${cfg.baseId}/${encodeURIComponent(cfg.tableId)}`;
      let target = recId;
      if (!target && product.sku) {
        const q = `?filterByFormula=${encodeURIComponent(`{${cfg.fieldMap.sku}}="${String(product.sku).replace(/"/g, '\\"')}"`)}&maxRecords=1`;
        const r = await fetch(base + q, { headers: { Authorization: `Bearer ${cfg.pat}` } });
        if (r.ok) target = (await r.json()).records?.[0]?.id;
      }
      if (target) {
        await fetch(`${base}/${target}`, { method: "DELETE", headers: { Authorization: `Bearer ${cfg.pat}` } });
      }
    }
  } catch (e) {
    console.warn(`[hub] airtable cleanup on delete failed: ${(e as Error).message}`);
  }

  const { error } = await supabaseAdmin.from("products").delete().eq("id", id).eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
