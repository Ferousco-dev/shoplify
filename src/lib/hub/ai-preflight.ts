import { resolveApiKey } from "@/lib/gemini";

/**
 * Is Gemini actually usable right now? Asked before anything is queued and before
 * each job runs.
 *
 * Gemini draws every image AND runs every safety check that matters (the face
 * match, the collage / leftover-person check, the photo picker and sorter, and the
 * size check's fallback). Each of those fails open by design, so one bad
 * shot cannot block a set. The flaw was that when Gemini itself was down (seen
 * 3 Nov 2026: project billing 403) EVERY check failed open at once, in silence, and
 * the copy step failed half-way through a run. One tiny call answers the question
 * up front instead, and the person gets the real reason.
 *
 * A text call, not a model listing: listing models succeeds on a project whose
 * billing is blocked; generating does not.
 */

const OK_TTL_MS = 5 * 60_000;
const FAIL_TTL_MS = 60_000;
const cache = new Map<string, { at: number; ok: boolean; reason?: string }>();

export type Preflight = { ok: true } | { ok: false; reason: string };

export async function aiPreflight(): Promise<Preflight> {
  if (process.env.HUB_PREFLIGHT === "0") return { ok: true };
  let key: string;
  try {
    key = await resolveApiKey();
  } catch {
    return { ok: false, reason: "No Gemini API key is configured, so no image can be generated." };
  }
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.ok ? OK_TTL_MS : FAIL_TTL_MS)) {
    return hit.ok ? { ok: true } : { ok: false, reason: hit.reason ?? "Gemini is unavailable." };
  }
  const model = process.env.GEMINI_TEXT_MODEL || "gemini-2.5-flash";
  let result: Preflight;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Reply with: ok" }] }],
        generationConfig: { maxOutputTokens: 5, temperature: 0 },
      }),
    });
    if (res.ok) result = { ok: true };
    else {
      const body = await res.text();
      const msg = body.match(/"message":\s*"([^"]+)"/)?.[1] ?? body.slice(0, 160);
      // A rate limit is momentary and the queue already backs off for it; only a hard refusal stops work.
      result = res.status === 429 ? { ok: true } : { ok: false, reason: `Gemini refused the request (${res.status}): ${msg}` };
    }
  } catch (e) {
    // A network blip is not an outage: let the job try, it has its own retries.
    result = { ok: true };
    console.warn(`[preflight] Gemini check could not run: ${(e as Error).message.slice(0, 120)}`);
  }
  cache.set(key, { at: Date.now(), ok: result.ok, reason: result.ok ? undefined : result.reason });
  return result;
}
