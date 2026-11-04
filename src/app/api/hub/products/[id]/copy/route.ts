import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { brandCopy, type AlivioCopy } from "@/lib/hub/brand-copy";
import { listingTitle } from "@/lib/hub/draft";
import { screenCopy, screenOptionsFor } from "@/lib/hub/claims";
import { validateFields, validateBuiltins } from "@/lib/hub/validate";

export const runtime = "nodejs";
export const maxDuration = 60;

// Which copy fields the Shopify preview lets the client edit inline.
// NOT exported: Next.js route files may only export HTTP handlers + route config.
// Editable = the free-text fields only. Several PDP fields are arrays or objects
// (top_benefits, faq, specs_table, whats_included …) and an override is stored as
// a STRING — saving one over an array would change its shape and corrupt what
// gets pushed to Shopify. Those are shown read-only in the preview instead.
const EDITABLE_COPY_FIELDS = [
  "title",
  // Search
  "seo_title",
  "seo_description",
  // Above the fold
  "product_subtitle",
  "hero_hook",
  "hero_description",
  "what_it_is",
  "urgency_line",
  // What it costs you
  "energy_cost",
  "setup_time",
  "accessibility_notes",
  // The four benefits — plain strings, so safe to edit inline.
  "benefit1_title", "benefit1_body",
  "benefit2_title", "benefit2_body",
  "benefit3_title", "benefit3_body",
  "benefit4_title", "benefit4_body",
  // Why it helps
  "why_this_helps",
  // Reassurance
  "safety_note",
  // FAQ
  "faq1_title", "faq1_body",
  "faq2_title", "faq2_body",
  "faq3_title", "faq3_body",
  "faq4_title", "faq4_body",
  "faq5_title", "faq5_body",
  // THE HUMAN-ONLY FIVE. Editable on purpose: the automation must never write
  // them, but a person must be able to. They are plain strings in the spec's
  // schema, so the string-keyed override store handles them correctly.
  "why_we_chose_this",
  "spoonie_approved_reason",
  "founder_fave_michelle",
  "founder_fave_amanda",
  "founder_quote_short",
] as const;
// Deliberately NOT editable: how_it_works, whats_included and use_cases are
// rich text, and vs_generic / specs_table / how_to_use are structured. An
// override is stored as a STRING, so editing one of those here would change its
// shape on the way to Shopify. They are shown read-only in the preview instead.

async function loadProduct(id: string, storeId: string) {
  const { data } = await supabaseAdmin
    .from("products")
    .select("id, title, sku, category, attributes")
    .eq("id", id)
    .eq("store_id", storeId)
    .maybeSingle();
  return data;
}

function overridesOf(attributes: unknown): Record<string, string> {
  const o = (attributes as { copy_overrides?: unknown } | null)?.copy_overrides;
  return o && typeof o === "object" ? (o as Record<string, string>) : {};
}

/** The Shopify-facing copy for the preview: generated PDP copy + saved edits. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const product = await loadProduct(id, auth.storeId);
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  let copy: AlivioCopy = {};
  try {
    copy = await brandCopy({
      title: product.title as string | null,
      sku: product.sku as string | null,
      category: product.category as string | null,
      attributes: product.attributes as Record<string, unknown> | null,
    });
  } catch {
    copy = {};
  }

  const overrides = overridesOf(product.attributes);

  // Build the ACTUAL Shopify payload the same way the push does — same overrides,
  // same builder — so the preview shows the real listing rather than a
  // description of one. Without this the keywords, vendor, product type, URL and
  // the description's heading structure were invisible until after publishing.
  const merged = { ...(copy as Record<string, unknown>) };
  for (const [k, v] of Object.entries(overrides)) {
    if (k !== "title" && typeof v === "string" && v.trim()) merged[k] = v.trim();
  }
  // Same title rule as the push, so a 1688 product previews with the English
  // title it will ship with, not the supplier's Chinese one.
  const effectiveTitle = listingTitle(overrides["title"] ?? (product.title as string | null), merged as AlivioCopy);

  // Screen the MERGED copy, exactly as the push does, so the preview shows the
  // real verdict rather than the one recorded at generation. An inline edit can
  // introduce a claim the generator never made, and the reviewer should see
  // that here rather than discover it when the push refuses.
  const claims = screenCopy(merged, screenOptionsFor({
    title: effectiveTitle,
    category: product.category as string | null,
    attributes: product.attributes as Record<string, unknown> | null,
  }));
  let listing: Record<string, unknown> | null = null;
  try {
    const { buildDraftInput } = await import("@/lib/hub/draft");
    const input = buildDraftInput(
      { title: effectiveTitle, category: product.category as string | null },
      merged as AlivioCopy,
    );
    listing = {
      vendor: input.vendor,
      productType: input.productType ?? null,
      tags: input.tags ?? [],
      status: input.status,
      seo: input.seo,
      descriptionHtml: input.descriptionHtml,
      // Shopify slugifies the title for the storefront URL.
      handle: effectiveTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 120),
      metafieldCount: Array.isArray(input.metafields) ? input.metafields.length : 0,
    };
  } catch (e) {
    console.error(`[hub-copy] could not build the listing preview: ${(e as Error).message}`);
  }

  return NextResponse.json({
    title: effectiveTitle,
    copy,
    overrides,
    editable: EDITABLE_COPY_FIELDS,
    listing,
    claims: { violations: claims.violations, blocking: claims.blocking.length },
    // Ranges are checked on the MERGED copy too: an inline edit is the most
    // likely way a field ends up under its minimum or over its maximum.
    ranges: validateFields(merged).concat(
      validateBuiltins({
        title: effectiveTitle,
        description: (listing?.descriptionHtml as string) ?? "",
        seoTitle: (listing?.seo as { title?: string } | undefined)?.title,
        seoDescription: (listing?.seo as { description?: string } | undefined)?.description,
      }),
    ),
  });
}

/** Save the client's inline edits (stored as attributes.copy_overrides). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const body = (await req.json().catch(() => ({}))) as { overrides?: Record<string, unknown> };
  const next: Record<string, string> = {};
  for (const k of EDITABLE_COPY_FIELDS) {
    const v = body.overrides?.[k];
    if (typeof v === "string" && v.trim()) next[k] = v.trim();
  }

  const product = await loadProduct(id, auth.storeId);
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const attrs = (product.attributes as Record<string, unknown>) ?? {};
  const { error } = await supabaseAdmin
    .from("products")
    .update({
      // Keep title in sync when edited so the listing header matches.
      ...(next["title"] ? { title: next["title"] } : {}),
      attributes: { ...attrs, copy_overrides: next },
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, overrides: next });
}
