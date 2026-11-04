import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { claudeText } from "@/lib/claude";
import { COLOUR_VARIANTS } from "@/lib/hub/constants";
import { pullCopyFromAirtable } from "@/lib/hub/airtable-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Designer Export — a one-click plain-text brief per product. Everything is a
 * direct pull from the product record; Claude only summarises the description
 * into 2–3 sentences. No manual input required.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  // Refresh the cache from Airtable (source of truth for copy) before building.
  await pullCopyFromAirtable(auth.storeId, id);

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("title, sku, description_raw, category, attributes, shopify_handle")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const attrs = (product.attributes ?? {}) as Record<string, unknown>;
  const shopify = (attrs.shopify ?? {}) as Record<string, unknown>;
  const metafields = (attrs.metafields ?? []) as Array<{ key?: string; value?: string }>;

  const mf = (needle: string): string => {
    const hit = metafields.find((m) => (m.key ?? "").toLowerCase().includes(needle));
    return hit?.value ?? "";
  };
  // Airtable copy (source of truth) wins over Shopify metafields.
  const airtableCopy = (attrs.airtable_copy ?? {}) as {
    benefits?: string;
    features?: string;
    specifications?: string;
  };

  const plainDesc = stripHtml(product.description_raw ?? "");
  const shortDescription = plainDesc
    ? await claudeText({
        prompt: `Summarise this product description into 2–3 plain sentences for a designer brief. No marketing fluff, no quotes.\n\n${plainDesc.slice(0, 2000)}`,
        maxTokens: 200,
        temperature: 0.3,
      }).catch(() => plainDesc.slice(0, 300))
    : "";

  // Hub-settings tone descriptor, default to the Alivio voice.
  const { data: settings } = await supabaseAdmin
    .from("hub_settings")
    .select("config")
    .eq("store_id", auth.storeId)
    .maybeSingle();
  const tone =
    ((settings?.config ?? {}) as { tone?: string }).tone ||
    "Warm, gentle, and reassuring — wellness for the chronic-illness community.";

  // Approved / generated image links + original Shopify images.
  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("image_url, approved")
    .eq("store_id", auth.storeId)
    .eq("product_id", id)
    .eq("status", "done")
    .not("image_url", "is", null);
  const approvedImages = (jobs ?? []).filter((j) => j.approved).map((j) => j.image_url as string);
  const originalImages = (shopify.images as string[] | undefined) ?? [];

  const specs =
    (airtableCopy.specifications || mf("spec") || (attrs.specifications as string) || "") +
    (shopify.weight ? ` Weight: ${shopify.weight}${shopify.weight_unit ? ` ${shopify.weight_unit}` : ""}.` : "");

  const shopifyUrl = product.shopify_handle ? `https://${product.shopify_handle}` : "—";

  const brief = [
    `PRODUCT BRIEF — ${product.title ?? "Untitled"}`,
    ``,
    `Product Name: ${product.title ?? "—"}`,
    `SKU: ${product.sku ?? "—"}`,
    `Category: ${product.category ?? "—"}`,
    ``,
    `Short Description:`,
    shortDescription.trim() || "—",
    ``,
    `Key Benefits:`,
    airtableCopy.benefits || mf("benefit") || "See Shopify listing",
    ``,
    `Features:`,
    airtableCopy.features || mf("feature") || "See Shopify listing",
    ``,
    `Specifications:`,
    specs.trim() || "—",
    ``,
    `Brand Colours:`,
    COLOUR_VARIANTS.map((c) => `  ${c.name} — ${c.hex}`).join("\n"),
    ``,
    `Tone of Voice: ${tone}`,
    ``,
    `Approved Images:`,
    approvedImages.length ? approvedImages.map((u) => `  ${u}`).join("\n") : "  (none approved yet)",
    ``,
    `Original Product Images:`,
    originalImages.length ? originalImages.map((u) => `  ${u}`).join("\n") : "  —",
    ``,
    `Shopify URL: ${shopifyUrl}`,
  ].join("\n");

  return NextResponse.json({ brief });
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
