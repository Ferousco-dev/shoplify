import Anthropic from "@anthropic-ai/sdk";
import { getSession } from "@/lib/session";
import { currentStoreKeys } from "@/lib/hub/key-context";
import { claudeInCooldown, markClaudeDown, markClaudeUp } from "@/lib/ai-cooldown";
import type { ImageGrade } from "@/lib/hub/screen";

/**
 * Deterministic product-scale check for person / hands shots.
 *
 * Asking the all-in-one grader to "check scale" does not work: with the true
 * size, a false 15 cm size and a false 120 cm size in the prompt it returned
 * "scale accurate, 10/10" every time. So the model is only asked to MEASURE
 * (estimate the product's longest side in cm using the person as the ruler),
 * and the comparison with the real size is plain arithmetic in code.
 *
 * Measured against Michelle's generated pillow shots (46 cm product) single
 * estimates came back 28-45 cm (ratio 0.61-0.98): a hands-only shot hides part of
 * the product and one reading was low. So three readings are taken and the MEDIAN
 * used, and the band is 0.6-1.6. The deliberately wrong sizes tested (15 cm and
 * 120 cm claims) sit at ratios of about 2.3+ and 0.27, far outside it.
 */

export const SCALE_MIN_RATIO = 0.6;
export const SCALE_MAX_RATIO = 1.6;

type Img = { bytes: Uint8Array; mimeType: string };

/** Pull the real longest side (cm) out of a scale hint like "...; longest side about 46 cm". */
export function longestCmFromHint(hint?: string): number {
  const m = (hint ?? "").match(/longest side about\s+([\d.]+)\s*cm/i);
  return m ? parseFloat(m[1]) : 0;
}

const PROMPT =
  "This is an e-commerce photo that may show a person or hands with a product. " +
  "Using ONLY human proportions as the ruler (adult hand about 18 cm long, head about 23 cm tall, " +
  "shoulders about 40 cm wide), estimate the product's LONGEST real-world dimension as it is drawn, in cm. " +
  'If no person, hand or other human body part is visible, set "person_visible" to false. ' +
  'Reply STRICT JSON only: {"person_visible": <boolean>, "estimated_longest_cm": <number>}';

async function estimate(image: Img): Promise<{ visible: boolean; cm: number } | null> {
  const session = await getSession();
  const anthropicKey = currentStoreKeys()?.anthropic || session.anthropicApiKey || process.env.ANTHROPIC_API_KEY;
  const b64 = Buffer.from(image.bytes).toString("base64");
  const mime = /png/i.test(image.mimeType) ? "image/png" : /webp/i.test(image.mimeType) ? "image/webp" : "image/jpeg";
  let text = "";
  try {
    // Claude when it is funded and up; Gemini otherwise. Claude-only used to mean an unfunded
    // Anthropic key failed every reading, so every size check skipped in silence.
    if (anthropicKey && !claudeInCooldown()) {
      try {
        const client = new Anthropic({ apiKey: anthropicKey, timeout: 60_000, maxRetries: 1 });
        const msg = await client.messages.create({
          model: process.env.CLAUDE_VISION_MODEL || "claude-sonnet-4-5",
          max_tokens: 150,
          temperature: 0.5,
          messages: [{ role: "user", content: [
            { type: "image", source: { type: "base64", media_type: mime, data: b64 } },
            { type: "text", text: PROMPT },
          ] }],
        });
        text = msg.content.map((b) => ("text" in b ? b.text : "")).join("");
        markClaudeUp();
      } catch (e) {
        console.warn(`[scale-check] Claude vision failed, using Gemini: ${(e as Error).message.slice(0, 100)}`);
        markClaudeDown();
      }
    }
    if (!text) {
      const apiKey = currentStoreKeys()?.gemini || session.geminiApiKey || process.env.GEMINI_API_KEY;
      if (!apiKey) return null;
      const model = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: b64 } }, { text: PROMPT }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0 },
        }),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
    }
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const o = JSON.parse(m[0]) as { person_visible?: boolean; estimated_longest_cm?: number };
    const cm = Number(o.estimated_longest_cm);
    return { visible: o.person_visible !== false, cm: Number.isFinite(cm) ? cm : 0 };
  } catch {
    return null; // a failed measurement must never block or fail a shot on its own
  }
}

export type ScaleReading = { ok: boolean; ratio: number; estCm: number; realCm: number };

/**
 * Measure how big the product is drawn against the person in the image.
 * null when there is no person, no known real size, or the readings failed:
 * no evidence is never a verdict.
 */
export async function measureScale(image: Img, scaleHint?: string): Promise<ScaleReading | null> {
  const real = longestCmFromHint(scaleHint);
  if (!real) return null;
  // Three independent readings, median: one noisy reading must not fail a good shot.
  const readings = (await Promise.all([estimate(image), estimate(image), estimate(image)])).filter(
    (r): r is { visible: boolean; cm: number } => !!r,
  );
  const seen = readings.filter((r) => r.visible && r.cm > 0).map((r) => r.cm).sort((a, b) => a - b);
  // Need at least two usable readings; otherwise stay silent (fail open, never fail a shot on no evidence).
  if (seen.length < 2) return null;
  const estCm = seen[Math.floor(seen.length / 2)];
  const ratio = estCm / real;
  return { ok: ratio >= SCALE_MIN_RATIO && ratio <= SCALE_MAX_RATIO, ratio, estCm, realCm: real };
}

/** The instruction that sends a wrongly sized shot back for one more try. */
export function scaleFixLine(r: ScaleReading): string {
  const dir = r.ratio < SCALE_MIN_RATIO ? "far too small" : "far too big";
  return (
    `[SIZE CORRECTION: the last attempt drew the product ${dir} (about ${Math.round(r.estCm)} cm on its longest side). ` +
    `Its real longest side is about ${Math.round(r.realCm)} cm. An adult hand is about 18 cm long and shoulders are about 40 cm wide: ` +
    `draw the product at its real size against those.]\n\n`
  );
}

/**
 * Apply the scale check to a grade. Returns the grade unchanged when the shot has
 * no person in it, when no real size is known, or when the measurement failed.
 */
export async function applyScaleCheck(grade: ImageGrade, image: Img, scaleHint?: string): Promise<ImageGrade> {
  const r = await measureScale(image, scaleHint);
  if (!r || r.ok) return grade;
  const est = { cm: r.estCm };
  const real = r.realCm;
  const ratio = r.ratio;
  const dir = ratio < SCALE_MIN_RATIO ? "too small" : "too big";
  return {
    ...grade,
    pass: false,
    defect: "scale_wrong",
    score: Math.min(grade.score, 4),
    problems: [
      `the product is drawn ${dir} (about ${Math.round(est.cm)} cm on its longest side against a real ${Math.round(real)} cm): ` +
        `render it at its true size, about ${Math.round(real)} cm on its longest side, relative to the person's hands and body`,
      ...grade.problems,
    ].slice(0, 6),
    summary: `scale ${dir}: est ${Math.round(est.cm)} cm vs real ${Math.round(real)} cm`,
  };
}
