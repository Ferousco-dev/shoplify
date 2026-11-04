/**
 * Fast path: the client's sheet prompt + ONE reference, one model call, no grading loop.
 *
 * Why (21 Oct 2026 A/B, same model, same shot): the bare sheet prompt with a single good reference
 * produced the right product in ~32s; our wrapped pipeline (many labelled references, thousands of
 * characters of locks, best-of-N, grade-and-correct) took ~160s and still needed patches. A second
 * unlabelled reference made the model invent a different product. Quality control moves to the person
 * (approve / regenerate); the grader can still run in the background as an informational score.
 *
 * ON by default. Set HUB_FAST_PATH=0 to go back to the wrapped pipeline with best-of-N and the grade-and-correct loop.
 */
export function fastPath(): boolean {
  return process.env.HUB_FAST_PATH !== "0";
}

/** Sampling temperature for fast-path calls. 1 is the model's own default, which is what Higgsfield-style use gets. */
export function fastTemperature(): number {
  const n = Number(process.env.HUB_FAST_TEMPERATURE);
  return Number.isFinite(n) && n > 0 ? n : 1;
}
