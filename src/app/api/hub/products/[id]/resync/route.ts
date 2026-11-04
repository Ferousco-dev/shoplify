import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { fetchShopifyProduct } from "@/lib/shopify";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Manual re-sync — re-scrape the live Shopify product (incl. metafields) and
 * overwrite the stored data fields. Generated image history and Hub Status are
 * preserved.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, shopify_product_id, attributes, source_supplier")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  if (!product.shopify_product_id) {
    return NextResponse.json({ error: "Product is not linked to a Shopify product" }, { status: 409 });
  }

  let fetched;
  try {
    fetched = await fetchShopifyProduct(
      { shopDomain: auth.shopDomain, accessToken: auth.accessToken },
      product.shopify_product_id as string,
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
  if (!fetched) return NextResponse.json({ error: "Shopify product no longer exists" }, { status: 404 });

  const attributes = {
    ...((product.attributes as Record<string, unknown> | null) ?? {}),
    shopify: {
      vendor: fetched.vendor,
      product_type: fetched.productType,
      tags: fetched.tags,
      images: fetched.images,
      weight: fetched.weight,
      weight_unit: fetched.weightUnit,
      metafields: fetched.metafields,
    },
  };

  // For a SUPPLIER-SOURCED product (Amazon/1688 scrape), description_raw, the
  // title and the SKU are the generation SOURCE - and what is on Shopify is our
  // own generated OUTPUT. Overwriting the source with the output would poison
  // every regeneration after the first push (the pipeline would be fed its own
  // marketing copy as "supplier data"). For those, refresh only the Shopify
  // snapshot under attributes; the identity fields update only for products
  // that were born on Shopify.
  const bornOnShopify = (product.source_supplier as string | null) === "shopify";
  const identityPatch = bornOnShopify
    ? {
        title: fetched.title,
        description_raw: fetched.descriptionHtml,
        sku: fetched.sku,
      }
    : {};
  const { error } = await supabaseAdmin
    .from("products")
    .update({
      ...identityPatch,
      shopify_handle: fetched.handle,
      attributes,
      hub_last_scraped: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, resyncedAt: new Date().toISOString() });
}
