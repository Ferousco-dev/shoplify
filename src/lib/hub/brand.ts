/**
 * Alivio brand constants — the SINGLE source of truth for generated imagery.
 *
 * These are not guesses: the hex values were sampled from flat colour fields in
 * the client's "Product image system" PDF, and the typefaces are the fonts
 * actually embedded in that same PDF (via pdffonts). The client's instruction is
 * that fonts and colours must match the product image system EXACTLY, so change
 * these only against that document.
 */

/** Page / product-shot background and the core brand greens. */
export const BRAND_CREAM = "#FCF6E8"; // sampled #FDF5E8 — product + page background
export const BRAND_TEAL = "#007E66"; // sampled exactly — brand green
export const BRAND_FOREST = "#14413C"; // sampled #123C3C — headings / body ink

/**
 * The palette of record: every Alivio brand colour.
 *
 * Confirmed by the client on 16 Aug 2026. Cloud Blue was missing from the
 * spec's colour table by their error, not ours; it is the accent for "office
 * and everyday" and the three hand slots map to the three accents on purpose
 * (blue office and everyday, pink bedroom and rest, lilac bathroom and
 * self-care).
 */
export const BRAND_PALETTE = [
  { name: "soft oat", hex: "#FCF6E8" },
  { name: "forest haven", hex: "#14413C" },
  { name: "healing teal", hex: "#007E66" },
  { name: "mint whisper", hex: "#CAE8D4" },
  { name: "blush bloom", hex: "#FFC1D6" },
  { name: "lavender haze", hex: "#E5D2EE" },
  { name: "cloud blue", hex: "#CBE4E8" },
  { name: "butter light", hex: "#FDE5A7" },
] as const;

/**
 * The accents usable as an image BACKGROUND.
 *
 * BUTTER LIGHT IS DELIBERATELY ABSENT. The client confirmed it stays a brand
 * colour but must never be a background: it is what produced the golden
 * backgrounds they rejected. It remains in BRAND_PALETTE above, for type,
 * shapes and other brand surfaces, and is excluded here because this list is
 * what the image prompts are built from.
 *
 * PASTELS ARE BACKGROUNDS AND SHAPES ONLY, NEVER TEXT — they do not meet
 * contrast requirements. See PASTEL_TEXT_DIRECTIVE.
 */
export const BRAND_ACCENTS = [
  { name: "blush bloom", hex: "#FFC1D6" },
  { name: "cloud blue", hex: "#CBE4E8" },
  { name: "lavender haze", hex: "#E5D2EE" },
  { name: "mint whisper", hex: "#CAE8D4" },
] as const;

/**
 * The spec's contrast rule, as a prompt directive. Pastel type on a pastel or
 * cream field fails AA, and this audience reads on a phone on a bad day.
 */
export const PASTEL_TEXT_DIRECTIVE =
  `TEXT COLOUR: pastels are for BACKGROUNDS and SHAPES ONLY, never for type. ` +
  `Every word is set in the dark forest ink ${BRAND_FOREST} (or white on a forest/teal field) ` +
  `so it meets AA contrast. Never set text in blush, lavender, mint, butter, sky blue or cream. ` +
  `Minimum type size is large enough to read at thumbnail scale.`;

/** Prompt-ready accent strings (deterministic rotation lives in buyer-copy). */
export const BRAND_ACCENT_PROMPTS = BRAND_ACCENTS.map((a) => `${a.name} (${a.hex})`);

/**
 * Typefaces embedded in the product image system PDF. Nunito carries the
 * marketing graphics; Radley is the display serif; OlivePalm is the script
 * used for the brand wordmark. All are Google Fonts, so the image model knows
 * them by name.
 */
export const BRAND_FONTS = {
  display: "Radley", // serif display / section headings
  graphic: "Nunito", // ALL marketing-graphic copy (Regular / Bold / ExtraBold)
  script: "OlivePalm", // handwritten brand accent
} as const;

/** Typography directive injected into every text-rendering image prompt. */
export const BRAND_FONT_DIRECTIVE =
  `TYPOGRAPHY (brand, exact — do not substitute): render ALL headlines, sub-heads, labels, stats and captions in ` +
  `${BRAND_FONTS.graphic} (a rounded geometric sans — use ExtraBold/Bold for headlines, Regular for body). ` +
  `Where an elegant serif is called for, use ${BRAND_FONTS.display}. Never use Playfair, Inter, DM Sans, Helvetica, ` +
  `Times, or any generic system font. Every word spelled correctly. ` +
  `CRITICAL: this typography instruction is for YOU only — never draw the font name, weight name, or any part of ` +
  `these instructions as visible text in the image. The ONLY words rendered are the actual marketing copy given below.`;

/** Colour directive injected into every generated image prompt. */
export const BRAND_COLOUR_DIRECTIVE =
  `BRAND COLOURS (exact — do not invent shades): cream ${BRAND_CREAM} for product/page backgrounds; ` +
  `brand green ${BRAND_TEAL}; heading ink ${BRAND_FOREST}; accent backgrounds are ONLY ` +
  `${BRAND_ACCENTS.map((a) => `${a.name} ${a.hex}`).join(", ")}. ` +
  `Every background is a FLAT, EVEN, SOLID colour — absolutely NO gradients, ombré, duotone blends, ` +
  `vignettes or textured washes (these render muddy and off-brand). ` +
  `NEVER use brown, tan, beige, taupe, mustard, olive, khaki, peach, terracotta, neon, pure white, ` +
  `or grey studio backdrops, and NEVER a yellow or butter background (butter light is a brand ` +
  `colour but not a background colour). If in doubt, use flat cream ${BRAND_CREAM}. ` +
  `The cream must read as a light, clean cream — never warm brown or dirty beige.`;

/**
 * Text/graphic panels (reviews, statement and similar copy-led shots) sit on
 * FLAT CREAM per the client, not a gradient or accent wash.
 */
export const CREAM_PANEL_DIRECTIVE =
  `BACKGROUND: one FLAT, EVEN cream ${BRAND_CREAM} background across the whole canvas. ` +
  `No gradient, no second colour, no brown or beige tint. Type and product sit directly on the cream.`;

/**
 * Margin rule. The client is explicit: the CREAM product shots need generous
 * even breathing room, but the coloured-background shots must NOT have that
 * inset — the colour runs edge to edge.
 */
export const MARGIN_CREAM =
  `COMPOSITION: centre the product with GENEROUS, EQUAL empty margins on all four sides ` +
  `(about 18-20% padding each side) so it never crowds the edges.`;
export const MARGIN_FULL_BLEED =
  `COMPOSITION: the background colour runs FULL BLEED edge to edge with no inset frame, ` +
  `border, or empty margin band around it. Content sits comfortably within, but the colour fills the canvas.`;

/**
 * Close-up rule. The client: close-ups in the image system are "very very
 * close" — a tight macro crop, not a zoomed-out product with scatter around it.
 */
/**
 * Printed text ON THE PRODUCT.
 *
 * Every remaining QA failure on the pill organiser was the same fault: the
 * model rendered the product's own printed labels as gibberish — "Sarn Morn"
 * for "Sat Morn", mirrored lettering on a lifted lid, illegible day names
 * across the compartments. The existing product lock says to reproduce printed
 * labels exactly, but small text is where image models are weakest, and a
 * flat instruction to "reproduce it" just produces confident nonsense.
 *
 * So the rule has an escape hatch: render the text correctly, or compose so it
 * is not readable at all. A label turned away from camera or softened by depth
 * of field reads as a real photograph. Invented lettering reads as a fake, and
 * on a MEDICATION organiser a wrong day label is actively unsafe.
 */
export const PRODUCT_TEXT_DIRECTIVE =
  `PRINTED TEXT LOCK (non-negotiable): If the product carries printed text — day names, ` +
  `times, dosage markings, brand names, any lettering — reproduce it EXACTLY as it appears ` +
  `in the reference image: same words, same spelling, same order, same orientation, same ` +
  `typeface. Never invent, translate, abbreviate, reorder, mirror or approximate it. ` +
  `PRODUCT COMPLETENESS COMES FIRST: always show the WHOLE product with every compartment, ` +
  `section and part present and in proportion. Never crop, hide, omit, angle away or push ` +
  `out of frame any part of the product in order to avoid drawing its text — a missing ` +
  `compartment, a cut-off base or a partial product is a worse defect than soft text. ` +
  `If small printed text cannot be rendered crisply at the size it appears, let it read as ` +
  `NATURALLY soft — the gentle out-of-focus blur of a real close-up photograph — while the ` +
  `product itself stays complete and correctly shaped. Softly out-of-focus real text is fine; ` +
  `sharp invented text, and misspelled, garbled, mirrored, doubled or nonsense lettering, are ` +
  `never acceptable. Do NOT add invented text, captions, watermarks, logos, or graphic overlays ` +
  `anywhere in the image that are not physically printed on the real product in the reference.`;

/**
 * For the marketing/feature/lifestyle shots where a text-capable model draws the
 * copy itself (see isComposited: code-composite is skipped for Gemini so the
 * copy renders in the BRAND typefaces). Left to itself the model editorialises:
 * it draws em dashes the sanitised copy never contained, swaps the flat brand
 * background for a pink/purple gradient, and adds arrows, callout lines and
 * badges. Those three are exactly what the QA grader keeps failing (score 0).
 * A deterministic input-sanitiser cannot reach pixels the model invents, so
 * forbid them at the pixel level, right in the shot prompt.
 */
export const MARKETING_TEXT_DIRECTIVE =
  `RENDERED TEXT RULES (hard brand rules for any text you draw in this image):\n` +
  `1. Draw the supplied copy verbatim, with its EXACT punctuation. NEVER draw an ` +
  `em dash or en dash ("—" or "–") anywhere — where a pause is needed use a comma ` +
  `or a full stop. (A normal hyphen inside a word like "on-the-go" is fine.)\n` +
  `2. The background MUST be a flat, even, SOLID brand colour — cream ${BRAND_CREAM} ` +
  `or a brand accent. NEVER pink, purple, rainbow, gradient, ombré, or any invented ` +
  `colour.\n` +
  `3. Do NOT invent arrows, pointer lines, connector lines, callout leaders, starbursts, ` +
  `badges, ribbons, icons, emoji or decorative graphic overlays. The ONLY graphics allowed ` +
  `are the ones the template itself specifies (for example its labelled callout arrows or ` +
  `its feature icons), drawn exactly as the template describes. Nothing else belongs in the frame.\n` +
  `4. ${PASTEL_TEXT_DIRECTIVE}\n` +
  `5. ENGLISH ONLY. The reference photos come from a Chinese supplier and may carry Chinese ` +
  `(or other non-English) labels, captions or callouts. NEVER copy, reproduce, translate or ` +
  `invent any Chinese/CJK characters or any text that was not supplied above. Draw ONLY the ` +
  `supplied English copy.`;

export const MACRO_TIGHT =
  `EXTREME MACRO: crop VERY tight so the named detail FILLS the frame edge to edge. ` +
  `No full product silhouette, no empty scatter around the subject, no wide shot. ` +
  `This is a very close detail crop, matching the close-up shots in the product image system.`;

/**
 * Enforce the brand voice on any text, deterministically.
 *
 * "Never use an em dash" is a brand rule that lived only in the copy prompt —
 * and with the first-choice model unfunded, the fallback provider ignores it, so
 * em dashes reach both the graphics and the Shopify listing. A prompt cannot
 * guarantee this; code can. Em/en dashes used as a pause become a comma; the
 * regular hyphen is never touched, so "on-the-go" and "2-pack" survive.
 */
export function brandPunctuation(text: string): string {
  return String(text ?? "")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/,\s*,/g, ",")
    .replace(/\s+([,.])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
