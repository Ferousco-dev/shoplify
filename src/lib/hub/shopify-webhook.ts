import crypto from "crypto";

/**
 * Shopify product webhook — HMAC verification + payload mapping.
 *
 * Shopify signs each webhook with an HMAC-SHA256 of the RAW request body using
 * the app's secret (SHOPIFY_CLIENT_SECRET), base64-encoded, in the
 * `X-Shopify-Hmac-Sha256` header. We must verify against the raw bytes before
 * parsing JSON — a re-serialized body will not match.
 */
export function verifyShopifyWebhook(
  rawBody: string,
  hmacHeader: string | null,
  secret: string,
): boolean {
  if (!hmacHeader || !secret) return false;
  const digest = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  try {
    return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmacHeader));
  } catch {
    return false;
  }
}

// The REST-shaped payload Shopify delivers for products/create + products/update.
export type ShopifyProductPayload = {
  id: number;
  title?: string;
  body_html?: string | null;
  handle?: string;
  vendor?: string;
  product_type?: string;
  status?: "active" | "draft" | "archived";
  published_at?: string | null;
  tags?: string;
  variants?: Array<{
    id: number;
    sku?: string | null;
    price?: string;
    weight?: number;
    weight_unit?: string;
  }>;
  images?: Array<{ id: number; src: string; alt?: string | null }>;
  options?: Array<{ name: string; values: string[] }>;
};

export type MappedProduct = {
  shopifyProductId: string;
  title: string;
  handle: string | null;
  descriptionHtml: string;
  sku: string | null;
  vendor: string | null;
  productType: string | null;
  tags: string[];
  images: string[];
  weight: number | null;
  weightUnit: string | null;
  isPublished: boolean;
};

/**
 * A product counts as "Live" (published) when Shopify marks it active with a
 * published_at timestamp. Draft/archived products stay in Draft — no scrape,
 * no generation.
 */
export function mapShopifyProduct(p: ShopifyProductPayload): MappedProduct {
  const firstWithSku = (p.variants ?? []).find((v) => v.sku && v.sku.trim());
  const firstVariant = (p.variants ?? [])[0];
  return {
    shopifyProductId: String(p.id),
    title: p.title?.trim() || "Untitled product",
    handle: p.handle ?? null,
    descriptionHtml: p.body_html ?? "",
    sku: firstWithSku?.sku?.trim() ?? null,
    vendor: p.vendor?.trim() || null,
    productType: p.product_type?.trim() || null,
    tags: (p.tags ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    images: (p.images ?? []).map((i) => i.src).filter(Boolean),
    weight: firstVariant?.weight ?? null,
    weightUnit: firstVariant?.weight_unit ?? null,
    isPublished: p.status === "active" && !!p.published_at,
  };
}
