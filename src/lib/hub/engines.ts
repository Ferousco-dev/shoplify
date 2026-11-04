import { applyScaleCheck } from "@/lib/hub/scale-check";
import { higgsfieldVideo, higgsfieldConfigured } from "@/lib/higgsfield";
import { fetchReferenceImage, type GeminiImageResult } from "@/lib/gemini";
import { looksLikeCollage, SINGLE_FRAME_SHOTS, MIN_PRODUCT_FILL, productBox } from "@/lib/hub/collage-check";
import { zoomToFill } from "@/lib/hub/zoom-to-fill";
import { generateBestOfN, correctImage } from "@/lib/hub/best-of";
import {
  gradeImage,
  screenConfigured,
  screenMaxCorrections,
  screenMinScore,
  screenMode,
  type ImageGrade,
} from "@/lib/hub/screen";
import { veoVideo, veoConfigured } from "@/lib/veo";

/**
 * Hub generation engines.
 *
 * IMAGES → Gemini 2.5 Flash Image ("Nano Banana"). This is the model the buyer
 * validated: given ONE clean reference photo it REPRODUCES the exact product
 * (proven — Higgsfield's Soul model only restyles/reinvents, and Nano Banana is
 * not available on our Higgsfield API). Reference images are sent first so
 * Nano Banana treats them as the base to preserve.
 *
 * VIDEO → Higgsfield (dop), which Gemini can't do; image-to-video from a start
 * frame.
 */

export type HubEngine = "nanobanana";

export type HubImageResult = {
  bytes: Uint8Array;
  mimeType: string;
  sourceUrl?: string;
  /** The QA grader's verdict on the final image (when screening is on). */
  grade?: ImageGrade;
};

/** Kept for call-site compatibility — images always run on Nano Banana now. */
export function resolveEngine(_requested?: string | null): HubEngine {
  return "nanobanana";
}

export async function generateHubImage(opts: {
  engine?: HubEngine;
  prompt: string;
  referenceImageUrls?: string[];
  /** Parallel to referenceImageUrls: what each reference is FOR. */
  referenceRoles?: string[];
  soulId?: string | null;
  aspectRatio?: string;
  seed?: number;
  /** Best-of-N candidate count; defaults to HUB_BEST_OF_N. Pass 1 to force single. */
  n?: number;
  /** What matters most for this shot, fed to the best-of-N judge. */
  judgeHint?: string;
  /**
   * Run the blocking screen-and-correct loop inline (grade → regenerate on a low
   * score → regrade, up to HUB_SCREEN_MAX times). Default OFF: the caller saves
   * the best-of-N winner immediately so the image APPEARS fast, then grades it
   * in the background via gradeHubImage(). The old inline loop meant a shot could
   * be 5+ generations deep before it was ever shown — that was the lag the client
   * felt, and the bulk of the per-day Gemini quota burn.
   */
  inlineScreen?: boolean;
  /**
   * References the inline grader compares against — the REAL product photo — when
   * it differs from what the image is generated FROM (a non-hero shot generates
   * from the hero output but must be graded for fidelity to the true product, so
   * hero drift is caught rather than self-approved). Defaults to referenceImageUrls.
   */
  gradeReferenceImageUrls?: string[];
  /** Marketing template graphic — its brand-panel background is intentional (grader exemption). */
  graphicTemplate?: boolean;
  /** Person shots: the founder photo the grader must match the person against. */
  founderReferenceUrl?: string | null;
  /** Real product size for the grader's SCALE check (person shots). */
  scaleHint?: string;
  /** Fast path: bare prompt, one candidate, no inline grading (see fast-path.ts). */
  bare?: boolean;
  /** Shot id, so the fast path can apply shot-specific guards (collage check). */
  shotId?: string;
}): Promise<HubImageResult> {
  const referenceImages = await fetchReferenceImages(opts.referenceImageUrls, opts.referenceRoles);
  // If refs were REQUESTED but every one failed to fetch (an expired signed URL,
  // a transient 5xx on storage), generating anyway would invent a product with no
  // fidelity anchor — and the job would still be saved as "done" and grade as a
  // pass (the grader re-fetches the same dead URLs and has nothing to compare).
  // A transient blip resolves on retry, so throw and let the runner requeue this
  // job rather than shipping a wrong-product image silently.
  const expectedRefs = (opts.referenceImageUrls ?? []).filter(Boolean).length;
  if (expectedRefs > 0 && referenceImages.length === 0) {
    throw new Error(
      `reference fetch failed: all ${expectedRefs} reference image(s) unreachable — refusing to generate without the product anchor (will retry).`,
    );
  }
  // Best-of-N: generate several candidates and vision-pick the cleanest, most
  // reference-faithful, correctly-scaled one (automates the buyer's re-roll).
  let r = await generateBestOfN({
    prompt: opts.prompt,
    referenceImages,
    n: opts.n,
    judgeHint: opts.judgeHint,
    aspectRatio: opts.aspectRatio,
    seed: opts.seed,
    bare: opts.bare,
  });

  let grade: ImageGrade | undefined;
  if (opts.inlineScreen && !opts.bare && screenConfigured()) {
    // Grade against the real product when provided (so a non-hero shot is judged
    // for fidelity to the true product, not to the hero it was generated from);
    // regenerate corrections from the generation refs (the anchor) for consistency.
    const gradeRefs =
      opts.gradeReferenceImageUrls && opts.gradeReferenceImageUrls.length
        ? await fetchReferenceImages(opts.gradeReferenceImageUrls)
        : referenceImages;
    const founder = opts.founderReferenceUrl ? (await fetchReferenceImages([opts.founderReferenceUrl]))[0] : undefined;
    const res = await screenAndCorrect(r, referenceImages, opts.prompt, opts.n, opts.judgeHint, opts.aspectRatio, gradeRefs, opts.graphicTemplate, founder, opts.scaleHint);
    r = res.img;
    grade = res.grade;
  }
  // Fast path, single-frame shots: if the model returned a collage, render again (up to 2 more times).
  if (opts.bare && opts.shotId && SINGLE_FRAME_SHOTS.has(opts.shotId)) {
    // Angles and the hero are product-only shots: a person or scene left over from a lifestyle reference photo
    // is as wrong as a collage. Hands, details and the rest may legitimately show a hand.
    const noPerson = opts.shotId.startsWith("angle_") || opts.shotId === "hero_float";
    // Hands shots may legitimately show a pair, so the ghost-copy test is skipped for them. Angles get 3 retries.
    const retries = opts.shotId.startsWith("angle_") ? 3 : 2;
    for (let i = 0; i < retries && (await looksLikeCollage(r.bytes, r.mimeType, noPerson, opts.shotId !== "human_hands", noPerson)); i++) {
      r = await generateBestOfN({
        prompt: opts.prompt, referenceImages, n: 1, aspectRatio: opts.aspectRatio,
        seed: (opts.seed ?? 0) + 211 + i, bare: true,
      });
    }
  }
  // Fast path, size: where the product must be prominent (hands, founder), measure how much of the frame it fills and,
  // when it is too small, ZOOM IN on it (see zoom-to-fill.ts). Re-rendering with "make it larger" fought the true-size
  // wording and failed twice on a palm-sized device (43% stayed 43%), so the crop is deterministic instead.
  if (opts.bare && opts.shotId && MIN_PRODUCT_FILL[opts.shotId]) {
    const min = MIN_PRODUCT_FILL[opts.shotId];
    const box = await productBox(r.bytes, r.mimeType);
    if (box && box.fill < min) {
      const z = await zoomToFill(r.bytes, r.mimeType, box, min + 0.05);
      if (z.zoomed) {
        console.log(`[hub] ${opts.shotId}: product filled ${Math.round(box.fill * 100)}% of the frame, zoomed in to ~${Math.round((min + 0.05) * 100)}%`);
        r = { ...r, bytes: z.bytes, mimeType: z.mimeType };
      }
    }
  }

  // Fast path, person shots only: the ONE check worth keeping is "is this her?". A wrong person is a
  // coin flip per render, so look once and re-render (up to 3 more times) when it is not her. No
  // shape, scale or background judgement: the grader is unreliable on those.
  if (opts.bare && opts.founderReferenceUrl && screenConfigured()) {
    try {
      const founder = (await fetchReferenceImages([opts.founderReferenceUrl]))[0];
      const gradeRefs = referenceImages;
      for (let i = 0; i < 4 && founder; i++) {
        const g = await gradeImage({
          image: r, references: gradeRefs, shotHint: opts.judgeHint, graphicTemplate: opts.graphicTemplate, founder,
        });
        grade = g;
        // A grader that could not run says nothing about her face. Say so in the log rather than
        // reading the silence as "it is her".
        if (g.grader === "error" || g.grader === "none") {
          console.warn(`[hub] ${opts.shotId ?? "person shot"}: founder face check could not run (${g.grader}); shipped unchecked`);
          break;
        }
        if (g.defect !== "identity_wrong") break;
        if (i === 3) break;
        r = await generateBestOfN({
          prompt: opts.prompt, referenceImages, n: 1, aspectRatio: opts.aspectRatio,
          seed: (opts.seed ?? 0) + 101 + i, bare: true,
        });
      }
    } catch (e) {
      // Best effort: ship what we have, but never silently.
      console.warn(`[hub] ${opts.shotId ?? "person shot"}: founder face check failed, shipped unchecked: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return { bytes: r.bytes, mimeType: r.mimeType, grade };
}

/** Fetch reference URLs to bytes. Missing/unfetchable refs are skipped, not fatal. */
async function fetchReferenceImages(
  urls?: string[],
  roles?: string[],
): Promise<Array<{ bytes: Uint8Array; mimeType: string; role?: string }>> {
  const refs = (urls ?? []).filter(Boolean).slice(0, 4);
  const out: Array<{ bytes: Uint8Array; mimeType: string; role?: string }> = [];
  for (let i = 0; i < refs.length; i++) {
    try {
      // The role travels WITH the image. A role that arrived out of step with
      // its picture would be worse than none: it would tell the model the
      // wrong thing about the wrong photograph.
      out.push({ ...(await fetchReferenceImage(refs[i])), role: roles?.[i] });
    } catch {
      /* skip */
    }
  }
  return out;
}

/**
 * Grade an already-generated (and saved) image against its references. Run AFTER
 * the image is shown, so the verdict never delays the image appearing. Fail-open
 * and gated by HUB_SCREEN, exactly like the inline path was.
 */
export async function gradeHubImage(opts: {
  bytes: Uint8Array;
  mimeType: string;
  referenceImageUrls?: string[];
  judgeHint?: string;
  graphicTemplate?: boolean;
  founderReferenceUrl?: string | null;
  scaleHint?: string;
}): Promise<ImageGrade | undefined> {
  if (!screenConfigured()) return undefined;
  try {
    const references = await fetchReferenceImages(opts.referenceImageUrls);
    const founder = opts.founderReferenceUrl ? (await fetchReferenceImages([opts.founderReferenceUrl]))[0] : undefined;
    const graded = await gradeImage({
      image: { bytes: opts.bytes, mimeType: opts.mimeType },
      references,
      shotHint: opts.judgeHint,
      graphicTemplate: opts.graphicTemplate,
      founder,
    });
    // Deterministic scale check (the grader itself cannot judge size; see scale-check.ts).
    return await applyScaleCheck(graded, { bytes: opts.bytes, mimeType: opts.mimeType }, opts.scaleHint);
  } catch {
    return undefined;
  }
}

async function screenAndCorrect(
  initial: GeminiImageResult,
  referenceImages: Array<{ bytes: Uint8Array; mimeType: string }>,
  prompt: string,
  n?: number,
  judgeHint?: string,
  aspectRatio?: string,
  gradeReferences?: Array<{ bytes: Uint8Array; mimeType: string }>,
  graphicTemplate?: boolean,
  founder?: { bytes: Uint8Array; mimeType: string },
  scaleHint?: string,
): Promise<{ img: GeminiImageResult; grade: ImageGrade }> {
  let maxCorrections = screenMaxCorrections();
  const minScore = screenMinScore();
  const mode = screenMode();
  // Judge fidelity against the real product (gradeReferences) when given; fall
  // back to the generation refs. Corrections still regenerate from referenceImages
  // (the anchor) so the product stays consistent with the rest of the set.
  const judgeRefs = gradeReferences && gradeReferences.length ? gradeReferences : referenceImages;
  let candidate = initial;
  let best: { img: GeminiImageResult; grade: ImageGrade } | null = null;

  for (let attempt = 0; attempt <= maxCorrections; attempt++) {
    const grade = await applyScaleCheck(
      await gradeImage({ image: candidate, references: judgeRefs, shotHint: judgeHint, graphicTemplate, founder }),
      candidate,
      scaleHint,
    );
    if (!best || grade.score > best.grade.score) best = { img: candidate, grade };
    // A WRONG PERSON is the failure most worth more attempts: it is a coin flip per render, not a
    // fixable detail, and the client cannot use the shot at all. Allow up to 4 rounds for it.
    if (grade.defect === "identity_wrong" && maxCorrections < 4) maxCorrections = 4;
    if (grade.pass || grade.score >= minScore) {
      return { img: candidate, grade }; // deliverable
    }
    // Below threshold and not passing → correct, even if the grader returned no
    // explicit problems (e.g. mis-shaped output): a low score alone means reroll,
    // not ship. (Previously an empty problems array short-circuited to deliverable.)
    if (attempt === maxCorrections) break; // out of correction budget
    try {
      if (mode === "edit") {
        // Image-to-image repair — preserves composition; weak at removals.
        candidate = await correctImage({
          flawed: candidate,
          references: referenceImages,
          problems: grade.problems,
          prompt,
          aspectRatio,
        });
      } else {
        // Regenerate fresh with the problems as explicit avoidance — reliable
        // across defect types (removing a duplicate via editing tends to fail).
        const problemList = grade.problems.length
          ? grade.problems.map((p, i) => `(${i + 1}) ${p}`).join("; ")
          : "low overall quality / weak product fidelity";
        const feedback =
          "\n\n[QUALITY CORRECTION — a previous attempt was REJECTED for these problems: " +
          problemList +
          ". Produce a NEW image that fixes ALL of them and does not reintroduce any of them.]";
        // Correction rounds run at N=1, not the hero's best-of-N. The initial
        // generation already spent best-of-N to pick the cleanest candidate; doing
        // another full best-of-N on every correction round multiplied the hero's
        // Gemini calls (4 + 4 + 4 = 12) against the per-day quota and made the hero
        // slow enough to trip the stall-sweep race. One corrected candidate per
        // round, re-graded by the loop, is enough.
        void n; // hero best-of-N applies to the first pass only
        candidate = await generateBestOfN({
          prompt: prompt + feedback,
          referenceImages,
          n: 1,
          judgeHint,
          aspectRatio,
        });
      }
    } catch {
      break; // correction failed — return the best we have
    }
  }
  return best!; // highest-scored across all attempts
}

/**
 * Generate a video. Google Veo 3.1 is primary — it produces real video WITH
 * synchronised voice from a start frame, so a talking-UGC clip actually speaks.
 * Higgsfield's DoP (camera-motion only, silent) is a last-resort fallback.
 */
export async function generateHubVideo(opts: {
  prompt: string;
  referenceImageUrls?: string[];
  soulId?: string | null;
  aspectRatio?: string;
  seed?: number;
}): Promise<HubImageResult> {
  const refs = (opts.referenceImageUrls ?? []).filter(Boolean);

  if (veoConfigured()) {
    // Animate the person-with-product start frame into a talking clip with voice.
    let imageBytes: Uint8Array | undefined;
    let imageMime: string | undefined;
    if (refs[0]) {
      try {
        const f = await fetchReferenceImage(refs[0]);
        imageBytes = f.bytes;
        imageMime = f.mimeType;
      } catch {
        /* no start frame — Veo does text-to-video from the prompt */
      }
    }
    const r = await veoVideo({
      prompt: opts.prompt,
      imageBytes,
      imageMime,
      aspectRatio: opts.aspectRatio || "9:16",
    });
    return { bytes: r.bytes, mimeType: r.mimeType, sourceUrl: r.mediaUrl };
  }

  if (!higgsfieldConfigured()) {
    throw new Error("Video generation requires GEMINI_API_KEY (Veo) or Higgsfield credentials");
  }
  const r = await higgsfieldVideo({
    prompt: opts.prompt,
    referenceImageUrls: refs.slice(0, 4),
    soulId: opts.soulId ?? undefined,
    aspectRatio: opts.aspectRatio,
    seed: opts.seed,
  });
  return { bytes: r.bytes, mimeType: r.mimeType, sourceUrl: r.mediaUrl };
}
