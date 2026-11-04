import { claudeText } from "@/lib/claude";
import { getSupplierData } from "@/lib/hub/shot-prompt";
import { brandCopy, topBenefits } from "@/lib/hub/brand-copy";
import { readManualVars } from "@/lib/hub/manual-vars";
import {
  BRAND_COLOUR_DIRECTIVE,
  BRAND_FONT_DIRECTIVE,
  CREAM_PANEL_DIRECTIVE,
  PRODUCT_TEXT_DIRECTIVE,
  MARGIN_CREAM,
  MARGIN_FULL_BLEED,
  MACRO_TIGHT,
} from "@/lib/hub/brand";

/**
 * Ground every shot in real product info — HOW it's used, its key benefits, and
 * (via sizeScaleContext) its real size — derived from the scraped Amazon/1688
 * data. The buyer found that batch generation loses the size/use context that a
 * one-off prompt carries; pushing this layer into the prompt restores it.
 *
 *  - productUsageContext(): the strong "person is ACTIVELY USING it" directive
 *    for person/lifestyle/video shots.
 *  - productBrief(): a compact what-it-is / how-it's-used / key-benefits layer
 *    for the remaining product shots (angles, details, features), which
 *    previously only carried sizing.
 */

const usageSentenceCache = new Map<string, string>();
const ctxCache = new Map<string, string>();
const briefCache = new Map<string, string>();

// Shots that depict a person USING the product — they need the full usage directive.
const USAGE_SHOTS = new Set([
  "human_founder",
  // The blue founder variant is the SAME shot on a blue panel; leaving it out
  // meant slot 14 rendered without the usage directive or the brand style
  // while slot 13 had both.
  "human_founder_blue",
  "human_hands",
  "life_ugc1",
  "life_ugc2",
  // The third UGC setting was missing: slot 24 was the one UGC shot generated
  // without the active-use directive and without the spoonie brand style.
  "life_ugc3",
  "life_4block",
  "life_3block",
  "video_ugc",
]);
// human_flatlay is deliberately NOT here. It has no person in it - the recipe
// is a top-down knolling layout that forbids props and people - and the usage
// directive it used to receive ordered "the person is ACTIVELY USING the
// product RIGHT NOW ... lying flat on their BACK on top of it" into a shot
// whose recipe forbids exactly that. The model reconciled the contradiction
// however it could, which is consistent with this being the set's most
// persistent failure. It gets the compact productBrief like other product
// shots.

export function needsUsageContext(shotId: string): boolean {
  return USAGE_SHOTS.has(shotId);
}

/**
 * Alivio's "Soft Hours at Home" brand style + audience — applied to the person /
 * lifestyle / UGC / video shots so they read on-brand: warm, calm, human, and
 * never clinical. Audience is the chronic-illness "spoonie" community AND their
 * family members. (Product / angle / detail shots keep their clean studio look.)
 */
const BRAND_STYLE =
  `[ALIVIO BRAND STYLE — "Soft Hours at Home". Audience: the chronic-illness "spoonie" community — people who ration limited daily energy because of chronic illness, disability, or a mental-health condition — AND their family members and carers. ` +
  `Aesthetic: warm, calm, nurturing, genuinely human — NEVER clinical, medical, performative, or in distress. ` +
  `Setting: a real lived-in home (couch, bed, armchair, or floor; linen, wood, plants, mugs), slightly imperfect, not magazine-styled. ` +
  `Light: soft natural afternoon window light or warm lamp glow. ` +
  `Palette: cream, warm sand, sage green, warm white, muted natural tones — no bright whites, no neons, no clinical medical blue/white. ` +
  `People: diverse body types, ages, and skin tones; peaceful, at-ease, genuine expression with NO forced smiles. The person may be a spoonie resting, or a caring family member helping — real, unposed, present.]\n\n`;

export function brandStyleContext(shotId: string): string {
  return USAGE_SHOTS.has(shotId) ? BRAND_STYLE : "";
}

type ProductArg = {
  title?: string | null;
  sku?: string | null;
  attributes?: Record<string, unknown> | null;
};

function keyFor(product: ProductArg): { key: string; copy: Record<string, any> } {
  const s = getSupplierData(product);
  const copy = (s?.copy ?? {}) as Record<string, any>;
  const key = s?.sku || (product.sku as string | null) || copy.title || product.title || "default";
  return { key, copy };
}

const SYSTEM = `You are given a product's real details (title, features, benefits, description).
In 1-2 short, concrete sentences describe EXACTLY how a person physically uses this product — where it goes on/around the body or in the environment, the posture, and the action. Be specific and literal (e.g. "Placed under the back of the neck while lying down, the head rests into the curved cradle for a few minutes"). No marketing language, no adjectives-for-their-own-sake. If usage is genuinely unclear, describe the single most likely correct use. Output only the sentence(s).`;

/** The literal "how it's physically used" sentence — cached per SKU. */
async function usageSentence(product: ProductArg): Promise<string> {
  const { key, copy } = keyFor(product);
  const hit = usageSentenceCache.get(key);
  if (hit !== undefined) return hit;

  // Prefer the brand/PDP copy's REAL usage steps (spoonie generator) over
  // guessing from raw manufacturer features — this is the correct-usage source.
  let usage = "";
  let good = false; // true only when usage came from a real source, not the fallback
  try {
    const bc = await brandCopy(product);
    const steps = bc["how_to_use"]?.steps ?? [];
    const whatItIs = bc["what_it_is"] ?? "";
    // Mechanism line so connection-dependent products (wires, pads, straps)
    // render their parts correctly attached.
    const mechanism = (bc["how_it_works"] ?? []).join(" ");
    if (steps.length) {
      usage = `${whatItIs ? whatItIs + " " : ""}${steps.join(" ")}${mechanism ? " " + mechanism : ""}`.trim();
      good = usage.length > 0;
    }
  } catch {
    /* fall through to the manufacturer-features derivation */
  }

  if (!usage) {
    const block = [
      copy.title || product.title ? `Product: ${copy.title || product.title}` : "",
      copy.features?.length ? `Features: ${copy.features.join("; ")}` : "",
      copy.benefits?.length ? `Benefits: ${copy.benefits.join("; ")}` : "",
      copy.description ? `Description: ${copy.description.slice(0, 700)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      usage = (
        await claudeText({ system: SYSTEM, prompt: `${block}\n\nHow is this product physically used?`, maxTokens: 140, temperature: 0.2 })
      ).trim();
      good = usage.length > 0;
    } catch {
      usage = (copy.description ?? "").slice(0, 200); // fallback — do NOT cache
    }
  }
  // Only memoize a real usage sentence, so a transient copy failure retries next
  // shot instead of pinning the whole set to the raw-description fallback.
  if (good) usageSentenceCache.set(key, usage);
  return usage;
}

/**
 * Which body part a WORN product goes on, inferred from the product name. The
 * image model can't tell from a V-shaped belt alone whether it's a lumbar belt
 * or a neck wrap, so it sometimes puts a lower-back belt on the neck. Naming the
 * exact region (and forbidding the wrong ones) in the directive fixes that.
 */
function wornPlacement(title: string): { area: string; forbid: string } | null {
  const t = (title || "").toLowerCase();
  // Order matters: check neck/cervical before the generic back/waist patterns.
  if (/\b(neck|cervical)\b/.test(t)) return { area: "the neck", forbid: "the lower back, waist, shoulders, or chest" };
  if (/\b(shoulder|posture corrector|clavicle)\b/.test(t)) return { area: "the shoulders and upper back (straps over both shoulders)", forbid: "the neck, lower back, or waist" };
  if (/\b(lumbar|lower back|back (support|brace)|waist|belt|abdominal|tummy|postpartum)\b/.test(t))
    return { area: "the lower back and waist — wrapped horizontally around the waist so the padded panel sits over the lower back", forbid: "the neck, shoulders, chest, or head" };
  if (/\b(knee|patella)\b/.test(t)) return { area: "the knee", forbid: "any other joint or body part" };
  if (/\belbow\b/.test(t)) return { area: "the elbow", forbid: "any other joint or body part" };
  if (/\b(wrist|carpal)\b/.test(t)) return { area: "the wrist", forbid: "any other joint or body part" };
  if (/\b(ankle|foot|plantar)\b/.test(t)) return { area: "the ankle/foot", forbid: "any other joint or body part" };
  if (/\b(thigh|calf|leg)\b/.test(t)) return { area: "the thigh or calf", forbid: "any other body part" };
  return null;
}

/**
 * Brand render lock, prepended to every shot — the three things the client
 * flagged at 75%: (1) strict brand palette (no off-brand purple/neon), (2) brand
 * typography on text shots (Playfair Display headlines + DM Sans body), and
 * (3) generous even margins on product-only shots (they were filling the frame).
 */
export function brandRenderContext(shot: {
  id?: string;
  group: string;
  needsText?: boolean;
  needsCharacter?: boolean;
}): string {
  // Exact palette + typefaces sampled from the client's product image system.
  const palette = `[BRAND PALETTE LOCK — ${BRAND_COLOUR_DIRECTIVE} The product's own real colours are unchanged.]\n\n`;
  const typography = shot.needsText ? `[BRAND TYPOGRAPHY LOCK — ${BRAND_FONT_DIRECTIVE}]\n\n` : "";

  // Framing differs by shot type, per the client:
  //  • cream product ANGLES  → generous even margins (the "space around the sides")
  //  • close-up DETAILS      → very tight macro, filling the frame (no scatter)
  //  • coloured-background   → full bleed, no inset margin band
  const isMacro = /^detail_[123]$/.test(shot.id ?? "");
  const isCreamProduct =
    (shot.group === "angles" || shot.id === "human_flatlay") &&
    !shot.needsCharacter &&
    !shot.needsText;
  const colouredBackdrop = !!shot.needsText || !!shot.needsCharacter;

  // VIEW LOCK for the two angles no photograph shows.
  //
  // This belongs here, with the other locks, for the same reason the surface
  // lock does: a shot RECIPE is handed to Claude to be woven into prose, and
  // paraphrasing dissolves specifics. A rewritten angle_left recipe asking for
  // a low three-quarter view was verifiably absent from the 9,600 character
  // prompt that reached the image model — the words "three-quarter" and
  // "edge-on" appeared zero times — and the shot scored 2/10 again, unchanged.
  //
  // A true 90° profile is right for a thick product and meaningless for a flat
  // one: end-on, a mat is nearly a line, so the model improvised and returned a
  // warped mat with the spike field covering only its middle.
  const viewLock =
    shot.id === "angle_left"
      ? `[VIEW LOCK — show the product's LEFT side and its depth. If the product is THICK or upright, ` +
        `rotate it 90° for a true side profile. If it is FLAT, THIN or SOFT (a mat, pad, wrap, cushion), ` +
        `do NOT show it edge-on as a line: place it at a LOW THREE-QUARTER angle, camera slightly above ` +
        `and to the left, so the whole patterned top surface stays visible AND the edge, thickness, ` +
        `binding and seams read along the near side. Keep it lying flat and straight with square corners ` +
        `and straight edges, never curled, warped, wavy or draped unless the reference shows it that way.]\n\n`
      : shot.id === "angle_back"
        ? `[VIEW LOCK — the same object turned 180° about its vertical axis, same lighting, distance and ` +
          `framing. Reproduce the reverse exactly as the product facts describe it; if they do not ` +
          `describe it, render it as the plain continuation of the materials visible in the reference, ` +
          `with no invented labels, ports, clips, seams or printing.]\n\n`
        : "";

  const framing = isMacro
    ? `[COMPOSITION LOCK — ${MACRO_TIGHT}]\n\n`
    : isCreamProduct
      ? `[COMPOSITION LOCK — ${MARGIN_CREAM} Keep this consistent framing across the whole set.]\n\n`
      : colouredBackdrop
        ? `[COMPOSITION LOCK — ${MARGIN_FULL_BLEED}]\n\n`
        : "";

  // Reviews sits on FLAT cream. feat_statement is deliberately the ONE approved
  // gradient shot, so it must NOT also get the flat-cream lock — the two locks
  // fought each other and the model reconciled them as a muddy cream cloth/tray
  // behind the product (the "weird cream cloth" the client flagged).
  const CREAM_PANEL_SHOTS = new Set(["human_reviews"]);
  const creamPanel = CREAM_PANEL_SHOTS.has(shot.id ?? "")
    ? `[BACKGROUND LOCK — ${CREAM_PANEL_DIRECTIVE}]\n\n`
    : "";

  // Applies to every shot: the product's printed labels are part of the product,
  // and getting them wrong is the single most common QA failure.
  const printedText = `[${PRODUCT_TEXT_DIRECTIVE}]\n\n`;

  // SURFACE LOCK. This lives here, with the other locks, for a specific reason:
  // everything routed through assembleShotPrompt is handed to Claude to be
  // "woven into one natural prompt", and paraphrasing dissolves absolutes. The
  // same instruction written there was verifiably absent from the prompt that
  // reached the image model — "contrast" and "flat discs" appeared zero times in
  // an 8,100 character prompt. The locks in this function are prepended AFTER
  // that step and survive verbatim, which is why the palette and text locks work
  // and the earlier surface wording did not.
  //
  // Two failures, in order. First the spike field went missing entirely, so
  // coverage was asserted. Then it came back rendered black on black, where the
  // real discs are mid-grey against black fabric: present, and invisible. So
  // contrast and shape are asserted too.
  // Applies to EVERY image shot, text/marketing shots included (changed 7 Oct 2026). It was
  // withheld from text shots ("the product is small on a panel"), and those shots then drew
  // a generic fine-mesh bolster instead of the real bean-shaped, large-hole pillow: shape and
  // pattern SCALE are the product's identity at any size. Its silhouette clause was also
  // biased: it forbade "bone or peanut" shapes, written for an older rectangular product,
  // which pushes AGAINST this product's real shape. It is now neutral: copy whatever the
  // reference shows, in either direction.
  const small = shot.needsText
    ? `Even when the product is shown fairly small on a graphic panel, its outline and the size of its pattern must still match the reference. `
    : "";
  const surface =
    `[SURFACE LOCK — non-negotiable: reproduce the product's repeating surface pattern (spikes, ` +
    `studs, discs, perforations, quilting, ribbing, mesh) EXACTLY as the reference shows it, including the ` +
    `SIZE of each hole, disc or stud relative to the product: large visible perforations stay large and ` +
    `distinct, and a fine weave stays fine. It must ` +
    `cover the whole surface it covers in the reference, right to the edges, in sharp focus, with no ` +
    `plain, smoothed or faded areas. KEEP ITS OWN COLOUR AND CONTRAST: where the pattern is a ` +
    `different tone from the material beneath it (grey discs on black fabric, white stitching on ` +
    `navy, dark holes in grey mesh), reproduce that difference at the same contrast as the reference. Never render the ` +
    `pattern in the base material's own colour, and never darken or flatten it — a pattern that ` +
    `blends into its background has lost the thing that makes it visible. KEEP ITS RELIEF: match the ` +
    `reference's three-dimensional depth exactly — do not flatten a raised pattern into printed ` +
    `circles or shapes, and do not exaggerate a shallow one into domes or studs. Copy what the ` +
    `photograph shows. ${small}` +
    `KEEP EACH PART'S SILHOUETTE: reproduce the outline of every component exactly as the ` +
    `reference shows it, whatever it is. A bean-, bone- or hourglass-shaped product stays bean-, bone- or ` +
    `hourglass-shaped; a rectangular product stays rectangular; a flat piece stays flat. Do not round off ` +
    `square corners, do not straighten a curve, do not add a waist, do not curl, warp, ripple or drape a ` +
    `piece, and do not restyle the product into a more generic, "designed" or ergonomic form. ` +
    `Show exactly one of each part, with no ` +
    `duplicate, ghosted or mirrored copy` +
    // Grid/collage ban only for photographs: the 2x2 and 3-panel lifestyle graphics ARE grids by design.
    (shot.needsText
      ? `.]\n\n`
      : `, and never arrange several views into a grid, collage or multi-panel layout — one single photograph only.]\n\n`);

  return palette + typography + printedText + surface + viewLock + creamPanel + framing;
}

export async function productUsageContext(product: ProductArg): Promise<string> {
  const { key: baseKey, copy } = keyFor(product);
  const manual = readManualVars(product.attributes);
  // Client-set placement rules override the AI guess AND the generic lock — this
  // is the golds' "most critical variable" that fixes on-skin/under-clothing use.
  const key = manual.lifestyle_usage_rules ? `${baseKey}|m:${manual.lifestyle_usage_rules}` : baseKey;
  const hit = ctxCache.get(key);
  if (hit) return hit;

  const usage = manual.lifestyle_usage_rules
    ? `(CLIENT-SPECIFIED, AUTHORITATIVE — follow exactly; this overrides any generic "do not attach to the body" rule below) ${manual.lifestyle_usage_rules}`
    : await usageSentence(product);
  const features = (copy.features ?? []).slice(0, 4).join("; ");
  const title = (copy.title || product.title || "").trim();
  const placement = wornPlacement(title);
  const wornLine = placement
    ? `- If it is WORN (belt, brace, wrap, strap): this product ("${title}") is worn snugly on ${placement.area}. Show it worn THERE and nowhere else — it must NEVER be worn on ${placement.forbid}.\n`
    : `- If it is WORN (belt, brace, wrap, strap): it is worn snug on the correct body part for its type (e.g. a lumbar/back belt around the lower back and waist, a neck/cervical wrap around the neck, a knee brace on the knee).\n`;
  const ctx =
    `[PRODUCT USAGE — CRITICAL: the person is ACTIVELY USING the product RIGHT NOW, in the EXACT posture and physical arrangement in "How it is used" below — follow it literally. The product is the hero of the shot, clearly in genuine use.\n` +
    `- If it is used by LYING ON it (e.g. an acupressure mat, cushion, or any flat mat/surface product): the SCENE is the person lying flat on their BACK directly ON TOP of the product, which is spread FLAT on a bed or the floor beneath them; their back and shoulders press down into its surface and the product is visible extending out AROUND their body. Shoot from a slightly elevated side or three-quarter angle so you can see the person resting on top of it. The product is NEVER draped, laid, held or placed OVER / ON TOP OF the person like a blanket, towel or cloth, is NEVER hugged to the chest, and is NEVER merely behind or beside them — it is always UNDERNEATH the person, bearing their weight. If the template scene below says "sofa" or "couch", OVERRIDE it: a lie-on mat is used lying down on a bed or the floor.\n` +
    wornLine +
    `- If it is HELD or APPLIED (massager, device, pillow): it is actively held against or applied to the correct body part (e.g. a neck pillow cradled under the neck while reclining).\n` +
    `Never show the product set aside unused, held idly, worn on the wrong body part, or in a different use than described.]\n` +
    `How it is used: ${usage || "See the reference image."}\n` +
    (features ? `Key real features: ${features}\n` : "") +
    `\n`;
  ctxCache.set(key, ctx);
  return ctx;
}

/**
 * The fast path's usage block: what the product is and how it is physically used,
 * in two or three sentences.
 *
 * The client's UGC prompts say "follow the PRODUCT USAGE block above", and on the
 * fast path no such block was sent, so the person shots knew nothing about the
 * product except one photo (Michelle: "it seems to not understand the product so
 * the UGC use cases are not relevant"). Same sources as productUsageContext (the
 * person's own rule first, then the brand copy's real how-to steps, then the
 * listing), without its long list of every product type's posture.
 */
export async function productUsageLine(product: ProductArg, opts?: { activeUse?: boolean }): Promise<string> {
  const manual = readManualVars(product.attributes);
  const { copy } = keyFor(product);
  const title = (copy.title || product.title || "").trim();
  const usage = manual.lifestyle_usage_rules || (await usageSentence(product));
  if (!usage) return "";
  const placement = wornPlacement(title);
  return (
    `[PRODUCT USAGE: ${usage.trim().replace(/\s+/g, " ").slice(0, 600)}` +
    (placement ? ` If it is worn, it is worn on ${placement.area}, never on ${placement.forbid}.` : "") +
    // Founder and hands shots SHOW the product to the camera, so "never held idle" would fight them.
    (opts?.activeUse ? ` Show it in exactly this use: actively in use, never set aside or held idle.` : "") +
    `]\n\n`
  );
}

/**
 * Compact product-info layer for the non-person shots (angles, details,
 * features): what the product is, how it's used, and its top benefits — so even
 * a studio product shot carries the context that keeps scale and rendering
 * correct. Sizing is added separately by sizeScaleContext.
 */
export async function productBrief(product: ProductArg): Promise<string> {
  const { key, copy } = keyFor(product);
  const hit = briefCache.get(key);
  if (hit !== undefined) return hit;

  const bc = await brandCopy(product);
  const title = bc["what_it_is"] || copy.title || product.title || "";
  const usage = await usageSentence(product);
  const bcBenefits = topBenefits(bc);
  const benefits = (
    (bcBenefits.length
      ? bcBenefits
      : copy.benefits?.length
        ? copy.benefits
        : copy.features) ?? []
  )
    .slice(0, 2)
    .join("; ");

  const parts: string[] = [];
  if (title) parts.push(`This is: ${title}.`);
  if (usage) parts.push(`How it is used: ${usage}`);
  if (benefits) parts.push(`Key benefits: ${benefits}.`);

  const brief = parts.length
    ? `[PRODUCT INFO — use this to render the correct product, at the right real-world scale and in the right context: ${parts.join(" ")}]\n\n`
    : "";
  briefCache.set(key, brief);
  return brief;
}
