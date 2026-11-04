import { getSession } from "@/lib/session";
import { fastTemperature } from "@/lib/hub/fast-path";
import { geminiImage, type GeminiImageResult } from "@/lib/gemini";
import { currentStoreKeys } from "@/lib/hub/key-context";

/**
 * Best-of-N image generation.
 *
 * The buyer's good Higgsfield results come from re-rolling a prompt several times
 * and cherry-picking the cleanest one — not from a magic engine. This automates
 * exactly that: generate N Nano Banana candidates (each call is stochastic, so
 * they differ), then have Gemini vision pick the one that best (a) reproduces the
 * real product from the reference, (b) shows correct real-world scale, and
 * (c) is clean and professional (no artefacts, garbled text, duplicated product,
 * or invented faces). Same engine, no fidelity risk — a second engine would
 * reinvent the product (proven with Higgsfield Soul).
 *
 * N is configurable via HUB_BEST_OF_N (default 3). N=1 is a plain single pass.
 */

const VISION_MODEL = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export function bestOfN(): number {
  // ONE generation per shot: fast, and light on the per-day Gemini quota. A
  // shot that comes out wrong is fixed by a human sending a per-image
  // correction ("Describe a change"), which regenerates just that one.
  const n = Number(process.env.HUB_BEST_OF_N);
  return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.floor(n)) : 1;
}

/**
 * How many candidates THIS shot is worth.
 *
 * One roll of the dice is fine for a shot that comes out right most of the
 * time, and hopeless for one that does not. Measured on the same product with
 * identical code and references, consecutive runs of the three hands shots
 * scored 10, 10, 2 and then 2, 2, 6. That is not a prompt problem; a prompt
 * problem is consistent. It is variance, and the answer to variance is more
 * than one sample.
 *
 * So the shots that swing get several candidates and a vision judge picks the
 * best, and the shots that reliably pass keep costing one generation. Spending
 * the quota where it changes the outcome rather than spreading it evenly.
 *
 * HUB_BEST_OF_N still overrides everything, for a run that wants a flat budget.
 */
const VOLATILE_SHOTS = new Set([
  // Product held or worn: the product competes with a person, a pose and a
  // background, and its surface is the first thing to be simplified away.
  "human_hands",
  "human_founder",
  "human_founder_blue",
  // A kit laid out has several parts to get right at once, and has been the
  // most persistent failure in the set.
  "human_flatlay",
  // Asks for a view no photograph shows, so the model is improvising.
  "angle_left",
  "angle_back",
]);

export function bestOfNForShot(shotId: string | null | undefined): number {
  const explicit = Number(process.env.HUB_BEST_OF_N);
  if (Number.isFinite(explicit) && explicit >= 1) return Math.min(6, Math.floor(explicit));
  return shotId && VOLATILE_SHOTS.has(shotId) ? 3 : 1;
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

export async function generateBestOfN(opts: {
  prompt: string;
  referenceImages?: Array<{ bytes: Uint8Array; mimeType: string; role?: string }>;
  n?: number;
  /** What matters most for this shot (e.g. "a person actively using the product"). */
  judgeHint?: string;
  /** Output canvas aspect ratio, e.g. "9:16" for UGC. Forwarded to the API. */
  aspectRatio?: string;
  /** Base seed. Candidate i uses seed + i, so best-of-N still gets N distinct
   *  candidates but the whole run is reproducible. */
  seed?: number;
  /** Fast path: no preservation preface, model-default temperature (see fast-path.ts). */
  bare?: boolean;
}): Promise<GeminiImageResult> {
  const n = Math.max(1, opts.n ?? bestOfN());
  const single = (_: unknown, i = 0) =>
    geminiImage({
      prompt: opts.prompt,
      referenceImages: opts.referenceImages,
      aspectRatio: opts.aspectRatio,
      seed: typeof opts.seed === "number" ? opts.seed + i : undefined,
      ...(opts.bare ? { preface: "", temperature: fastTemperature() } : {}),
    });
  if (n === 1) return single(null, 0);

  // Generate N candidates concurrently — each Nano Banana call is stochastic.
  const settled = await Promise.allSettled(Array.from({ length: n }, single));
  const cands = settled
    .filter((s): s is PromiseFulfilledResult<GeminiImageResult> => s.status === "fulfilled")
    .map((s) => s.value);

  if (cands.length === 0) {
    const firstErr = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
    throw firstErr ? firstErr.reason : new Error("best-of-N: all candidates failed");
  }
  if (cands.length === 1) return cands[0];

  const best = await judgeBest(cands, opts.referenceImages ?? [], opts.judgeHint);
  return cands[best] ?? cands[0];
}

/**
 * Image-to-image correction: hand the flawed image back to Nano Banana with the
 * product reference(s) and the grader's specific problems, and ask it to repair
 * ONLY those while keeping everything else. The flawed image goes LAST so the
 * product references remain the fidelity source of truth.
 */
export async function correctImage(opts: {
  flawed: GeminiImageResult;
  references?: Array<{ bytes: Uint8Array; mimeType: string }>;
  problems: string[];
  /** The original shot prompt, for scene/intent context. */
  prompt: string;
  /** Preserve the shot's canvas aspect ratio through the correction pass. */
  aspectRatio?: string;
}): Promise<GeminiImageResult> {
  const refs = opts.references ?? [];
  const problemList = opts.problems.map((p, i) => `(${i + 1}) ${p}`).join("; ");
  const preface =
    "You are CORRECTING a previously generated image. The LAST attached image is that previous attempt. " +
    "KEEP its overall scene, composition, framing, lighting and everything that is already correct — change nothing else. " +
    `FIX ONLY these specific problems: ${problemList}. ` +
    (refs.length
      ? "Use the EARLIER attached image(s) as the true references: the product for exact shape, colour, materials and labels, and, where one is labelled THE FOUNDER, her exact face and hair (the person must stay her, never a different person). "
      : "") +
    "Do not introduce any new changes beyond fixing the listed problems, and never add measurement text, arrows, or annotations. " +
    "Output the corrected image.\n\nFor context, the image should depict: " +
    opts.prompt.slice(0, 500) +
    "\n\n";
  return geminiImage({
    prompt: preface,
    preface: "", // preface is baked into the prompt above; suppress the default preservation block
    referenceImages: [...refs, { bytes: opts.flawed.bytes, mimeType: opts.flawed.mimeType }],
    aspectRatio: opts.aspectRatio,
  });
}

/**
 * User-driven image edit: apply a natural-language instruction to an existing
 * image (image-to-image), keeping everything else. Powers the "Edit" button —
 * e.g. "make the background warmer" or "remove the pink label". The product
 * reference(s) keep fidelity intact.
 */
export async function editImage(opts: {
  current: { bytes: Uint8Array; mimeType: string };
  references?: Array<{ bytes: Uint8Array; mimeType: string }>;
  instruction: string;
  /** Preserve the shot's canvas aspect ratio (e.g. 9:16 UGC) through the edit. */
  aspectRatio?: string;
}): Promise<GeminiImageResult> {
  const refs = opts.references ?? [];
  const preface =
    "You are EDITING the LAST attached image. Apply ONLY this change and keep everything else in the image " +
    "EXACTLY the same (product identity, person, composition, framing, colours, lighting, background) except " +
    `where the change requires otherwise: ${opts.instruction.trim()}. ` +
    (refs.length
      ? "Use the EARLIER attached image(s) as the true references: the product for exact shape, colour, materials and labels, and, where one is labelled THE FOUNDER, her exact face and hair (the person must stay her, never a different person). "
      : "") +
    "Do not add measurement text, arrows, or annotations, and do not restyle the product. Output the edited image.\n\n";
  return geminiImage({
    prompt: preface,
    preface: "",
    referenceImages: [...refs, { bytes: opts.current.bytes, mimeType: opts.current.mimeType }],
    aspectRatio: opts.aspectRatio,
  });
}

/** Ask Gemini vision which candidate is best; returns its index (0 on any failure). */
async function judgeBest(
  candidates: GeminiImageResult[],
  references: Array<{ bytes: Uint8Array; mimeType: string }>,
  judgeHint?: string,
): Promise<number> {
  try {
    const session = await getSession();
    const apiKey = currentStoreKeys()?.gemini || session.geminiApiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) return 0;

    const parts: Part[] = [
      {
        text:
          `You are a strict e-commerce art director choosing the single best product image from ${candidates.length} candidates. ` +
          (references.length
            ? `The REFERENCE image(s) below define the exact product (and, if a person is shown, their exact face) that every candidate must faithfully match. `
            : "") +
          `Judge on, in priority order: ` +
          `(1) PRODUCT FIDELITY — the product matches the reference exactly (shape, colour, materials, labels); reject any that redesigned, recoloured, or invented parts. ` +
          `(2) CORRECT SCALE — the product looks its real real-world size relative to hands/body/scene. ` +
          `(3) CLEANLINESS — sharp, professional, no artefacts, no garbled/warped text, no duplicated product, no extra invented items, no anthropomorphic faces on the product. ` +
          (judgeHint ? `(4) SHOT INTENT — ${judgeHint}. ` : "") +
          `Reject any candidate with obvious defects even if others are imperfect. Return STRICT JSON only: {"index": <0-based number>, "reason": "<short>"}.`,
      },
    ];
    references.forEach((r, i) => {
      parts.push({ text: `REFERENCE ${i}:` });
      parts.push({ inline_data: { mime_type: r.mimeType || "image/png", data: toB64(r.bytes) } });
    });
    candidates.forEach((c, i) => {
      parts.push({ text: `Candidate ${i}:` });
      parts.push({ inline_data: { mime_type: c.mimeType || "image/png", data: toB64(c.bytes) } });
    });

    const res = await fetch(`${BASE}/models/${VISION_MODEL}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    if (!res.ok) return 0;
    const body = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return 0;
    const idx = Number((JSON.parse(m[0]) as { index?: number }).index ?? 0);
    return Number.isFinite(idx) ? Math.max(0, Math.min(candidates.length - 1, idx)) : 0;
  } catch {
    return 0;
  }
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
