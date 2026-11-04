/**
 * Manual per-product variables (the golds' "Manual per product" fields).
 *
 * `lifestyle_usage_rules` — THE most critical variable for lifestyle/UGC
 *   accuracy: exactly how the product is worn/applied on the body, e.g.
 *   "Electrode pads placed directly on the bare skin of the lower back; lead
 *   wires clip to the pads and run to the TENS unit clipped at the waistband."
 *   When set it overrides the AI-guessed usage sentence and the generic
 *   "don't attach to the body" lock, fixing product placement.
 * `micro_focus_1/2/3` — the exact detail each close-up (detail_1/2/3) frames,
 *   overriding the model's auto-picked detail.
 *
 * Stored on products.attributes.manual_vars so no schema migration is needed.
 */

export type ManualVars = {
  lifestyle_usage_rules?: string;
  micro_focus_1?: string;
  micro_focus_2?: string;
  micro_focus_3?: string;
  /** Brand accent for this product's lifestyle/UGC backgrounds, e.g.
   *  "soft sage green (#CAE8D4)". Overrides the default palette rotation so the
   *  background strictly uses the client's brand colour (fixes the wrong purple). */
  accent_colour?: string;
  /** Real product dimensions — required when the supplier listing has no measurements.
   *  The pipeline refuses to generate images without size data; entering these here
   *  unblocks generation immediately without a re-scrape. */
  length?: string;
  width?: string;
  height?: string;
  /** The owner's own plain-English description of the product. Counts as listing facts for copy generation. */
  product_notes?: string;
};

export const MANUAL_VAR_KEYS: (keyof ManualVars)[] = [
  "lifestyle_usage_rules",
  "micro_focus_1",
  "micro_focus_2",
  "micro_focus_3",
  "accent_colour",
  "length",
  "width",
  "height",
  "product_notes",
];

export function readManualVars(attributes?: Record<string, unknown> | null): ManualVars {
  const mv = (attributes as { manual_vars?: unknown } | null | undefined)?.manual_vars;
  if (!mv || typeof mv !== "object") return {};
  const o = mv as Record<string, unknown>;
  const out: ManualVars = {};
  for (const k of MANUAL_VAR_KEYS) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

/** Stable signature for cache keys — so edited manual vars bust per-SKU caches. */
export function manualVarsSignature(mv: ManualVars): string {
  return MANUAL_VAR_KEYS.map((k) => mv[k] ?? "").join("|");
}
