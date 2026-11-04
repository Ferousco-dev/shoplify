import sharp from "sharp";

/**
 * Deterministic texture-presence check. No model involved.
 *
 * WHY THIS EXISTS RATHER THAN JUST ASKING THE GRADER.
 *
 * Vision models are good at confirming a thing is present and markedly worse at
 * noticing a thing is absent. Published benchmarks put every frontier model
 * below 75% at spotting a removed part, against 93-98% at confirming a present
 * one, and the mitigations that were tried (better prompts, handing the model a
 * crop, even handing it a perfect detector's output) moved it by a few points.
 * Absence is the hard direction, and absence is precisely our failure: a mat
 * whose entire acupressure spike field vanished.
 *
 * A repeating spike lattice is not an aesthetic judgement though. It is a
 * signal-processing fact: dense regular relief produces high-frequency energy,
 * and a plain black rectangle does not. So this measures it.
 *
 * ALWAYS RELATIVE, NEVER ABSOLUTE. A spiked mat, a woven strap and a smooth
 * silicone cup have wildly different baseline texture energy, so an absolute
 * threshold would be meaningless across a catalogue. Every measurement is a
 * ratio against the product's own reference photograph.
 */

/** Laplacian energy: how much high-frequency detail a region carries. */
async function highFrequencyEnergy(
  bytes: Uint8Array,
  opts?: { region?: { left: number; top: number; width: number; height: number } },
): Promise<number> {
  let pipeline = sharp(Buffer.from(bytes));
  if (opts?.region) pipeline = pipeline.extract(opts.region);

  const { data } = await pipeline
    // A fixed working size, so energy is comparable between a 2048px render and
    // a 900px supplier photo rather than reflecting whichever happened to be
    // bigger. `fill` on purpose: aspect is not what is being measured.
    .resize(512, 512, { fit: "fill", kernel: "lanczos3" })
    .greyscale()
    // Discrete Laplacian. Flat areas cancel to ~0; edges and repeating relief
    // survive, which is exactly the difference between a spike field and a
    // plain panel.
    .convolve({ width: 3, height: 3, kernel: [0, -1, 0, -1, 4, -1, 0, -1, 0] })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let sum = 0;
  for (const v of data) sum += v * v;
  return Math.sqrt(sum / data.length);
}

export type TextureVerdict = {
  /** generated energy divided by reference energy. 1.0 means "as textured as the real thing". */
  ratio: number;
  generated: number;
  reference: number;
  /** Below the floor: the surface has been rendered plain where the product is textured. */
  absent: boolean;
  /** Between the floor and the warn line: present but smoothed or partial. */
  degraded: boolean;
};

/**
 * Default thresholds.
 *
 * These are a starting point, NOT a calibrated result. They were chosen so the
 * observed 0/10 (a plain black mat against a spiked reference, which measures
 * near zero) is caught with room to spare, without failing a shot that is
 * legitimately softer than its reference because it is further away or has
 * shallow depth of field.
 *
 * Calibrate them properly against hand-scored images before trusting the warn
 * band; the floor is the load-bearing one and it is deliberately generous.
 */
const ABSENT_BELOW = Number(process.env.HUB_TEXTURE_ABSENT_BELOW) || 0.4;
const DEGRADED_BELOW = Number(process.env.HUB_TEXTURE_DEGRADED_BELOW) || 0.65;

/**
 * Compare a generated image's texture against the product's reference photo.
 *
 * Returns null when it cannot measure (unreadable bytes, no reference). A null
 * is "no opinion", not "fine" — the caller keeps whatever the vision grader
 * said rather than treating silence as a pass.
 */
export async function compareTexture(opts: {
  generated: Uint8Array;
  reference: Uint8Array;
  /** Optional tight crop of the reference where the pattern actually is. */
  referenceRegion?: { left: number; top: number; width: number; height: number };
}): Promise<TextureVerdict | null> {
  try {
    const [generated, reference] = await Promise.all([
      highFrequencyEnergy(opts.generated),
      highFrequencyEnergy(opts.reference, { region: opts.referenceRegion }),
    ]);
    // A reference with no measurable texture tells us nothing about whether the
    // render dropped any. Decline to judge rather than dividing by ~0 and
    // reporting a wild ratio.
    if (!Number.isFinite(reference) || reference < 1) return null;

    const ratio = generated / reference;
    return {
      ratio,
      generated,
      reference,
      absent: ratio < ABSENT_BELOW,
      degraded: ratio >= ABSENT_BELOW && ratio < DEGRADED_BELOW,
    };
  } catch {
    return null;
  }
}

/**
 * Which shots this check may judge.
 *
 * The measure is SCALE-SENSITIVE, and that is not a bug that can be tuned away:
 * a macro close-up renders each spike large, so it carries FEWER cycles per
 * pixel than a whole-mat photograph and scores low while being nothing but
 * texture. Measured on real output, `detail_1` scored 34% against a full-product
 * reference while the vision grader gave it 9/10, sitting between the two
 * genuine failures at 27% and 32%. Judging it would be a false accusation.
 *
 * So the check is confined to shots framed like the reference: the whole product,
 * studio distance. Restricted that way the separation is clean rather than
 * marginal — failures at 27% and 32%, passes at 48%, 50% and 51%.
 *
 * Everything else keeps whatever the vision grader said. This narrows the check
 * to where it is sound instead of stretching it to where it is not.
 */
const COMPARABLE_FRAMING = new Set([
  "angle_front",
  "angle_left",
  "angle_right",
  "angle_back",
  "hero_float",
]);

export function textureCheckApplies(shotId: string | null | undefined): boolean {
  return !!shotId && COMPARABLE_FRAMING.has(shotId);
}

/**
 * Reconcile a vision grader's texture verdict with the measurement.
 *
 * The measurement is authoritative for ABSENCE, in BOTH directions, because
 * absence is the one judgement vision models are documented to be poor at
 * (published accuracy 44-75% on removed parts, against 93-98% on present ones)
 * and it is the exact quantity this function measures.
 *
 * So it can convict and it can acquit:
 *  - measured absent  → hard fail, whatever the grader said
 *  - measured present → a grader's "texture_absent" is downgraded to
 *    "degraded", because the pattern demonstrably IS there. Observed: a back
 *    view carrying 55% of the reference's detail, called absent by the grader,
 *    when the shot it replaced measured 27% and genuinely was.
 *
 * Everything the grader is good at (duplicates, invented props, garbled text,
 * scale, geometry) is left entirely alone.
 */
export function reconcileTexture(
  grade: { pass: boolean; score: number; defect: string; problems: string[] },
  v: TextureVerdict,
): void {
  grade.problems = [...grade.problems, describeTexture(v)].slice(0, 6);

  if (v.absent) {
    grade.pass = false;
    grade.score = Math.min(grade.score, 2);
    grade.defect = "texture_absent";
    return;
  }

  if (grade.defect === "texture_absent") {
    // The measurement can say the pattern IS THERE. It cannot say the pattern
    // is RIGHT: high-frequency energy is identical whether the discs are raised
    // spikes or flat printed circles, so a shape complaint survives it.
    //
    // This block used to acquit outright — set the defect to "ok", raise the
    // score to 8 and pass the shot. It duly passed a render the grader had
    // rejected for "spikes rendered as smooth flat circles, should be three
    // dimensional", at 67% measured energy. A false pass is worse than the
    // false rejection it was written to prevent, because nothing downstream
    // looks again.
    //
    // So it now only relabels: absence is demonstrably not the problem, but
    // whatever the grader saw stays the grader's call.
    grade.defect = v.degraded ? "texture_degraded" : "other";
    return;
  }

  if (v.degraded && grade.defect === "ok") grade.defect = "texture_degraded";
}

/** One-line summary for the job log and the QA blob. */
export function describeTexture(v: TextureVerdict): string {
  const pct = Math.round(v.ratio * 100);
  if (v.absent) return `surface texture appears ABSENT (${pct}% of the reference's detail)`;
  if (v.degraded) return `surface texture is degraded (${pct}% of the reference's detail)`;
  return `surface texture present (${pct}% of the reference's detail)`;
}
