import type { ProductInput } from "@/lib/shopify";
import type { AlivioCopy } from "@/lib/hub/brand-copy";
import { brandPunctuation } from "@/lib/hub/brand";
import { topBenefits } from "@/lib/hub/brand-copy";
import {
  BUILTIN_SPEC,
  METAFIELD_NAMESPACE,
  LEGACY_METAFIELD_NAMESPACE,
  mirrorLegacyNamespace,
  METAFIELD_PREFIX,
  METAFIELD_SPEC,
  SHOPIFY_TYPE,
  TAXONOMY_CATEGORY_ID,
  TEMPLATE_SUFFIX,
  VENDOR,
  controlledTags,
  richTextList,
  richTextParagraphs,
} from "@/lib/hub/spec";

/**
 * Turn a hub product + its Alivio "spoonie" brand copy into a Shopify DRAFT
 * ProductInput — description HTML, SEO, tags, and the alivio.* metafields — so
 * the automation can CREATE a live (draft) product for a scraped item that has
 * no Shopify origin yet. Mirrors the Designer Export payload (/api/push) but is
 * built server-side from the generated brand copy instead of the UI.
 */

function esc(s: unknown): string {
  // brandPunctuation first: no em dash reaches the Shopify description, whatever
  // provider wrote the copy. Only em/en dashes are touched, never the hyphen.
  return brandPunctuation(String(s ?? ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function ul(items?: string[]): string {
  const rows = (items ?? []).filter(Boolean).map((i) => `<li>${esc(i)}</li>`).join("");
  return rows ? `<ul>${rows}</ul>` : "";
}

/** Render the brand copy into a clean PDP description in Alivio's voice. */
export function draftDescriptionHtml(copy: AlivioCopy): string {
  // THE DESCRIPTION IS SHORT ON PURPOSE: 500-800 characters per the spec.
  //
  // It used to repeat everything — benefits, use cases, what's included, all
  // five FAQs, the spec table — and came out around 3,800 characters, five
  // times the maximum. That made sense when the metafields did not render;
  // now the thumbnail-carousel template draws each of those from its own
  // field, so repeating them here is duplicate content that pushes the
  // description far out of range and buries the part a buyer actually reads.
  //
  // What stays: the hook, the hero paragraph, what it is, why it helps, and
  // safety. Sections are added in that order and stop once the budget is
  // spent, so the description lands in range whatever the product.
  const parts: string[] = [];
  const visibleLen = () => parts.join(" ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
  const MAX = BUILTIN_SPEC.description.max;
  // The hook and hero always go in — they are the description's whole job.
  if (copy.hero_hook) parts.push(`<p><strong>${esc(copy.hero_hook)}</strong></p>`);
  if (copy.hero_description) parts.push(`<p>${esc(copy.hero_description)}</p>`);

  // Safety is reserved before the optional sections compete for the budget: on
  // a regulated device it is the one part that must not be crowded out.
  const safetyHtml = copy.safety_note
    ? `<h3>Safety</h3><p><small>${esc(copy.safety_note)}</small></p>`
    : "";
  const safetyLen = copy.safety_note ? copy.safety_note.length + 8 : 0;

  const budget = MAX - safetyLen;
  const addWithin = (html: string, text: string) => {
    if (visibleLen() + text.length <= budget) parts.push(html);
  };

  if (copy.what_it_is) addWithin(`<h3>What it is</h3><p>${esc(copy.what_it_is)}</p>`, copy.what_it_is + "What it is");
  if (copy.why_this_helps) addWithin(`<p>${esc(copy.why_this_helps)}</p>`, copy.why_this_helps);

  // Everything below this line now lives in its own metafield and is drawn by
  // the thumbnail-carousel template — benefits, use cases, what's included, the
  // FAQ. They are added only if the description is still short, so a sparse
  // product still reads as a full page rather than two lines.
  const benefits = topBenefits(copy);
  if (benefits.length) addWithin(`<h3>Why it helps</h3>${ul(benefits)}`, benefits.join(" "));
  if (copy.whats_included?.length) {
    addWithin(`<h3>What's included</h3>${ul(copy.whats_included)}`, copy.whats_included.join(" "));
  }
  // NO founder-quote block. The founder faves and the founder quote are three of
  // the five fields a person must author: they are a real named person's words
  // about a real product. Rendering a generated quote attributed to "Amanda,
  // co-founder" is a fabricated testimonial under Australian Consumer Law, the
  // same as an invented review. See HUMAN_ONLY_FIELDS in hub/spec.ts.

  // Safety and contraindications live HERE, not in a metafield: the spec's
  // checklist requires them for any device but its 35 fields give them nowhere
  // to go, and the Description is the one place guaranteed to render.
  if (safetyHtml) parts.push(safetyHtml);

  return parts.join("\n") || "<p>Product details coming soon.</p>";
}

/** Map the alivio.* brand copy to Shopify metafields with correct types. */
export function alivioMetafields(
  copy: AlivioCopy,
): Array<{ namespace: string; key: string; type: string; value: string }> {
  const out: Array<{ namespace: string; key: string; type: string; value: string }> = [];
  // Namespace `custom`, key prefixed `alivio_` — per the spec, and NOT the
  // `alivio` namespace this previously wrote. {{ metafields.alivio.hero_hook }}
  // renders nothing, so every field came back blank and read as a broken
  // pipeline rather than a wrong namespace.
  const push = (key: string, type: string, value: string) => {
    if (!value || value === "[]" || value === "{}") return;
    out.push({
      namespace: METAFIELD_NAMESPACE,
      key: `${METAFIELD_PREFIX}${key}`,
      type,
      value,
    });
    // Mirror into the namespace the live theme still reads, so the page renders
    // while we wait on read_themes/write_themes. Same value, same pass: the two
    // copies are written together and cannot drift. Remove once the theme is
    // repointed — see LEGACY_METAFIELD_NAMESPACE.
    if (mirrorLegacyNamespace()) {
      out.push({ namespace: LEGACY_METAFIELD_NAMESPACE, key, type, value });
    }
  };
  // Shopify hard-rejects newlines in single_line values (the whole
  // productCreate fails), so flatten any stray newline in a single-line field.
  const oneLine = (s: unknown) => String(s ?? "").replace(/\s*\n+\s*/g, " ").trim();

  // Driven by METAFIELD_SPEC so the shipped fields, the generation instruction
  // and the validator all come from one table and cannot drift apart. Only the
  // spec's keys are shipped: everything else the generator produces feeds the
  // Description or the image graphics instead.
  for (const spec of METAFIELD_SPEC) {
    const raw = (copy as Record<string, unknown>)[spec.key];
    if (raw == null) continue;

    // The human-only five reach this point ONLY when a person typed them in the
    // preview: generation strips them at the source, and the inline overrides
    // are merged in afterwards. So a value here is authored, and must ship —
    // the rule is that the automation never writes them, not that they can
    // never exist. Absent, they stay null and the section hides.
    if (spec.humanOnly && !String(raw).trim()) continue;

    switch (spec.type) {
      case "single": {
        const v = oneLine(raw);
        if (v) push(spec.key, SHOPIFY_TYPE.single, v);
        break;
      }
      case "multi": {
        const v = String(raw).trim();
        if (v) push(spec.key, SHOPIFY_TYPE.multi, v);
        break;
      }
      case "rich": {
        // A rich_text_field is a JSON document, never html and never a bare
        // string — html written into one renders as escaped tags on the
        // storefront, which reads as a broken theme.
        const items = Array.isArray(raw) ? (raw as string[]) : [String(raw)];
        const clean = items.map((i) => oneLine(i)).filter(Boolean);
        if (!clean.length) break;
        // whats_included and use_cases are lists of things; how_it_works reads
        // as prose.
        const value =
          spec.key === "how_it_works" ? richTextParagraphs(clean) : richTextList(clean);
        push(spec.key, SHOPIFY_TYPE.rich, value);
        break;
      }
      case "json": {
        const rows = Array.isArray(raw) ? raw : [];
        if (rows.length) push(spec.key, SHOPIFY_TYPE.json, JSON.stringify(rows));
        break;
      }
    }
  }

  return out;
}

const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;

/**
 * The storefront title. A 1688 scrape keeps the supplier's Chinese title, and
 * that went straight onto Shopify as the product name (seen live on the
 * migraine hat draft). When the title carries CJK, use the English SEO title
 * the copy pass always writes, rather than the supplier's.
 */
export function listingTitle(title: string | null | undefined, copy: AlivioCopy): string {
  const t = (title ?? "").trim();
  if (t && !CJK.test(t)) return t.slice(0, 255);
  const english = [copy.seo_title, copy.what_it_is].find((s) => s && !CJK.test(s));
  return (english || t || "Alivio Product").toString().slice(0, 255);
}

/** Assemble the full DRAFT ProductInput from a hub product + brand copy. */
export function buildDraftInput(
  product: { title?: string | null; category?: string | null },
  copy: AlivioCopy,
): ProductInput {
  const title = listingTitle(product.title, copy);

  // Tags come from a CONTROLLED VOCABULARY and are never invented. This used to
  // mint free text from title keywords and use_case labels, which is exactly
  // what the spec forbids: across 500 products, free-text tags become unusable
  // within a month and smart collections break silently. A value the vocabulary
  // does not carry is flagged for a human, not created.
  const tagText = [
    title,
    product.category ?? "",
    copy.hero_description ?? "",
    copy.what_it_is ?? "",
    copy.accessibility_notes ?? "",
    copy.energy_cost ?? "",
    copy.setup_time ?? "",
    ...(copy.use_cases ?? []),
    ...topBenefits(copy),
    ...(copy.whats_included ?? []),
    copy.safety_note ?? "",
  ]
    .filter(Boolean)
    .join(" . ");

  const { tags, flagged } = controlledTags({
    text: tagText,
    // The taxonomy category is NOT a tag - it ships in `category` below.
    // Feeding it in here made every single draft log a spurious
    // outside-the-vocabulary warning, which trains people to ignore real ones.
  });
  if (flagged.length) {
    console.warn(
      `[hub-draft] "${title}": ${flagged.length} value(s) outside the tag vocabulary, ` +
        `NOT applied — add them to TAG_VOCABULARY if they are wanted: ${flagged.join(", ")}`,
    );
  }

  return {
    title,
    descriptionHtml: draftDescriptionHtml(copy),
    vendor: VENDOR,
    // Standard Product Taxonomy, never free text. Google Merchant Centre maps
    // its categories from Shopify's standard taxonomy, so free text means the
    // feed guesses — and a wrong guess in a health category gets the item
    // disapproved. `productType` is deliberately left unset: writing the
    // scraped category there is what produced "Gadget", which categorises as
    // nothing.
    category: TAXONOMY_CATEGORY_ID,
    // The default template renders none of the metafield sections and looks
    // exactly like a metafield failure, so it is set explicitly.
    templateSuffix: TEMPLATE_SUFFIX,
    tags,
    status: "DRAFT",
    // Shopify built-ins, not metafields: global.title_tag 40-60 and
    // global.description_tag 120-160 per the spec (the cap here was 155, which
    // threw away four usable characters). The minimums are checked by
    // validateBuiltins and surfaced to the reviewer; truncating cannot fix a
    // field that came back too short.
    seo: {
      title: brandPunctuation((copy.seo_title || copy.hero_hook || title).toString()).slice(0, 60),
      description: brandPunctuation(
        (copy.seo_description || copy.hero_description || "").toString(),
      ).slice(0, 160),
    },
    metafields: alivioMetafields(copy),
  };
}
