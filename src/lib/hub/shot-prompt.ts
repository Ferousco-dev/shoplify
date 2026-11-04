import { claudeText } from "@/lib/claude";
import { COLOUR_VARIANTS } from "@/lib/hub/constants";
import { DEFAULT_BRAND_BLOCK } from "@/lib/hub/blocks";
import { TEXT_COMPOSITED_SHOTS, type ShotSpec } from "@/lib/hub/shots";
import type { SupplierDimensions } from "@/lib/hub/supplier-parse";

/**
 * Prompt assembly for the standard shot set (1688 + Amazon products).
 *
 * Reads the merged `attributes.supplier` record and weaves the product facts
 * (1688 dimensions + Amazon copy) + the shot recipe + brand block into one
 * engine-ready prompt via a single Claude call at generate time.
 */

export type SupplierData = {
  sku?: string;
  images?: string[];
  images1688?: string[];
  imagesAmazon?: string[];
  imagesSource?: string;
  videoUrl?: string | null;
  colours?: string[];
  dimensions?: SupplierDimensions;
  attributes?: Record<string, string>;
  copy?: {
    title?: string;
    brand?: string;
    benefits?: string[];
    features?: string[];
    description?: string;
    specifications?: string;
  } | null;
};

export function getSupplierData(product: {
  title?: string | null;
  sku?: string | null;
  attributes?: Record<string, unknown> | null;
}): SupplierData | null {
  const supplier = (product.attributes as { supplier?: SupplierData } | null)?.supplier;
  return supplier ?? null;
}

/**
 * Reference images for the engine — a blend of BOTH suppliers (client
 * requirement): up to 2 from 1688 and 2 from Amazon so the model sees the real
 * product from both sources. Falls back to the merged list when a split isn't
 * available (older records).
 */
export function supplierReferenceImages(product: {
  attributes?: Record<string, unknown> | null;
}): string[] {
  const s = getSupplierData(product);
  if (!s) return [];
  const from1688 = (s.images1688 ?? []).filter(Boolean);
  const fromAmazon = (s.imagesAmazon ?? []).filter(Boolean);
  if (from1688.length || fromAmazon.length) {
    const refs = [...from1688.slice(0, 2), ...fromAmazon.slice(0, 2)];
    // Top up to 4 from whichever source has more, if one side was short.
    for (const u of [...from1688.slice(2), ...fromAmazon.slice(2)]) {
      if (refs.length >= 4) break;
      if (!refs.includes(u)) refs.push(u);
    }
    return refs.slice(0, 4);
  }
  return (s.images ?? []).filter(Boolean).slice(0, 4);
}

/**
 * The SINGLE best reference photo for the product.
 *
 * Consistency comes from ONE clean reference, not a blend — feeding several
 * supplier photos (different angles, lighting, packaging) is what makes the
 * engine render "different products" across the set. Prefer the first 1688
 * studio image, then Amazon's main image, then whatever merged image exists.
 */
export function primarySupplierReference(product: {
  attributes?: Record<string, unknown> | null;
}): string | null {
  const s = getSupplierData(product);
  if (!s) return null;
  const from1688 = (s.images1688 ?? []).filter(Boolean);
  const fromAmazon = (s.imagesAmazon ?? []).filter(Boolean);
  const merged = (s.images ?? []).filter(Boolean);
  // Prefer the Amazon MAIN image: Amazon requires it to be the product alone on
  // a pure-white background — the cleanest possible reference. 1688 first images
  // are often busy marketing collages (text, icons, folded product) that make the
  // engine render a generic object. Optional env override to force a source.
  const pref = (process.env.HUB_REF_SOURCE || "amazon").toLowerCase();
  if (pref === "1688") return from1688[0] ?? fromAmazon[0] ?? merged[0] ?? null;
  return fromAmazon[0] ?? from1688[0] ?? merged[0] ?? null;
}

/** Build the product-facts block from the merged supplier record. */
/**
 * Amazon reviews for this product, wherever the ingest happened to put them.
 *
 * Two shapes exist in the wild: older records nest them under
 * `attributes.sources.amazon.reviews`, and some ingests wrote them onto the
 * supplier record itself. Reading both means turning this on does not require
 * re-ingesting the whole catalogue first.
 */
export function customerReviews(product: {
  attributes?: Record<string, unknown> | null;
}): string[] {
  const a = (product.attributes ?? {}) as Record<string, unknown>;
  const fromSources = (a.sources as { amazon?: { reviews?: unknown } } | undefined)?.amazon?.reviews;
  const fromAmazon = (a.amazon as { reviews?: unknown } | undefined)?.reviews;
  const fromSupplier = (a.supplier as { reviews?: unknown } | undefined)?.reviews;

  const raw = [fromSources, fromAmazon, fromSupplier].find(Array.isArray) as unknown[] | undefined;
  return (raw ?? [])
    .map((r) => String(r ?? "").replace(/\s+/g, " ").trim())
    // A one-word review carries no usage information, and a wall of text
    // crowds out the rest of the product block.
    .filter((r) => r.length > 25)
    .map((r) => (r.length > 260 ? `${r.slice(0, 257)}...` : r))
    .slice(0, 6);
}

export function buildSupplierProductBlock(
  product: { title?: string | null; sku?: string | null; attributes?: Record<string, unknown> | null },
): string {
  const s = getSupplierData(product) ?? {};
  const copy = s.copy ?? {};
  const attrs = s.attributes ?? {};
  const lines: string[] = [];

  lines.push(`Product: ${copy.title || product.title || "Untitled"}`);
  if (s.sku || product.sku) lines.push(`SKU: ${s.sku || product.sku}`);
  if (copy.brand || attrs.brand) lines.push(`Brand: ${copy.brand || attrs.brand}`);
  if (copy.benefits?.length) lines.push(`Benefits: ${copy.benefits.join("; ")}`);
  if (copy.features?.length) lines.push(`Features: ${copy.features.join("; ")}`);
  if (copy.specifications) lines.push(`Specifications: ${copy.specifications}`);
  if (attrs.material) lines.push(`Materials: ${attrs.material}`);
  if (s.colours?.length) lines.push(`Colours: ${s.colours.join(", ")}`);

  // Physical scale grounds believable proportions in every shot.
  if (s.dimensions?.summary) {
    lines.push(`Physical scale (render the product true to these real measurements): ${s.dimensions.summary}`);
  }
  if (copy.description) lines.push(`Description: ${copy.description}`);

  // CUSTOMER VOICE.
  //
  // The scraper has always pulled up to ten Amazon reviews and the ingest has
  // always stored them, and nothing has ever read them. Every use-case line in
  // the pipeline therefore came from the seller's own marketing copy, which
  // describes what a product IS rather than how living with it actually goes.
  // That is exactly what the client noticed: "the product is still not quite
  // getting the product use case right... does it need to scrape some reviews".
  //
  // Marked as language rather than fact on purpose. Reviews are where the real
  // usage shows up (when people reach for it, what they compare it to, what
  // surface they put it on), and they are also where unverifiable health claims
  // live. The copy screener would catch a claim later; better not to invite it.
  const reviews = customerReviews(product);
  if (reviews.length) {
    lines.push(
      `Customer voice (how real buyers describe using it — use for context, setting and phrasing, ` +
      `NEVER as a quotable review and NEVER as evidence for a health or outcome claim):\n` +
      reviews.map((r) => `  - ${r}`).join("\n"),
    );
  }

  if (s.images?.length) lines.push(`Reference images: ${s.images.slice(0, 3).join(", ")}`);

  return lines.join("\n");
}

const SHOT_SYSTEM = `You are a senior e-commerce art director for a premium wellness brand.
You turn a product + a shot brief into ONE cohesive, vivid prompt for an AI image/video engine.

Rules:
- Weave the Brand aesthetic, the Product facts, and the Shot brief into a single natural prompt. Do not list them.
- Keep the product's real shape, colour, materials, and scale accurate; honour any stated physical measurements so the product is never over- or under-sized relative to hands, people, or surroundings.
- CRITICAL: brand colours apply ONLY to backgrounds, surfaces, props, panels, and graphic/text overlays — NEVER repaint or restyle the physical product itself. The product must keep its real colour and materials exactly as shown in the reference images (e.g. a silver/grey device stays silver/grey).
- If the shot is a text-overlay graphic, specify the EXACT text to render (headline + the specific benefit/feature/stat lines) and the brand colours for background/panels/accents. Render every word with correct, complete spelling — no repeated, cut-off, misspelled, or invented words.
- Text-overlay graphics must use ONLY facts stated in the Product facts. Do NOT invent statistics, percentages, ratings, or any medical/efficacy/health-outcome claim. Prefer concrete product facts (number of modes, included items, channels, battery, weight, portability). These are wellness products — on feature, stat, benefit, and statement graphics add a small, unobtrusive footer line: "Not medical advice. Follow all instructions included with the product."
- If the shot includes a person, describe them naturally interacting with the product; for UGC keep authentic phone-photo realism.
- Output ONLY the final prompt text — no preamble, no markdown, no quotes.`;

// For composited shots (Group 4) the engine must render a clean, TEXT-FREE
// background — the copy is overlaid in code afterwards. A separate system prompt
// makes the "no text" requirement absolute.
const BACKGROUND_SYSTEM = `You are a senior product-photography art director for a premium wellness brand.
You turn a product + a shot brief into ONE vivid prompt for a background image an AI engine will render.

Rules:
- Weave the Brand aesthetic and the Product facts into a single natural prompt for a clean BACKGROUND scene with the product.
- CRITICAL: the resulting image must contain NO text, letters, numbers, words, captions, labels, or logos ANYWHERE. Leave clean, uncluttered empty negative space (as described in the brief) for a text overlay that is added later in code.
- Keep the product's real shape, colour, materials, and scale accurate to the reference images; a silver/grey device stays silver/grey. Brand colours apply to backgrounds/surfaces only — never repaint the product.
- Output ONLY the final prompt text — no preamble, no markdown, no quotes.`;

export async function assembleShotPrompt(input: {
  shot: ShotSpec;
  productBlock: string;
  brandBlock?: string;
  colourVariantKey?: string | null;
  extra?: string | null;
  script?: string | null;
  /** The first reference image is the fixed founder photo — keep her identity. */
  characterRef?: boolean;
}): Promise<string> {
  const brand = input.brandBlock?.trim() || DEFAULT_BRAND_BLOCK;
  const colour = input.colourVariantKey
    ? COLOUR_VARIANTS.find((c) => c.key === input.colourVariantKey)
    : null;
  // Composited shots (Group 4 + Reviews + Lifestyle blocks): prompt for a
  // text-free background only; the copy is overlaid in code afterwards.
  const composited = TEXT_COMPOSITED_SHOTS.has(input.shot.id);

  const parts: string[] = [
    `[BRAND BLOCK]\n${brand}`,
    `[PRODUCT FACTS]\n${input.productBlock}`,
    `[SHOT: ${input.shot.label}]\n${input.shot.recipe}`,
  ];

  // PRODUCT IDENTITY LOCK.
  //
  // The founder's face has had a "MANDATORY IDENTITY LOCK" block for months and
  // her likeness is reliable. The product had one clause in a bulleted rule list
  // and drifts. Same problem, same remedy: state it separately, absolutely, and
  // in terms of what must be reproduced rather than what must be "kept accurate".
  //
  // The surface clause is the one that matters here. A mat whose identity is a
  // field of ~6,900 spikes was rendered as a plain black mat, and nothing in the
  // prompt had ever asked for the texture at all.
  if (!input.characterRef) {
    parts.push(
      `[PRODUCT — MANDATORY IDENTITY LOCK]\n` +
      `The reference photograph is the REAL product. Reproduce it exactly: the same shape, ` +
      `proportions, colour, materials, seams, stitching, fastenings and printed markings. ` +
      `Do not redesign it, restyle it, simplify it, smooth it, or give it parts it does not have.\n` +
      `SURFACE TEXTURE IS PART OF ITS IDENTITY. If the product has a repeating surface pattern ` +
      `(spikes, studs, discs, perforations, quilting, ribbing, mesh, knurling), that pattern must ` +
      `cover the ENTIRE surface it covers in the reference, in sharp focus, right to the edges, ` +
      `with no plain, smooth, blurred or faded regions. A surface rendered plain where the real ` +
      `product is textured is a WRONG PRODUCT, not a stylistic choice.\n` +
      // Presence alone was not enough. The spike field came back complete but
      // rendered black-on-black, where the real discs are mid-grey against
      // black fabric — the pattern was technically there and effectively
      // invisible. Contrast and shape carry the identity as much as coverage.
      `KEEP THE PATTERN'S OWN COLOUR AND CONTRAST. If the pattern is a different colour or tone from ` +
      `the material it sits on (grey discs on black fabric, white stitching on navy, chrome studs on ` +
      `leather), reproduce that difference at the SAME contrast as the reference. Do not render the ` +
      `pattern in the base material's colour, and do not darken, flatten or tone it down: a pattern ` +
      `that blends into its background has lost the thing that makes it visible. ` +
      `Reproduce its SHAPE too — flat discs stay flat discs, they do not become domes, bumps or studs.\n` +
      `Show exactly ONE of each part. No duplicate, mirrored, ghosted, translucent or shadow copy ` +
      `of the product or any of its parts anywhere in the frame.`,
    );
  }
  if (input.characterRef) {
    parts.push(
      `[FOUNDER — MANDATORY IDENTITY LOCK]\nThe FIRST reference image is the brand's founder. You MUST reproduce her EXACT face — identical facial features, bone structure, eyes, nose, mouth, skin tone, hair and age. This is non-negotiable: it is always the SAME founder in every image. Never invent, swap, beautify, age, or substitute a different person or a different face. Keep her identity pixel-faithful to the reference. Then place the REAL product she is holding — the exact device from the product reference image and the product facts — naturally in her hands at true-to-life scale. Never show a different, generic, or altered product.`,
    );
  }
  if (input.shot.needsText && !composited) {
    parts.push(`[BRAND COLOURS]\n${COLOUR_VARIANTS.map((c) => `${c.name} ${c.hex}`).join(", ")}`);
  }
  if (colour) parts.push(`[COLOUR DIRECTION] ${colour.name}: ${colour.injection}`);
  if (input.shot.kind === "video" && input.script) parts.push(`[SCRIPT / TALKING POINTS]\n${input.script}`);
  if (input.extra) parts.push(`[EXTRA DIRECTION]\n${input.extra}`);

  const verb = composited ? "text-free background" : `${input.shot.kind}-generation`;

  // VERBATIM BY DEFAULT.
  //
  // Handing the locks and the recipe to Claude to be "woven into one natural
  // prompt" paraphrases them, and a paraphrase loses specifics: hex colours, the
  // framing, "the box is X". Each generation then re-interprets the brief, which
  // is the client's "box and background colours are a new combo every iteration"
  // and "not following the brief". The locked buyer prompts already skip this
  // step for the same reason. Shots without one now get the same treatment: the
  // recipe and every lock reach the image model exactly as written.
  // HUB_CLAUDE_ASSEMBLE=1 restores the old rewrite.
  if (process.env.HUB_CLAUDE_ASSEMBLE !== "1") {
    if (composited) {
      parts.push(
        `[NO TEXT — ABSOLUTE]\nThe image must contain NO text, letters, numbers, words, captions, labels or logos ` +
        `anywhere. Leave the empty negative space the shot describes; the copy is added later in code.`,
      );
    } else {
      parts.push(
        `[BRAND COLOURS APPLY TO BACKGROUNDS ONLY]\nNever repaint or restyle the physical product; it keeps the real ` +
        `colour and materials shown in the reference. Render any required text with exact, complete spelling.`,
      );
    }
    return `${verb[0].toUpperCase()}${verb.slice(1)} prompt. Follow every block below exactly; do not substitute your own colours, layout or styling.\n\n${parts.join("\n\n")}`;
  }

  const prompt = `Assemble these into one final ${verb} prompt.\n\n${parts.join("\n\n")}`;
  const text = await claudeText({
    prompt,
    system: composited ? BACKGROUND_SYSTEM : SHOT_SYSTEM,
    maxTokens: 1200,
    // Deterministic assembly: temperature 0 so the shared style (cream
    // background, lighting) is identical across the angle set and every render
    // stays faithful to the recipe instead of being creatively re-interpreted.
    temperature: 0,
  });
  return text.trim();
}
