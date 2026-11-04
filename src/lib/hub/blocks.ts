import { claudeText } from "@/lib/claude";
import { COLOUR_VARIANTS, type LibraryTag } from "@/lib/hub/constants";

/**
 * Modular prompt assembly.
 *
 * Four block types combine into one engine-ready image prompt:
 *   Brand    — auto-injected every prompt, never selected (store setting)
 *   Product  — pulled from the product record by SKU at generate time
 *   Scene    — client-built, from the Scene Library (optional)
 *   Character— founder profile w/ Soul ID, from the Character Library (optional)
 *
 * Claude fires ONCE per generation job, at Generate time only — it merges the
 * blocks into a final prompt and returns it. Zero Claude calls during UI /
 * block selection.
 */

export type HubBlock = {
  id: string;
  tag: LibraryTag;
  name: string;
  prompt: string;
  meta: Record<string, unknown>;
};

// The client edits this in Hub settings. Auto-injected into every prompt.
export const DEFAULT_BRAND_BLOCK = `Alivio Plus — premium wellness brand for the chronic-illness ("spoonie") community.
Aesthetic: warm, calm, and nurturing. Soft natural light, gentle shadows, uncluttered composition, tactile natural textures (linen, oak, ceramic, knit).
Mood: reassuring and human, never clinical or cold. Photorealistic, editorial product photography quality.
Brand palette: ${COLOUR_VARIANTS.map((c) => `${c.name} ${c.hex}`).join(", ")}.
Always keep the product true to its real shape, colour, and scale. No text overlays, no logos other than the product's own.`;

// A minimal product row shape the builder needs (from the products table).
export type ProductForBlock = {
  title: string | null;
  sku: string | null;
  description_raw: string | null;
  category: string | null;
  attributes: Record<string, unknown> | null;
};

type Metafield = { namespace?: string; key?: string; value?: string };

/** First metafield whose key contains one of the needles, HTML-stripped. */
function mfValue(metafields: Metafield[], needles: string[]): string {
  const hit = metafields.find((m) => {
    const k = (m.key ?? "").toLowerCase();
    return needles.some((n) => k.includes(n));
  });
  return stripHtml(hit?.value ?? "").slice(0, 400);
}

/** Build the Product Block text from a stored product record. */
export function buildProductBlock(p: ProductForBlock): string {
  const attrs = (p.attributes ?? {}) as Record<string, unknown>;
  const shopify = (attrs.shopify ?? {}) as Record<string, unknown>;
  const metafields = (shopify.metafields as Metafield[] | undefined) ?? [];
  // Airtable is authoritative for copy when present (client edits flow here);
  // fall back to the scraped Shopify metafields when Airtable isn't wired up.
  const airtable = (attrs.airtable_copy ?? {}) as {
    features?: string;
    benefits?: string;
    specifications?: string;
  };
  const lines: string[] = [];
  lines.push(`Product: ${p.title ?? "Untitled"}`);
  if (p.sku) lines.push(`SKU: ${p.sku}`);
  if (p.category) lines.push(`Category: ${p.category}`);

  const benefits = airtable.benefits || mfValue(metafields, ["benefit"]);
  if (benefits) lines.push(`Benefits: ${benefits}`);
  const features = airtable.features || mfValue(metafields, ["feature"]);
  if (features) lines.push(`Features: ${features}`);

  const specs =
    airtable.specifications ||
    (attrs.specifications as string | undefined) ||
    mfValue(metafields, ["spec"]);
  if (specs) lines.push(`Specifications: ${specs}`);

  const materials = mfValue(metafields, ["material"]);
  if (materials) lines.push(`Materials: ${materials}`);

  // Physical facts ground the AI in the product's true size, scale, and
  // proportion — critical for believable lifestyle/ad imagery.
  const weight = shopify.weight;
  const weightUnit = shopify.weight_unit;
  const dimensions = mfValue(metafields, ["dimension", "dimen"]);
  const height = mfValue(metafields, ["height"]);
  const sizing = mfValue(metafields, ["sizing", "size"]);
  const physical: string[] = [];
  if (dimensions) physical.push(`dimensions ${dimensions}`);
  if (height) physical.push(`height ${height}`);
  if (weight) physical.push(`weight ${weight}${weightUnit ? ` ${weightUnit}` : ""}`);
  if (sizing) physical.push(`sizing ${sizing}`);
  if (physical.length) {
    lines.push(
      `Physical scale (render the product true to these real-world measurements): ${physical.join("; ")}`,
    );
  }

  const desc = stripHtml(p.description_raw ?? "").slice(0, 800);
  if (desc) lines.push(`Description: ${desc}`);

  const images = shopify.images as string[] | undefined;
  if (images?.length) lines.push(`Reference images: ${images.slice(0, 3).join(", ")}`);

  return lines.join("\n");
}

export type AssembleInput = {
  brandBlock: string;
  productBlock: string;
  sceneBlock?: string | null;
  characterBlock?: string | null;
  templateBlock?: string | null;
  colourVariantKey?: string | null;
  module: string; // product_photos | lifestyle | ugc_images | video
  script?: string | null; // video talking points / narration
  extra?: string | null; // free-text direction from the operator
};

const ASSEMBLY_SYSTEM = `You are a senior product-photography art director for a premium wellness brand.
You assemble modular creative blocks into ONE cohesive, vivid image-generation prompt for an AI image engine (Higgsfield / NanoBanana).

Rules:
- Merge every provided block into a single, natural, richly-detailed prompt. Do not list the blocks; weave them together.
- The Brand block sets the overall aesthetic and is non-negotiable. The Product block defines the exact subject — keep the product's real shape, colour, materials, and scale accurate. When the Product block lists physical measurements (dimensions/height/weight/sizing), honour them: the product must sit at a believable real-world size relative to any hands, furniture, or surroundings — never oversized or miniature.
- If a Template block is present, follow its composition/layout/format direction. If a Scene block is present, place the product in that environment. If a Character block is present, include that person interacting naturally with the product (for UGC, the character must be the same consistent person).
- If a colour direction is given, use it for the background/palette.
- Respect the content module: "product_photos" = clean studio/e-commerce shots; "lifestyle" = the product in a real, aspirational home/wellness setting, naturally in use, shot like a premium advertisement — hero the product in sharp focus with a clear focal point, flattering directional light, shallow depth of field, generous negative space for ad copy, and a composition that reads instantly at a glance; "ugc_images" = authentic person-with-product, phone-photo realism; "video" = a short UGC clip — describe motion, camera movement, and the person talking to camera, and weave in the provided script/talking points as what they say.
- Output ONLY the final prompt text. No preamble, no explanation, no markdown, no quotes.`;

/**
 * Assemble the final image prompt via a single Claude call. Called at Generate
 * time (by M4's queue) and by the preview endpoint.
 */
export async function assembleHubPrompt(input: AssembleInput): Promise<string> {
  const colour = input.colourVariantKey
    ? COLOUR_VARIANTS.find((c) => c.key === input.colourVariantKey)
    : null;

  const parts: string[] = [
    `[BRAND BLOCK]\n${input.brandBlock}`,
    `[PRODUCT BLOCK]\n${input.productBlock}`,
    `[CONTENT MODULE] ${input.module}`,
  ];
  if (input.templateBlock) parts.push(`[TEMPLATE BLOCK]\n${input.templateBlock}`);
  if (input.sceneBlock) parts.push(`[SCENE BLOCK]\n${input.sceneBlock}`);
  if (input.characterBlock) parts.push(`[CHARACTER BLOCK]\n${input.characterBlock}`);
  if (colour) parts.push(`[COLOUR DIRECTION] ${colour.name}: ${colour.injection}`);
  if (input.module === "video" && input.script) parts.push(`[SCRIPT / TALKING POINTS]\n${input.script}`);
  if (input.extra) parts.push(`[EXTRA DIRECTION]\n${input.extra}`);

  const prompt = `Assemble these blocks into one final image-generation prompt.\n\n${parts.join("\n\n")}`;

  const text = await claudeText({
    prompt,
    system: ASSEMBLY_SYSTEM,
    maxTokens: 1200,
    temperature: 0.7,
  });
  return text.trim();
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}
