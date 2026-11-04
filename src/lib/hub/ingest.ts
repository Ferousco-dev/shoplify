import { supabaseAdmin } from "@/lib/supabase-admin";
import type { MappedProduct } from "@/lib/hub/shopify-webhook";
import type { HubStatus } from "@/lib/hub/constants";
import { detectChanges } from "@/lib/hub/change";
import { enqueueStandardSet, enqueueAnglesForReview } from "@/lib/hub/generate-standard";
import { getShopifyToken } from "@/lib/shopify-token";
import { fetchShopifyProduct } from "@/lib/shopify";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";

/**
 * Route a Shopify product webhook to the right handler based on the product's
 * current Hub Status:
 *   - new / draft   → ingest as Live (first publish)
 *   - completed     → change detection (flag if a tracked field changed)
 *   - anything else → quietly refresh the stored scrape, keep the status
 */
export async function handleShopifyProductEvent(
  storeId: string,
  p: MappedProduct
): Promise<void> {
  const syntheticUrl = `shopify://${p.shopifyProductId}`;
  // .limit(1) + order, NOT bare .maybeSingle(): two racing webhooks
  // (products/create + products/update arrive near-simultaneously) can insert
  // duplicate rows, and .maybeSingle() then errors on EVERY later webhook for
  // this product - which this destructuring silently swallowed as "no row",
  // inserting yet another duplicate each time.
  const { data: existingRows } = await supabaseAdmin
    .from("products")
    .select("id, hub_status, description_raw, attributes")
    .eq("store_id", storeId)
    .or(
      `shopify_product_id.eq.${p.shopifyProductId},source_url.eq.${syntheticUrl}`
    )
    .order("created_at", { ascending: true })
    .limit(1);
  const existing = existingRows?.[0] ?? null;

  const status = existing?.hub_status as HubStatus | null | undefined;

  // Per spec (Status Flow): ONLY a PUBLISHED product (Shopify status=active with
  // a published_at) enters the generation flow. A Shopify draft/archived product
  // stays in Hub "Draft" — visible, but NOT scraped and NOT auto-run. It triggers
  // the moment it is published, when a later products/update webhook arrives with
  // isPublished=true. This is the "only when it's active" gate.
  if (!p.isPublished) {
    if (!existing) await insertDraftShell(storeId, p);
    return;
  }

  if (!existing || !status || status === "draft") {
    await ingestLiveProduct(storeId, p);
    return;
  }

  const now = new Date().toISOString();
  const refresh = {
    description_raw: p.descriptionHtml,
    attributes: mergeShopifyAttributes(
      existing.attributes as Record<string, unknown> | null,
      p
    ),
    hub_last_scraped: now,
    updated_at: now,
  };

  if (status === "completed") {
    // Fetch live metafields so Benefits/Features/Specs/Materials/Sizing/
    // Dimensions are compared too, not just Description + Weight.
    const newMetafields = await fetchMetafields(storeId, p.shopifyProductId);

    // Store the fresh metafields alongside the scrape so the next comparison
    // has an accurate "old" set.
    const refreshWithMeta = {
      ...refresh,
      attributes: {
        ...(refresh.attributes as Record<string, unknown>),
        shopify: {
          ...((refresh.attributes as { shopify?: Record<string, unknown> })
            .shopify ?? {}),
          // Only overwrite metafields when a fresh set was actually fetched. A
          // transient fetch failure returns undefined — keep the prior metafields
          // (carried through by mergeShopifyAttributes) rather than clobbering to
          // [], which would drop copy AND trigger spurious change detection next run.
          ...(newMetafields ? { metafields: newMetafields } : {}),
        },
      },
    };

    const changes = detectChanges(
      {
        description_raw: existing.description_raw as string | null,
        attributes: existing.attributes as Record<string, unknown> | null,
      },
      p,
      newMetafields
    );
    if (changes.length) {
      await supabaseAdmin
        .from("products")
        .update({
          ...refreshWithMeta,
          hub_status: "change_detected" as HubStatus,
          hub_change_summary: changes,
        })
        .eq("id", existing.id);
      await syncProductToAirtable(storeId, existing.id as string);
      return;
    }
    await supabaseAdmin
      .from("products")
      .update(refreshWithMeta)
      .eq("id", existing.id);
    return;
  }

  // Not completed → refresh quietly.
  await supabaseAdmin.from("products").update(refresh).eq("id", existing.id);
}

/** Best-effort metafield fetch for change detection; null on any failure. */
async function fetchMetafields(
  storeId: string,
  shopifyProductId: string
): Promise<
  | Array<{ namespace: string; key: string; value: string; type: string }>
  | undefined
> {
  try {
    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("shop_domain")
      .eq("id", storeId)
      .maybeSingle();
    if (!store?.shop_domain) return undefined;
    const accessToken = await getShopifyToken(store.shop_domain as string);
    const fetched = await fetchShopifyProduct(
      { shopDomain: store.shop_domain as string, accessToken },
      shopifyProductId
    );
    return fetched?.metafields;
  } catch (e) {
    console.error(
      `[hub] metafield fetch failed for ${shopifyProductId}:`,
      (e as Error).message
    );
    return undefined;
  }
}

function mergeShopifyAttributes(
  existing: Record<string, unknown> | null,
  p: MappedProduct
): Record<string, unknown> {
  return {
    ...(existing ?? {}),
    shopify: {
      // Preserve previously stored sub-keys (esp. metafields — the
      // Benefits/Features/Specs/Materials copy that drives image generation and
      // change detection). A quiet-refresh webhook must not wipe them just
      // because it only carries the scalar product fields.
      ...((existing?.shopify as Record<string, unknown>) ?? {}),
      vendor: p.vendor,
      product_type: p.productType,
      tags: p.tags,
      images: p.images,
      weight: p.weight,
      weight_unit: p.weightUnit,
    },
  };
}

/**
 * Minimal Draft record for an UNPUBLISHED Shopify product, so it shows in the
 * hub as Draft (per spec) without being scraped or generated. It converts to a
 * full Live ingest via ingestLiveProduct the moment the product is published.
 */
async function insertDraftShell(storeId: string, p: MappedProduct): Promise<void> {
  const { error } = await supabaseAdmin.from("products").insert({
    store_id: storeId,
    source_url: `shopify://${p.shopifyProductId}`,
    source_supplier: "shopify",
    sku: p.sku,
    title: p.title,
    description_raw: p.descriptionHtml,
    shopify_product_id: p.shopifyProductId,
    shopify_handle: p.handle,
    hub_status: "draft" as HubStatus,
    hub_generation_status: "not_started",
    updated_at: new Date().toISOString(),
  });
  if (error) console.error(`[hub-ingest] draft shell insert failed for ${p.shopifyProductId}: ${error.message}`);
}

/**
 * Ingest a published Shopify product into the Product.
 *
 * Upserts the product row keyed by (store_id, shopify_product_id), stores the
 * scraped Shopify data, sets Hub Status → Live, and hands off to Auto-Run.
 * Keyed by SKU forever after; source_url uses a synthetic shopify:// scheme so
 * it never collides with supplier-pipeline rows.
 */
export async function ingestLiveProduct(
  storeId: string,
  p: MappedProduct
): Promise<{ productId: string; hubStatus: HubStatus }> {
  const now = new Date().toISOString();
  const syntheticUrl = `shopify://${p.shopifyProductId}`;

  // Find an existing row: prefer the Shopify product id, fall back to the
  // synthetic source_url (covers rows created before shopify_product_id was set).
  const { data: existingRows } = await supabaseAdmin
    .from("products")
    .select("id, attributes")
    .eq("store_id", storeId)
    .or(
      `shopify_product_id.eq.${p.shopifyProductId},source_url.eq.${syntheticUrl}`
    )
    .order("created_at", { ascending: true })
    .limit(1);
  const existing = existingRows?.[0] ?? null;

  // Enrich the payload with a full fetch — authoritative weight + metafields
  // (where dimensions/height live) — so the Airtable auto-fill has the physical
  // facts right after the scrape.
  let enriched: {
    weight?: number | null;
    weightUnit?: string | null;
    images?: string[];
    metafields?: Array<{
      namespace: string;
      key: string;
      value: string;
      type: string;
    }>;
  } = {};
  try {
    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("shop_domain")
      .eq("id", storeId)
      .maybeSingle();
    if (store?.shop_domain) {
      const token = await getShopifyToken(store.shop_domain as string);
      const full = await fetchShopifyProduct(
        { shopDomain: store.shop_domain as string, accessToken: token },
        p.shopifyProductId
      );
      if (full) {
        enriched = {
          weight: full.weight,
          weightUnit: full.weightUnit,
          images: full.images,
          metafields: full.metafields,
        };
      }
    }
  } catch (e) {
    console.error(
      `[hub-ingest] enrich fetch failed for ${p.shopifyProductId}:`,
      (e as Error).message
    );
  }

  const scraped = {
    shopify: {
      vendor: p.vendor,
      product_type: p.productType,
      tags: p.tags,
      images: enriched.images?.length ? enriched.images : p.images,
      weight: enriched.weight ?? p.weight,
      weight_unit: enriched.weightUnit ?? p.weightUnit,
      // On an enrich failure, keep whatever was stored before rather than
      // wiping to [] — the same must-not-clobber rule mergeShopifyAttributes
      // documents for quiet refreshes. Those metafields drive image generation
      // and change detection; an empty list here caused both to misfire.
      metafields:
        enriched.metafields
        ?? ((existing?.attributes as { shopify?: { metafields?: unknown[] } } | null)?.shopify
          ?.metafields as Array<{ namespace: string; key: string; value: string; type: string }> | undefined)
        ?? [],
    },
  };

  const baseFields = {
    store_id: storeId,
    sku: p.sku,
    title: p.title,
    description_raw: p.descriptionHtml,
    shopify_product_id: p.shopifyProductId,
    shopify_handle: p.handle,
    source_supplier: "shopify",
    hub_status: "live" as HubStatus,
    hub_generation_status: "not_started",
    hub_last_scraped: now,
    updated_at: now,
  };

  let productId: string;
  if (existing?.id) {
    productId = existing.id;
    const mergedAttributes = {
      ...((existing.attributes as Record<string, unknown> | null) ?? {}),
      ...scraped,
    };
    const { error } = await supabaseAdmin
      .from("products")
      .update({ ...baseFields, attributes: mergedAttributes })
      .eq("id", productId);
    if (error) throw new Error(`hub ingest update: ${error.message}`);
  } else {
    const { data: inserted, error } = await supabaseAdmin
      .from("products")
      .insert({
        ...baseFields,
        source_url: syntheticUrl,
        attributes: scraped,
        status: "hub_live",
      })
      .select("id")
      .single();
    if (error) throw new Error(`hub ingest insert: ${error.message}`);
    productId = inserted.id;
  }

  // Hand off to Auto-Run — sets the product to Generating when enabled.
  await triggerAutoRun(storeId, productId);

  // Mirror the current state (Live or Generating) to Airtable.
  await syncProductToAirtable(storeId, productId);

  return { productId, hubStatus: "live" };
}

type AutoRunConfig = {
  enabled?: boolean;
  engine?: string;
  module?: string;
  colourVariants?: string[];
  sceneBlockId?: string | null;
  characterBlockId?: string | null;
  templateBlockId?: string | null;
};

/**
 * Auto-Run trigger — when a product goes Live, fire the configured
 * template/variant sequence automatically. The config is resolved per product
 * type (Shopify product_type), falling back to the store default. If neither is
 * enabled, the product waits at Live for a manual Generate.
 */
export async function triggerAutoRun(
  storeId: string,
  productId: string
): Promise<void> {
  const [{ data: settings }, { data: product }] = await Promise.all([
    supabaseAdmin
      .from("hub_settings")
      .select("config")
      .eq("store_id", storeId)
      .maybeSingle(),
    supabaseAdmin
      .from("products")
      .select("category, attributes")
      .eq("id", productId)
      .maybeSingle(),
  ]);

  const config = (settings?.config ?? {}) as {
    autoRun?: AutoRunConfig;
    autoRunByType?: Record<string, AutoRunConfig>;
  };
  const shopify = (
    (product?.attributes ?? {}) as { shopify?: { product_type?: string } }
  ).shopify;
  const productType =
    shopify?.product_type || (product?.category as string | null) || null;

  // Auto-Run is ON by default (spec Flow 1: publish → auto-generate the set).
  // Respect an explicit opt-out at the per-type or store level.
  const byType = productType ? config.autoRunByType?.[productType] : undefined;
  const explicit = byType ?? config.autoRun;
  if (explicit?.enabled === false) {
    console.log(
      `[hub] Auto-Run disabled for store ${storeId} (type ${
        productType ?? "—"
      }) — product ${productId} waits at Live for a manual Generate`,
    );
    return;
  }

  // Generate the full 21-shot standard set — the deliverable the Review /
  // Approve / Shopify-push pipeline is built for. enqueueStandardSet inserts the
  // jobs, moves the product to Generating, and kicks the runner. (Previously
  // Auto-Run enqueued a single block-based "product_photos" job that the rest of
  // the pipeline never fully expected — this connects Auto-Run to the real set.)
  try {
    // Automatic trigger: never wipe a set that is already generating or done.
    const res = await enqueueAnglesForReview(storeId, productId);
    if (res.skipped) {
      console.log(`[hub] Auto-Run skipped product ${productId} — ${res.reason}`);
    } else {
      console.log(`[hub] Auto-Run enqueued ${res.queued} shots for product ${productId}`);
    }
  } catch (e) {
    console.error(`[hub] Auto-Run enqueue failed for ${productId}:`, (e as Error).message);
  }
}
