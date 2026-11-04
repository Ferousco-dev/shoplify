import sharp from "sharp";

/**
 * Deterministic before/after change measurement for edits. DES-105 / REQ-105.
 *
 * The vision judge answers "did the edit do what was asked"; this answers the
 * question judges are weakest at, with arithmetic: HOW MUCH of the image
 * changed. A "change only the background" edit that touched 80% of the pixels
 * has made unprompted changes whatever the judge thinks of the result - and a
 * claimed edit that changed 0.1% of pixels did not actually happen.
 *
 * Method per the editing-evaluation literature (CoCoEdit, ReVision): grayscale,
 * Gaussian blur first so JPEG re-encode noise does not count as change,
 * absolute per-pixel difference, threshold, changed fraction. Both images are
 * normalised to one working size so resolution differences do not read as
 * edits.
 */

export type EditDiff = {
  /** Fraction of pixels that changed materially, 0..1. */
  changedFraction: number;
  /** The edit claimed a bounded, local change but repainted the image. */
  exceedsLocal: boolean;
  /** Even a global edit (restyle, background swap) should not exceed this. */
  exceedsGlobal: boolean;
  /** Nothing measurably changed - the "edit" was a no-op. */
  noop: boolean;
};

const SIZE = 512;
// Per-pixel grayscale delta (0..255) below this is compression noise, not edit.
const PIXEL_THRESHOLD = Number(process.env.HUB_EDIT_DIFF_PIXEL_THRESHOLD) || 20;
// A local edit ("change the label", "warm the background") may legitimately
// shift global tone a little; beyond this fraction it repainted the scene.
const LOCAL_MAX = Number(process.env.HUB_EDIT_DIFF_LOCAL_MAX) || 0.45;
// Beyond this even "restyle everything" has replaced the image wholesale.
const GLOBAL_MAX = Number(process.env.HUB_EDIT_DIFF_GLOBAL_MAX) || 0.95;
// Below this nothing happened.
const NOOP_BELOW = Number(process.env.HUB_EDIT_DIFF_NOOP_BELOW) || 0.002;

async function normalised(bytes: Uint8Array): Promise<Buffer> {
  // RGB, NOT grayscale. Warmth is chroma: "make it a bit warmer" shifts colour
  // temperature with almost no luminance change, and a grayscale diff read a
  // judge-confirmed visible warming as 0.0% changed - then vetoed it as a
  // noop. Caught live on the second turn of the edit-loop retest. Blur stays,
  // for the same JPEG-noise reason.
  return sharp(Buffer.from(bytes))
    .resize(SIZE, SIZE, { fit: "fill", kernel: "lanczos3" })
    .removeAlpha()
    .blur(1.2)
    .raw()
    .toBuffer();
}

/**
 * Measure the change between the pre-edit and post-edit image.
 * Returns null when either image cannot be read - "no measurement" is not a
 * verdict, and the caller keeps the judge's opinion alone (texture.ts rule).
 */
export async function measureEditDiff(
  original: Uint8Array,
  edited: Uint8Array,
): Promise<EditDiff | null> {
  try {
    const [a, b] = await Promise.all([normalised(original), normalised(edited)]);
    // 3 channels per pixel; a pixel counts as changed when ANY channel moved
    // materially, so pure-chroma edits register.
    const px = Math.min(a.length, b.length) - (Math.min(a.length, b.length) % 3);
    let changed = 0;
    for (let i = 0; i < px; i += 3) {
      const d = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      );
      if (d > PIXEL_THRESHOLD) changed++;
    }
    const changedFraction = changed / (px / 3);
    return {
      changedFraction,
      exceedsLocal: changedFraction > LOCAL_MAX,
      exceedsGlobal: changedFraction > GLOBAL_MAX,
      noop: changedFraction < NOOP_BELOW,
    };
  } catch {
    return null;
  }
}

/** One log/QA line, mirroring describeTexture(). */
export function describeEditDiff(d: EditDiff, scope: "local" | "global"): string {
  const pct = (d.changedFraction * 100).toFixed(1);
  if (d.noop) return `edit changed ${pct}% of pixels - nothing measurably happened`;
  if (scope === "local" && d.exceedsLocal)
    return `edit claimed a local change but altered ${pct}% of the image`;
  if (d.exceedsGlobal) return `edit replaced ${pct}% of the image wholesale`;
  return `edit altered ${pct}% of the image (within its ${scope} footprint)`;
}
