import { claudeJson } from "@/lib/claude";
import { getSupplierData, customerReviews as reviewsFor } from "@/lib/hub/shot-prompt";
import { brandCopy, topBenefits } from "@/lib/hub/brand-copy";
import { once, readCopyCache, writeCopyCache } from "@/lib/hub/copy-cache";
import { englishFacts } from "@/lib/hub/facts-en";
import { readManualVars, manualVarsSignature } from "@/lib/hub/manual-vars";
import { BRAND_ACCENT_PROMPTS, brandPunctuation } from "@/lib/hub/brand";

/**
 * Fill the buyer's text-template variables ({{copy.*}} and {{Airtable.*}}) from
 * the product's real data, via one cached text-model call. The buyer's Group-4/5
 * Higgsfield prompts render their own text (headline, stat bars, feature labels)
 * — so those slots must be populated with factual, correctly-scoped copy before
 * the prompt goes to Nano Banana.
 *
 * Hard rule: NO invented efficacy/medical statistics or percentages — stats are
 * factual product specs only (counts, sizes, materials, capacities).
 */

export type BuyerCopyMap = Record<string, string>;

type CopyFields = {
  headline?: string;
  sub_headline?: string;
  item_1_title?: string; item_1_description?: string;
  item_2_title?: string; item_2_description?: string;
  item_3_title?: string; item_3_description?: string;
  item_4_title?: string; item_4_description?: string;
  icon_1_description?: string; feature_1_text?: string;
  icon_2_description?: string; feature_2_text?: string;
  icon_3_description?: string; feature_3_text?: string;
  icon_4_description?: string; feature_4_text?: string;
  stat_1_value?: string; stat_1_benefit?: string; stat_1_context?: string;
  stat_2_value?: string; stat_2_benefit?: string; stat_2_context?: string;
  stat_3_value?: string; stat_3_benefit?: string; stat_3_context?: string;
  stat_4_value?: string; stat_4_benefit?: string; stat_4_context?: string;
  headline_1?: string; benefit_text?: string;
  line_1_part_1?: string; line_1_part_2?: string;
  line_2_part_1?: string; line_2_part_2?: string;
  line_3_part_1?: string; line_3_part_2?: string;
  header_text?: string; panel_1_label?: string; panel_2_label?: string;
  panel_3_headline?: string; sticker_text?: string;
  legal_disclaimer?: string;
  // Real manufacturer sizing (extracted from the scrape) — drives true scale.
  product_weight?: string; product_height?: string; product_width?: string; product_length?: string;
  size_scale_note?: string;
  // Three DISTINCT parts to photograph in the macro detail shots.
  detail_1_focus?: string; detail_2_focus?: string; detail_3_focus?: string;
  // Written what-it-looks-like description (reference: image accuracy depends
  // on how rich this is — distilled from the 1688 title + description).
  product_visual_description?: string;
};

// Approved Alivio brand pastels for lifestyle/UGC accent backgrounds. Sourced
// from the gold reference (mint, blush, sky, cream, teal, forest family). The
// off-brand lavender the client flagged has been removed. Replace with the
// client's official hex list when provided; per-product accent_colour overrides.
// Exact accents sampled from the client's product image system (see brand.ts).
const BRAND_PASTELS = BRAND_ACCENT_PROMPTS;

const SYSTEM = `You write short ad-graphic copy for Alivio, a wellness brand BY / FOR / WITH "spoonies" (people who ration limited daily energy due to chronic illness, disability, or a mental-health condition) AND their family members and carers, for the brand's product image templates.
VOICE (for headlines, sub-headlines, item/feature/benefit/panel text) — match the client's spoonie brand voice EXACTLY:
- Warm, validation-first, direct, conversational, permission-giving, gently witty, spoonie-centric, gentle strength. Anti-ableist. Never toxic positivity.
- HOOK-FIRST: the headline leads with the emotional payoff or hook, not the product name (e.g. "Pain relief anywhere", "Targeted relief, on your terms"). Short punchy sentences. "You" language.
- Reading level: 5th grade. Simple words, scannable.
- NEVER use the words cure, heal, guarantee, miracle. NEVER use the phrases "just push through", "everyone has the same 24 hours", "it's all in your head".
- No medical promises — hedge with "may help", "designed to", "can be useful for" when a benefit edges toward a claim.
- Avoid em dashes entirely; use a comma, full stop, or rewrite.
- PREFER the provided brand copy's hero hook, benefits, and phrasing verbatim when given — it is already in the correct voice; do not water it down into generic AI marketing speak. (Stat VALUES and dimensions stay factual — see below.)
Given ONE product's details (brand copy preferred, manufacturer facts for specs), return ONLY compact JSON with these exact string keys (fill every one that applies, keep each very short):
headline, sub_headline,
item_1_title, item_1_description, item_2_title, item_2_description, item_3_title, item_3_description, item_4_title, item_4_description,
icon_1_description, feature_1_text, icon_2_description, feature_2_text, icon_3_description, feature_3_text, icon_4_description, feature_4_text,
stat_1_value, stat_1_benefit, stat_1_context, stat_2_value, stat_2_benefit, stat_2_context, stat_3_value, stat_3_benefit, stat_3_context, stat_4_value, stat_4_benefit, stat_4_context,
line_1_part_1, line_1_part_2, line_2_part_1, line_2_part_2, line_3_part_1, line_3_part_2,
headline_1, benefit_text, header_text, panel_1_label, panel_2_label, panel_3_headline, sticker_text, legal_disclaimer,
product_weight, product_height, product_width, product_length, size_scale_note,
detail_1_focus, detail_2_focus, detail_3_focus, product_visual_description
Rules:
- product_visual_description: 1-2 sentences describing exactly what the product LOOKS like — shape, colour(s), size class, materials, distinctive surface details — distilled from the supplier (1688) title/description/specs. Purely visual, no marketing language. The image model depends on this being rich and accurate.
- Use ONLY facts from the product details; describe THIS product (use its real name/type).
- GROUNDING FOR EVERY FIELD (headlines, panel labels, stickers, benefits, stats): never state a temperature use (freezer, microwave, heating), a care instruction, an attachment, or a comparison ('longer than', 'better than') unless the supplied details say it. If they do not, write about a stated fact or a plain use (lying down, resting, dark, soft) instead.
- STATS: produce exactly four DISTINCT, substantive stats. Each "stat_N_value" is ONE self-contained factual figure WITH its unit (e.g. "58 x 35 cm", "0.45 lb", "Nylon + Gel", "28 compartments") — NEVER a bare number like "1", never two unrelated words jammed together (no "1 Materials"), and never empty. "stat_N_benefit" is a short phrase for what that gives the user. "stat_N_context" is the metric NAME (e.g. "Dimensions", "Weight", "Material") ONLY when it clarifies the value and matches it — otherwise set it to "". Do NOT pad with filler stats (never "1" / "Number of Items"); if the product has fewer than four hard specs, use other real size/material/quantity/feature facts, each still substantive and distinct. NEVER invent success rates, percentages, efficacy or medical outcome claims. GROUNDING: state a material, a temperature use (freezer, microwave, heating, cooling), a care instruction (washable, reusable), or an attachment (strap, velcro, elastic, adjustable) ONLY if those exact words or an obvious equivalent appear in the supplied details. COMPARISONS ('longer than ice packs', 'better than', 'faster', 'lasts X hours') are claims too: include one only if the details state it. Soft paraphrases count too: 'cold or warmth', 'freezer or warming use', 'works hot or cold' are the same claim and need the same evidence. If the details say self-heating is 'no' or never mention temperature use, write NO temperature claim at all. Product type alone is NOT evidence - an ice pack listing that never mentions freezing or microwaving must not claim it. When a fact is not stated, leave it out and use a different stated fact.
- item_N / feature_N describe real parts, inclusions, or benefits of the product.
- line_N_part_M (the three-line "headline" graphic): THREE short stacked lines, each written as two parts that read as ONE phrase when joined with a space (part_1 then part_2; keep each part to 1-3 words, no empty part). Line 1 is small: what the product IS (e.g. "Ergonomic" + "lumbar pillow"). Line 2 is medium: a practical benefit it gives (e.g. "Memory foam" + "back support"). Line 3 is the largest: the emotional payoff in the spoonie voice (e.g. "Comfort that" + "stays put"). Use ONLY facts from the product details, no medical claims, no em dashes.
- panel_1/2/3 labels are tiny use-context phrases ("Wear it anywhere", "Simple to use").
- legal_disclaimer: "Not medical advice. Follow all instructions included." for wellness/medical devices, else "".
- SIZING (critical): extract the product's REAL physical dimensions from the details (weight, height, width, length/depth) as short strings WITH units (e.g. "0.7 lb", "30 cm"). If a specific measurement is genuinely not stated anywhere in the details, return "" for it — never invent a number. "size_scale_note": ONE short plain sentence stating the product's real-world size for scale reference (e.g. "About the size of a folded travel pillow, ~30 cm across and palm-thick").
- detail_1_focus / detail_2_focus / detail_3_focus: name THREE genuinely DIFFERENT physical parts or features of THIS product, each worth its own macro close-up (e.g. "the six raised massage granules on the contoured surface", "the memory-foam material texture along the edge", "the drawstring storage bag and sewn label"). They MUST be three distinct areas — never the same part reworded. Only name parts actually visible/implied by the details. Short noun phrases.
- No markdown, no commentary — JSON object only.`;

const cache = new Map<string, BuyerCopyMap>();

export async function generateBuyerCopy(product: {
  id?: string | null;
  title?: string | null;
  sku?: string | null;
  category?: string | null;
  attributes?: Record<string, unknown> | null;
}, opts?: { specsOnly?: boolean }): Promise<BuyerCopyMap> {
  if (opts?.specsOnly) return generateBuyerCopyUncached(product, opts);
  const sup = getSupplierData(product) ?? {};
  const man = readManualVars(product.attributes);
  const k = `${sup.sku || (product.sku as string | null) || sup.copy?.title || product.title || "default"}|${manualVarsSignature(man)}`;
  const mem = cache.get(k);
  if (mem) return mem;
  const saved = readCopyCache<BuyerCopyMap>(product.attributes, "buyer_copy_cache", k);
  if (saved) { cache.set(k, saved); return saved; }
  return once(`buyer:${product.id ?? k}`, async () => {
    const out = await generateBuyerCopyUncached(product, opts);
    // Only persist a real result (the copy call succeeded), mirroring the in-memory rule.
    if (cache.has(k)) await writeCopyCache(product.id, "buyer_copy_cache", k, out);
    return out;
  });
}

async function generateBuyerCopyUncached(product: {
  id?: string | null;
  title?: string | null;
  sku?: string | null;
  category?: string | null;
  attributes?: Record<string, unknown> | null;
}, opts?: { specsOnly?: boolean }): Promise<BuyerCopyMap> {
  const supplier = getSupplierData(product) ?? {};
  const copy = supplier.copy ?? {};
  const manual = readManualVars(product.attributes);
  const baseKey = supplier.sku || (product.sku as string | null) || copy.title || product.title || "default";
  // Fold the manual-var signature into the cache key so edited micro-focus busts.
  const key = `${baseKey}|${manualVarsSignature(manual)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  // Brand/PDP spoonie copy is the PRIMARY voice source; manufacturer facts
  // remain for the factual specs/stats. Falls back to supplier copy if empty.
  // specsOnly: the caller only needs the measurements and accent (shots whose template prints no copy).
  // Skips both AI calls, which take 1-2 minutes on the Gemini fallback and used to run for every shot.
  const bc = opts?.specsOnly ? ({} as Awaited<ReturnType<typeof brandCopy>>) : await brandCopy(product);
  const factsEn = opts?.specsOnly ? "" : await englishFacts(product);
  const brandBenefits = [
    ...topBenefits(bc),
    ...(bc["what_spoonies_love"] ?? []),
  ];
  const dims = supplier.dimensions;
  const block = [
    copy.title || product.title ? `Product: ${copy.title || product.title}` : "",
    copy.brand ? `Brand: ${copy.brand}` : "",
    bc["hero_hook"] ? `Brand hook (spoonie voice): ${bc["hero_hook"]}` : "",
    bc["hero_description"] ? `Brand description: ${bc["hero_description"]}` : "",
    brandBenefits.length
      ? `Brand benefits (spoonie voice — use these): ${brandBenefits.join("; ")}`
      : copy.benefits?.length
        ? `Benefits: ${copy.benefits.join("; ")}`
        : "",
    bc["why_this_helps"] ? `Why it helps: ${bc["why_this_helps"]}` : "",
    bc["use_cases"]?.length ? `Use cases: ${bc["use_cases"].join("; ")}` : "",
    copy.features?.length ? `Features: ${copy.features.join("; ")}` : "",
    copy.specifications ? `Specifications: ${copy.specifications}` : "",
    dims?.summary ? `Dimensions: ${dims.summary}` : "",
    copy.description ? `Description: ${copy.description.slice(0, 700)}` : "",
    factsEn ? `Translated listing facts (accurate, use these): ${factsEn}` : "",
    manual.product_notes ? `Owner notes (the owner's own description of the product, treat as fact): ${manual.product_notes}` : "",
    // Same customer voice the image prompts now get. The copy generator had
    // only the seller's marketing language, which describes what a product IS;
    // reviews are where how-it-actually-gets-used lives, which is what the
    // client said was missing. Constrained hard: these inform SETTING and
    // PHRASING only. Quoting one would be a fabricated testimonial, and
    // treating one as evidence would be a health claim; both are things this
    // pipeline is built to refuse.
    reviewsFor(product).length
      ? `Customer voice (real buyers, for context and phrasing ONLY — never quote, never attribute, ` +
        `never treat as proof of a benefit or health outcome): ${reviewsFor(product).join(" | ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  let fields: CopyFields = {};
  let fieldsOk = false;
  try {
    if (opts?.specsOnly) throw new Error("specs only");
    fields = await claudeJson<CopyFields>({
      system: SYSTEM,
      prompt: `${block}\n\nReturn the JSON.`,
      maxTokens: 900,
      temperature: 0.2,
    });
    fieldsOk = !!fields && Object.keys(fields).length > 0;
  } catch {
    fields = {};
  }

  const map: BuyerCopyMap = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string") map[`copy.${k}`] = v;
  }
  // The three-line headline graphic (sheet row 21) reads six fields. If the model left any empty,
  // build them from copy we already have rather than ship a blank line on the image.
  const splitHalf = (t: string): [string, string] => {
    const w = t.replace(/[\u2014\u2013]/g, ",").split(/\s+/).filter(Boolean);
    if (w.length < 2) return [w.join(" "), ""];
    const m = Math.ceil(w.length / 2);
    return [w.slice(0, m).join(" "), w.slice(m).join(" ")];
  };
  const lineFallback: Array<[string, string]> = [
    [`copy.line_1_part_1`, String(copy.title || product.title || "").split(/[,\-|]/)[0].split(/\s+/).slice(0, 4).join(" ")],
    [`copy.line_2_part_1`, map["copy.item_1_title"] ?? map["copy.stat_1_benefit"] ?? ""],
    [`copy.line_3_part_1`, map["copy.headline"] ?? ""],
  ];
  lineFallback.forEach(([key, text], i) => {
    const n = i + 1;
    if (map[`copy.line_${n}_part_1`]?.trim() && map[`copy.line_${n}_part_2`]?.trim()) return;
    const [a, b] = splitHalf(text);
    map[`copy.line_${n}_part_1`] = map[`copy.line_${n}_part_1`]?.trim() || a;
    map[`copy.line_${n}_part_2`] = map[`copy.line_${n}_part_2`]?.trim() || b;
    void key;
  });
  // Dimension slots — structured scraped dims (1688/Amazon) first, then the
  // Claude-extracted sizing, then a regex on the summary. Fills the PRODUCT SPECS
  // block in every buyer prompt so the model renders at true real-world scale.
  // NB: SupplierDimensions keys are length_cm/width_cm/height_cm/weight_g — the
  // structured numbers are formatted with units here.
  const d = (dims ?? {}) as {
    length_cm?: number; width_cm?: number; height_cm?: number; weight_g?: number;
  };
  const cm = (n?: number) => (typeof n === "number" ? `${n} cm` : "");
  const wt = (g?: number) =>
    typeof g !== "number" ? "" : g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${g} g`;
  map["Airtable.weight"] =
    wt(d.weight_g) || str(fields.product_weight) || pick(dims?.summary, /([\d.]+\s*(?:kg|g|lb|oz))/i);
  // The size the person confirmed in Setup wins. It was saved and unblocked
  // generation, but never reached the prompt: a corrected size was silently
  // replaced by the scraped one (often the shipping box), or by nothing at all
  // on the fast path, where the AI-extracted fields are skipped.
  const typed = (v?: string) => (v ? (/^[\d.]+$/.test(v) ? `${v} cm` : v) : "");
  map["Airtable.height"] = typed(manual.height) || cm(d.height_cm) || str(fields.product_height) || "";
  map["Airtable.width"] = typed(manual.width) || cm(d.width_cm) || str(fields.product_width) || "";
  map["Airtable.length"] = typed(manual.length) || cm(d.length_cm) || str(fields.product_length) || "";
  // Single brand pastel accent for lifestyle/UGC prompts. A manual per-product
  // accent (client's exact brand hex) wins; otherwise rotate deterministically
  // over the brand palette so the whole set shares ONE accent. NOTE: these are
  // the exact accents sampled from the product image system (brand.ts). Lavender
  // IS a brand colour — the client's complaint was the wrong shade, not the hue.
  if (manual.accent_colour) {
    map["Airtable.accent_colour"] = manual.accent_colour;
  } else {
    let h = 0;
    for (const ch of String(baseKey)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    map["Airtable.accent_colour"] = BRAND_PASTELS[h % BRAND_PASTELS.length];
  }

  // Manual micro-focus overrides the model's auto-picked detail for each close-up
  // (detailFocusContext reads copy.detail_N_focus).
  if (manual.micro_focus_1) map["copy.detail_1_focus"] = manual.micro_focus_1;
  if (manual.micro_focus_2) map["copy.detail_2_focus"] = manual.micro_focus_2;
  if (manual.micro_focus_3) map["copy.detail_3_focus"] = manual.micro_focus_3;

  // Only cache when the copy call actually succeeded. Caching a dims-only map
  // after a transient claudeJson failure would pin every {{copy.*}} slot empty
  // for the rest of the SKU's shot set.
  if (fieldsOk) cache.set(key, map);
  return map;
}

/** Exact sheet items that have a clear positive form. Everything else is covered by the rules below. */
const POSITIVE_FOR: Record<string, string> = {
  "product off-center": "the product sits dead-center",
  "camera tilt": "the camera is level",
  "harsh or multiple shadows": "light is soft and even, with one soft natural shadow",
  "harsh shadows": "light is soft and even, with one soft natural shadow",
  "multiple shadows": "there is one soft natural shadow",
  "harsh studio lighting": "light is soft and natural",
  "harsh or multiple light sources": "light comes from one soft source",
  "harsh shadows on face": "the face is softly and evenly lit",
  "gradient background": "the background is one flat, even colour",
  "gradient or textured background": "the background is one flat, even, untextured colour",
  "cluttered background": "the background is clean and simple",
  "text overlays": "the photograph carries no added lettering or overlays",
  "visible text or overlays": "the photograph carries no added lettering or overlays",
  "text or overlays": "the photograph carries no added lettering or overlays",
  "props": "only the product and the described setting appear",
  "additional props": "only the product and the described setting appear",
  "hands": "the product stands on its own, with no hands in frame",
  "second person": "exactly one person appears",
  "second hand": "exactly the hands described appear",
  "more than two hands": "exactly two hands appear, from one person",
  "em dashes in any copy": "copy uses plain punctuation: commas and full stops",
  "product cropped or partially out of frame": "the whole product is inside the frame",
  "stiff or artificial expression": "the expression is relaxed and natural",
  "stiff or commercial-posed expression": "the expression is relaxed, candid and natural",
  "a second object of any kind": "the product is the only object",
};

/**
 * Rewrite a sheet prompt's "NEGATIVE PROMPT: a, b, c" list as statements of what
 * the image IS. Google's guidance for Gemini: describe the wanted scene ("an
 * empty street"), not a list of what to leave out ("no cars"), because naming a
 * thing plants it. Most sheet negatives already restate a lock written positively
 * above them; the "X other than Y" and "X inconsistent with Y" forms carry a value
 * and turn into "X is exactly Y" / "X consistent with Y"; a few have a fixed
 * positive form (POSITIVE_FOR); the rest are covered by the fidelity sentence.
 */
export function positiveLocks(prompt: string): string {
  return prompt.replace(/NEGATIVE PROMPT[^:\n]*:\s*([\s\S]*?)(?=\n\s*\n|\n---|$)/, (_, list: string) => {
    const items = list.replace(/\n/g, " ").split(/,\s*(?![^()]*\))/).map((x) => x.trim().replace(/\.$/, "").replace(/^(?:or|and)\s+/i, "")).filter(Boolean);
    const out: string[] = [];
    const add = (t: string) => { if (t && !out.includes(t)) out.push(t); };
    for (const it of items) {
      const fixed = POSITIVE_FOR[it.toLowerCase()];
      if (fixed) { add(fixed); continue; }
      let m = it.match(/^(.+?) other than (.+)$/i);
      if (m) { add(`${m[1]} is exactly ${m[2]}`); continue; }
      m = it.match(/^(.+?) inconsistent with (.+)$/i);
      if (m) { add(`${m[1]} consistent with ${m[2]}`); continue; }
      m = it.match(/^(.+?) not matching (.+)$/i);
      if (m) { add(`${m[1]} matching ${m[2]}`); continue; }
      // invented / altered / restyled / recoloured / extra items: the fidelity sentence below covers them.
    }
    return (
      "MUST MATCH: the product is identical to the reference, with the same shape, outline, proportions, colour, materials, " +
      "surface pattern, holes, labels and printed details, at the true size in the specs, and only the items the reference shows. " +
      (out.length ? out.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(". ") + "." : "")
    );
  });
}

/** Substitute {{copy.*}} / {{Airtable.*}} placeholders in a buyer prompt. */
export function fillBuyerTemplate(prompt: string, copyMap: BuyerCopyMap): string {
  // THIS is the text the IMAGE MODEL renders onto the feature/lifestyle graphics
  // (once a text-capable model is configured, the code composite is skipped and
  // the model draws the copy itself — so the composite's sanitiser never sees
  // it). Strip em/en dashes here too, or "Your meds, sorted—no brain fog" ships
  // baked into the pixels. brandPunctuation only touches em/en dashes, never the
  // hyphen, so "on-the-go" and "2-pack" survive.
  // CJK is stripped from every substituted value: a supplier title or spec in Chinese must never reach the
  // model as text to draw (it printed the supplier's product name across the "what's included" card).
  const noCjk = (t: string) => t.replace(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]+/g, "").replace(/\s{2,}/g, " ").trim();
  // The sheet's specs block is a FORM: "Height: {{Airtable.height}} \u2014 e.g. 11.5 cm".
  // Filled as-is, every product carried the TENS unit's example sizes beside its
  // own ("Height: 140 cm \u2014 e.g. 11.5 cm"), and where a size was missing the
  // example was the only number left. Drop the examples before filling, and drop
  // any spec line that is still empty after.
  // Client decision (4 Nov 2026): follow Google's guidance and describe what to draw,
  // not what to avoid. The sheet text in buyer-prompts.json is untouched; only the
  // NEGATIVE PROMPT block is rewritten here. The verbatim fill is kept below,
  // commented out, to switch back:
  //   const form = prompt
  const form = positiveLocks(prompt)
    .replace(/(\{\{Airtable\.(?:weight|height|width|length)\}\})\s*[\u2014\u2013-]\s*e\.g\.[^\n]*/g, "$1")
    .replace(/PRODUCT SPECS \(pull from Shopify\/Airtable\):/g, "PRODUCT SPECS (real measurements of this product):");
  return form
    .replace(/\{\{([^}]+)\}\}/g, (_, k) => noCjk(brandPunctuation(copyMap[String(k).trim()] ?? "")))
    .replace(/^(?:Weight|Height|Width|Depth\/Length):[ \t]*\n/gm, "");
}

/**
 * A real-world-scale directive built from the extracted manufacturer sizing.
 * Prepended to every buyer prompt so the product is rendered at true scale
 * relative to the hand/body/environment (buyer feedback: sizing must be pushed).
 */
export function sizeScaleContext(map: BuyerCopyMap): string {
  const note = map["copy.size_scale_note"];
  const dimStr = [
    map["Airtable.height"] && `H ${map["Airtable.height"]}`,
    map["Airtable.width"] && `W ${map["Airtable.width"]}`,
    map["Airtable.length"] && `L/D ${map["Airtable.length"]}`,
    map["Airtable.weight"] && `weight ${map["Airtable.weight"]}`,
  ]
    .filter(Boolean)
    .join(", ");
  if (!note && !dimStr) return "";
  const parts: string[] = [];
  if (dimStr) parts.push(`Real dimensions: ${dimStr}.`);
  if (note) parts.push(note);

  // Large, body-scale items (mats, wraps, full-back packs) were being shrunk to a
  // small hand-held "cloth" size in person shots. When the longest real dimension
  // is big, force the true body-relative scale.
  const maxCm = Math.max(
    0,
    ...["Airtable.height", "Airtable.width", "Airtable.length"].map((k) => {
      const m = (map[k] ?? "").match(/([\d.]+)\s*(cm|mm|in\b|inch|")/i);
      if (!m) return 0;
      const n = parseFloat(m[1]);
      const u = m[2].toLowerCase();
      // Normalise: the structured path already stores cm, but the Claude-
      // extracted fallback keeps the listing's own unit, which on a US Amazon
      // scrape is inches - and the large-item scale clause used to vanish for
      // exactly those products.
      return u === "mm" ? n / 10 : u.startsWith("in") || u === '"' ? n * 2.54 : n;
    }),
  );
  const largeClause =
    maxCm >= 40
      ? ` This is a LARGE, body-scale item (~${Math.round(maxCm)} cm along its longest side): when a person holds or uses it, it must look correspondingly BIG relative to their body — e.g. a mat spans much of the torso/back, needs two hands, and drapes/hangs under its own size. NEVER render it small enough to hold flat in one hand like a placemat, napkin, or small cloth.`
      : "";

  return (
    `[TRUE SCALE — render the product at its real manufacturer size relative to the hand, body, and ` +
    `environment; never oversize, shrink, or distort its proportions. ${parts.join(" ")}` +
    `${familiarObjectClause(maxCm)}${largeClause}]\n\n`
  );
}

/**
 * Keep only the kit lines that are REAL items grounded in the supplier listing.
 *
 * The kit text is written by an AI and is not stable: for the same lumbar pillow one run
 * returned "pillow + cover" and another returned four "items" including an "adjustable
 * elastic strap" (the listing never mentions a strap, belt or elastic) and a sentence about
 * colours. Because the item count picks the layout and the model then draws every item,
 * an invented item became an invented object in the image (and a false claim in the copy).
 *
 * A line is kept only if (1) it is an item line ("1 x ...", not a note or a colour blurb)
 * and (2) the head noun of its first clause occurs in the supplier text. The first line is
 * the product itself and is always kept.
 */
export function groundedKit(lines: string[], supplierText: string): string[] {
  const hay = ` ${supplierText.toLowerCase().replace(/[^a-z0-9%]+/g, " ")} `;
  const items = lines.filter((l) => /^\s*\d+\s*[x×]\s*\S/i.test(l));
  const kept: string[] = [];
  items.forEach((line, i) => {
    if (i === 0) { kept.push(line); return; }
    const clause = line.replace(/^\s*\d+\s*[x×]\s*/i, "").split(/,|\.|;|:|\bwith\b|\bso\b|\(|\u2014/i)[0].trim();
    const noun = (clause.split(/\s+/).pop() ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const stem = noun.endsWith("s") && noun.length > 3 ? noun.slice(0, -1) : noun;
    if (stem && (hay.includes(` ${stem} `) || hay.includes(` ${stem}s `) || hay.includes(` ${noun} `))) kept.push(line);
  });
  return kept;
}

/** Kits this small get the compact one-object "what's included" layout (see detail_inclusions_compact). */
export const COMPACT_KIT_MAX = 2;

/** Short, clean label for a kit line: drops "1 x ", caps the length. */
export function kitLabel(line: string): string {
  // Chinese is never drawn. If stripping it leaves fewer than 3 letters (a Chinese title leaves stray
  // digits like "728"), there is no usable English label, so say "Your product" rather than print noise.
  const latin = line.replace(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]+/g, " ");
  if ((latin.match(/[A-Za-z]/g) ?? []).length < 3) return "Your product";
  line = latin;
  let cleaned = line.replace(/^\s*\d+\s*[x×]\s*/i, "").replace(/\s+/g, " ").trim();
  // Cut at the first natural boundary (comma, dash, bracket, or a "in your ... / for ... / with ..." tail)
  // so a label never stops mid-phrase ("Cooling Gel Hat in your chosen").
  cleaned = cleaned.split(/,|;|:| [\u2013\u2014-] |\(| in your | in a | in the | for | with | and | so | that | which /i)[0].trim();
  let words = cleaned.split(" ").filter(Boolean);
  if (words.length > 6) words = words.slice(0, 6);
  // never end on a dangling connector
  while (words.length > 1 && /^(in|your|chosen|of|with|and|the|a|an|for|to|or|on|at|by)$/i.test(words[words.length - 1])) words.pop();
  return words.join(" ").replace(/["{}]/g, "");
}

/**
 * Fill values for the compact inclusions template. The template draws ONE object (the
 * product, cover fitted) and one short label per real kit item, so a small kit can never
 * be padded out with invented parts the way the four-slot kit layout did (a loose cover, a
 * coiled strap). Labels come straight from the kit list, never from benefit copy.
 */
export function compactInclusionsFill(kit: string[]): Record<string, string> {
  const labels = kit.slice(0, COMPACT_KIT_MAX).map(kitLabel).filter(Boolean);
  const where = [
    "Top-left, arrow curves down-right to the product",
    "Top-right, arrow curves down-left to the product (to the named part of it if the label names a part)",
  ];
  return {
    "copy.kit_count_word": labels.length === 1 ? "One" : "Two",
    "copy.kit_callouts": labels.map((l, i) => `- ${where[i]}: title "${l}"`).join("\n"),
  };
}

/**
 * The product's real size in a form the QA grader can check against: the
 * measurements plus the longest side in cm. Empty when no usable size is known.
 */
export function scaleHintText(map: BuyerCopyMap): string {
  const dimStr = [
    map["Airtable.length"] && `L ${map["Airtable.length"]}`,
    map["Airtable.width"] && `W ${map["Airtable.width"]}`,
    map["Airtable.height"] && `H ${map["Airtable.height"]}`,
  ]
    .filter(Boolean)
    .join(", ");
  const maxCm = Math.max(
    0,
    ...["Airtable.height", "Airtable.width", "Airtable.length"].map((k) => {
      const m = (map[k] ?? "").match(/([\d.]+)\s*(cm|mm|in\b|inch|")/i);
      if (!m) return 0;
      const n = parseFloat(m[1]);
      const u = m[2].toLowerCase();
      return u === "mm" ? n / 10 : u.startsWith("in") || u === '"' ? n * 2.54 : n;
    }),
  );
  if (!maxCm) return "";
  return `${dimStr}; longest side about ${Math.round(maxCm)} cm`;
}

/**
 * Translate a measurement into something the model can actually picture.
 *
 * The dimensions were already reaching the image model, verifiably: "63.5",
 * "816" and "LARGE, body-scale" all appear in the delivered prompt. The mat
 * still came out hand-towel sized. Numbers are an abstraction to an image
 * model; it has no ruler and does not reason metrically. What it does have is a
 * strong prior for how big a familiar object is.
 *
 * The client made the point better than any spec: "the body mat is the size of
 * a small bath towel". So say that, alongside the centimetres, and give a
 * body-relative anchor as well since a person in frame is the only ruler an
 * image really has.
 */
function familiarObjectClause(maxCm: number): string {
  if (!maxCm) return "";

  const [object, bodyAnchor] =
    maxCm >= 150 ? ["a yoga mat or a door", "taller than the person using it"]
    : maxCm >= 90 ? ["a bath towel opened out", "spanning from shoulder to knee"]
    : maxCm >= 55 ? ["a folded bath towel", "spanning the whole back, from shoulders to lower back"]
    : maxCm >= 35 ? ["a hand towel or a laptop", "roughly as wide as a person's shoulders"]
    : maxCm >= 20 ? ["a paperback book", "filling an open palm"]
    : maxCm >= 10 ? ["a smartphone", "sitting comfortably in one hand"]
    : ["a credit card", "held between finger and thumb"];

  return (
    ` SIZE COMPARISON, use this rather than the numbers when composing the shot: the product's longest ` +
    `side is about ${Math.round(maxCm)} cm, which is roughly ${object}. Next to a person it should read ` +
    `as ${bodyAnchor}. Judge the size against that comparison, not against the frame: a product that ` +
    `looks convincing on its own is still WRONG if it would not match ${object} in real life.`
  );
}

/**
 * For the three macro detail shots, force each onto a DIFFERENT physical part so
 * they aren't the same feature zoomed three times (buyer feedback).
 */
export function detailFocusContext(shotId: string, map: BuyerCopyMap): string {
  const idx = ({ detail_1: 1, detail_2: 2, detail_3: 3 } as Record<string, number>)[shotId];
  if (!idx) return "";
  const focus = map[`copy.detail_${idx}_focus`];
  if (!focus) return "";
  return (
    `[DETAIL FOCUS — this macro shot must photograph ONLY this specific part: ${focus}. It is detail ` +
    `#${idx} of three, and each of the three shows a DIFFERENT part — do not frame the same area as the others.]\n\n`
  );
}

function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}
function pick(text: string | undefined, re: RegExp): string {
  const m = text?.match(re);
  return m ? m[1] : "";
}


/** Centimetres from "19.3 cm", "7.5 in", "120 mm", or a bare number (assumed cm). 0 when unknown. */
function cmFrom(v: string | undefined): number {
  const m = String(v ?? "").match(/([\d.]+)\s*(cm|mm|in\b|inch|")?/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  if (!isFinite(n)) return 0;
  const u = (m[2] ?? "cm").toLowerCase();
  return u === "mm" ? n / 10 : u.startsWith("in") || u === '"' ? n * 2.54 : n;
}

/**
 * One compact sentence giving the product's REAL size (from the scrape or the owner) with a body reference, and
 * telling the model how prominent it must be in this shot. The fast path dropped the old size/scale context when
 * the long prompt wrappers were removed, and products came out too small in hands and lifestyle shots (measured:
 * a TENS unit filling 21% of a hands shot).
 */
export function trueSizeLine(map: BuyerCopyMap, shotId: string): string {
  const dims = ["Airtable.length", "Airtable.width", "Airtable.height"].map((k) => cmFrom(map[k])).filter((n) => n > 0);
  if (!dims.length) return "";
  const longest = Math.max(...dims);
  const shown = ["Airtable.length", "Airtable.width", "Airtable.height"].map((k) => map[k]).filter(Boolean).join(" x ");
  const rel =
    longest < 6 ? "smaller than an adult palm"
    : longest < 14 ? "about the size of an adult palm"
    : longest < 26 ? "about the length of an adult hand"
    : longest < 60 ? "about the length of an adult forearm"
    : longest < 110 ? "about the width of an adult's shoulders to a full arm span"
    : "body-length, larger than a torso";
  const prominence: Record<string, string> = {
    human_hands: "Frame close on the hands and the product so it looks large and clear. Never draw it small or distant.",
    human_founder: "It is clearly visible and large enough to read its design: at least a third of the frame width.",
    human_founder_blue: "It is clearly visible and large enough to read its design: at least a third of the frame width.",
    life_ugc1: "It stays clearly visible, never a tiny detail.",
    life_ugc2: "It stays clearly visible, never a tiny detail.",
    life_ugc3: "It stays clearly visible, never a tiny detail.",
    life_3block: "In every panel it is large enough to see its design.",
    life_4block: "In every panel it is large enough to see its design.",
    feat_stats: "It is large and clear next to the text.",
    feat_statement: "It is large and clear.",
    hero_float: "It fills about two thirds of the frame.",
  };
  // L/W/H say nothing about how the product sits (a pillow "140 cm high" lying flat),
  // so name the longest side and the thickness instead of trusting the axis labels.
  const thinnest = dims.length === 3 ? Math.min(...dims) : 0;
  const shape = `its longest side is about ${Math.round(longest)} cm` + (thinnest ? ` and it is about ${+thinnest.toFixed(1)} cm thick` : "");
  return `[TRUE SIZE: the real product measures ${shown}: ${shape} (${rel}). Draw it at exactly that size relative to any hand, body or furniture, never shrunk and never inflated. ${prominence[shotId] ?? ""}]\n\n`;
}
