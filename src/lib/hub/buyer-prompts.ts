import prompts from "./buyer-prompts.json";

/**
 * The buyer's exact, validated Higgsfield prompts, keyed by shot id (from his
 * LAUNCH sheet — see docs/higgsfield-launch-prompts.csv).
 *
 * These are sent VERBATIM: each carries a PRODUCT LOCK ("use only the reference
 * image, alter nothing") + a STAGING LOCK (identical position/scale across the
 * set), and the attached reference image defines the product — so the same fixed
 * prompt works for any product. We bypass Claude assembly for these shots to
 * reproduce his outputs exactly.
 */
const BUYER_PROMPTS = prompts as Record<string, string>;

export function buyerPrompt(shotId: string): string | null {
  const p = BUYER_PROMPTS[shotId];
  return p && p.trim() ? p : null;
}

export function hasBuyerPrompt(shotId: string): boolean {
  return buyerPrompt(shotId) !== null;
}

/**
 * Whether to render the buyer's text templates on the image model. Images now
 * run on Nano Banana (Gemini 2.5 Flash Image), which renders text — so his
 * Group-4/5 templates (his exact design) are ON by default. Set
 * HUB_TEXT_TEMPLATES=0 to fall back to the code-composited overlay (guaranteed
 * spelling, our approximated layout).
 */
export function textModelReady(): boolean {
  return process.env.HUB_TEXT_TEMPLATES !== "0";
}
