import { claudeText } from "@/lib/claude";
import { slotFor } from "@/lib/hub/slots";

/**
 * Alt text, per the spec's pattern table.
 *
 * Every image, no exceptions. The rules that actually matter:
 *
 *  - 125 characters maximum. Screen readers cut off past that.
 *  - Never begin with "image of" or "photo of". The screen reader already said
 *    it is an image.
 *  - Describe what MATTERS, not everything. "Close-up of the raised buttons"
 *    beats "A black device with a screen and several buttons on a beige
 *    surface".
 *  - FOR A TEXT IMAGE, THE ALT TEXT IS THE WORDS IN IT, verbatim — not a
 *    description of the design. Those words are invisible to a screen reader
 *    and to Google otherwise, which is the whole reason the rule exists. This
 *    was the one thing the old generator got wrong: it described the layout.
 */

/** Slots whose alt text is the rendered copy, repeated verbatim. */
const TEXT_SLOTS = new Set([
  "headline",
  "benefits",
  "stats",
  "quadrants",
  "three-focus",
  "loved-by-spoonies",
  "ugc-title",
]);

/** The spec's per-slot pattern, as an instruction for the writer. */
function patternFor(slot: string, product: string): string | null {
  if (slot === "front") return `${product}, front view`;
  if (slot === "angle-left") return `${product}, angled view from the left`;
  if (slot === "angle-right") return `${product}, angled view from the right`;
  if (slot === "back") return `${product}, back view`;
  // The spec's example line said "on a green background" - true of the sample
  // TENS photo, false for every image this pipeline makes (brand blush/cream).
  // Alt text is a factual description; never bake one product's styling in.
  if (slot === "flatlay") return `${product} and everything included, laid out from above`;
  if (slot.startsWith("detail-")) return null; // needs the actual feature named
  // "held in one hand" was the spec example's phrasing for a palm-sized TENS
  // unit; a 63cm acupressure mat is not held in one hand. Keep the claim size-
  // agnostic and true for anything in the catalogue.
  if (slot.startsWith("hands-")) return `${product} held up to show its real size`;
  if (slot === "founder" || slot === "founder-blue") return null; // needs the founder's name
  if (slot === "hero-float") return `${product}, shown on its own`;
  if (slot.startsWith("ugc-") && slot !== "ugc-title") return null; // needs the setting
  return null;
}

function tidy(text: string): string {
  return text
    .trim()
    .replace(/^["']|["']$/g, "")
    // The screen reader already announces it as an image.
    .replace(/^\s*(an?\s+)?(image|photo|picture|photograph)\s+(of|showing)\s+/i, "")
    .replace(/\s+/g, " ")
    .slice(0, 125)
    .trim();
}

export async function generateAltText(opts: {
  title: string | null;
  category: string | null;
  colourVariant?: string | null;
  module: string;
  /**
   * The copy actually rendered into a text image. For a text slot this IS the
   * alt text — the words are otherwise invisible to a screen reader and to
   * Google.
   */
  renderedText?: string[] | null;
}): Promise<string> {
  const product = opts.title || "product";
  const slot = slotFor(opts.module, opts.colourVariant)?.slot;

  // 1. A text image: repeat its words. No model call, nothing to invent.
  if (slot && TEXT_SLOTS.has(slot)) {
    const words = (opts.renderedText ?? []).map((s) => String(s ?? "").trim()).filter(Boolean);
    if (words.length) {
      // Join into sentences so a screen reader reads it as prose rather than
      // as a run-on of fragments.
      const joined = words.map((w) => (/[.!?]$/.test(w) ? w : `${w}.`)).join(" ");
      return tidy(joined);
    }
    // No rendered copy recorded — fall through to the writer rather than
    // shipping an empty alt on a text image.
  }

  // 2. A slot with a fixed pattern: no model call needed.
  //
  // The founder slots deliberately have NO pattern. The spec's line is
  // "{founder} holding the {product}", but nothing in the pipeline knows which
  // of the two founders a given image shows — slots 13 and 14 share one
  // reference photo — and naming the wrong person in alt text is worse than
  // describing them generically, so those slots go to the writer below.
  if (slot) {
    const pattern = patternFor(slot, product);
    if (pattern) return tidy(pattern);
  }

  // 3. Everything else needs the specific feature or setting named, which only
  // the model can supply from the product's own data.
  const ask =
    slot?.startsWith("detail-")
      ? `Close-up of ONE named feature on the ${product}. Follow the pattern exactly: "Close-up of the {feature} on the ${product}". Name a real, specific feature.`
      : slot?.startsWith("ugc-")
        ? `The ${product} in use somewhere specific. Follow the pattern: "${product} in use {where}".`
        : slot === "founder" || slot === "founder-blue"
          ? `A founder holding the ${product}.`
          : `The ${product}${opts.colourVariant ? `, on a ${opts.colourVariant.replace(/_/g, " ")} background` : ""}.`;

  try {
    const text = await claudeText({
      prompt: `Write ONE alt-text line for an e-commerce product image, maximum 125 characters.
${ask}
Rules: never start with "image of" or "photo of". Describe what matters, not everything: "Close-up of the raised buttons" beats "A black device with a screen and several buttons on a beige surface". No quotes, no marketing language, no claims about what the product does. Output only the alt text.`,
      maxTokens: 80,
      temperature: 0.4,
    });
    return tidy(text);
  } catch {
    // Never block a push on alt text, but never ship an empty one either.
    return tidy(
      slot ? `${product}, ${slot.replace(/-/g, " ")}` : product,
    );
  }
}
