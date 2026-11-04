import { getSession } from "@/lib/session";
import { currentStoreKeys } from "@/lib/hub/key-context";

/**
 * Google Veo 3.1 video client (via the Gemini API).
 *
 * Unlike Higgsfield's DoP (camera-motion only, silent), Veo generates real
 * video WITH synchronised audio — so a UGC "talking to camera" clip actually
 * speaks. Image-to-video: animates a start frame (the founder/UGC still) and
 * voices any dialogue included in the prompt.
 */

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const VEO_MODEL = process.env.VEO_MODEL || "veo-3.1-fast-generate-preview";
const POLL_INTERVAL_MS = 10_000;
const POLL_TIMEOUT_MS = 280_000;

async function resolveApiKey(apiKey?: string): Promise<string> {
  if (apiKey) return apiKey;
  const ctxKey = currentStoreKeys()?.gemini;
  if (ctxKey) return ctxKey;
  const session = await getSession();
  const k = session.geminiApiKey || process.env.GEMINI_API_KEY;
  if (!k) throw new Error("GEMINI_API_KEY not configured (required for Veo video)");
  return k;
}

export function veoConfigured(): boolean {
  // Same resolution order as the actual call: a store running on its own
  // Gemini key (no env key set) could always RUN Veo, but this gate said no
  // and silently sent its videos to the Higgsfield fallback.
  return !!(currentStoreKeys()?.gemini || process.env.GEMINI_API_KEY);
}

type Instance = {
  prompt: string;
  image?: { bytesBase64Encoded: string; mimeType: string };
};

export async function veoVideo(opts: {
  prompt: string;
  imageBytes?: Uint8Array;
  imageMime?: string;
  aspectRatio?: string;
  apiKey?: string;
}): Promise<{ bytes: Uint8Array; mimeType: string; mediaUrl: string }> {
  const apiKey = await resolveApiKey(opts.apiKey);

  const instance: Instance = { prompt: opts.prompt };
  if (opts.imageBytes) {
    instance.image = {
      bytesBase64Encoded: Buffer.from(opts.imageBytes).toString("base64"),
      mimeType: opts.imageMime || "image/png",
    };
  }

  const sub = await fetch(`${BASE}/models/${VEO_MODEL}:predictLongRunning?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      instances: [instance],
      parameters: { aspectRatio: opts.aspectRatio || "9:16" },
    }),
  });
  if (!sub.ok) {
    throw new Error(`Veo submit ${sub.status}: ${(await sub.text()).slice(0, 400)}`);
  }
  const opName = ((await sub.json()) as { name?: string }).name;
  if (!opName) throw new Error("Veo returned no operation name");

  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const pr = await fetch(`${BASE}/${opName}?key=${apiKey}`);
    if (!pr.ok) continue;
    const pj = (await pr.json()) as {
      done?: boolean;
      error?: { message?: string };
      response?: {
        generateVideoResponse?: { generatedSamples?: Array<{ video?: { uri?: string } }> };
      };
    };
    if (pj.error) throw new Error(`Veo error: ${pj.error.message ?? "unknown"}`);
    if (pj.done) {
      const uri = pj.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
      if (!uri) throw new Error("Veo completed but returned no video URI");
      const sep = uri.includes("?") ? "&" : "?";
      const vr = await fetch(`${uri}${sep}key=${apiKey}`);
      if (!vr.ok) throw new Error(`Veo video download failed: HTTP ${vr.status}`);
      const bytes = new Uint8Array(await vr.arrayBuffer());
      const mimeType = vr.headers.get("content-type")?.split(";")[0] || "video/mp4";
      return { bytes, mimeType, mediaUrl: uri };
    }
  }
  throw new Error(`Veo timed out after ${POLL_TIMEOUT_MS / 1000}s`);
}
