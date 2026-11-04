/**
 * Higgsfield AI image generation client.
 *
 * Uses the platform.higgsfield.ai API (v2).
 * Auth: single header  Authorization: Key {apiKey}:{secret}
 * Submit: POST https://platform.higgsfield.ai/{model_id}
 * Status: GET  https://platform.higgsfield.ai/requests/{id}/status
 *
 * Credentials: HIGGSFIELD_API_KEY + HIGGSFIELD_SECRET from .env
 * Docs: https://docs.higgsfield.ai
 */

import { currentStoreKeys } from "@/lib/hub/key-context";

const BASE = "https://platform.higgsfield.ai";
// Image model on the Higgsfield platform. The buyer gets consistent results from
// Higgsfield's Nano Banana model with a single reference photo — set
// HIGGSFIELD_IMAGE_MODEL to that model id (e.g. the platform's nano-banana slug)
// to match his exact setup without a code change. Falls back to Soul.
const IMAGE_MODEL = process.env.HIGGSFIELD_IMAGE_MODEL || "higgsfield-ai/soul/standard";
// Video model — override via env if the account uses a different one.
const VIDEO_MODEL = process.env.HIGGSFIELD_VIDEO_MODEL || "higgsfield-ai/dop/standard";
const POLL_INTERVAL_MS = 4_000;
const POLL_TIMEOUT_MS = 120_000;
// Video renders take longer; stay just under Vercel's 300s function ceiling.
const VIDEO_POLL_TIMEOUT_MS = 280_000;

export type HiggsfieldImageResult = {
  bytes: Uint8Array;
  mimeType: string;
  mediaUrl: string;
};

function getCredentials(overrides?: { apiKey?: string; secret?: string }): { apiKey: string; secret: string } {
  const ctx = currentStoreKeys();
  const apiKey = overrides?.apiKey || ctx?.higgsfieldKey || process.env.HIGGSFIELD_API_KEY;
  const secret = overrides?.secret || ctx?.higgsfieldSecret || process.env.HIGGSFIELD_SECRET;
  if (!apiKey || !secret) {
    throw new Error(
      "HIGGSFIELD_API_KEY and HIGGSFIELD_SECRET must be set in environment variables or user settings",
    );
  }
  return { apiKey, secret };
}

type SubmitResponse = {
  request_id?: string;
  status?: string;
  error?: string;
};

type StatusResponse = {
  status: "queued" | "in_progress" | "completed" | "failed" | "nsfw" | string;
  images?: Array<{ url: string }>;
  video?: { url: string };
  error?: string;
};

/**
 * Generate one image via Higgsfield.
 *
 * @param prompt  The full text prompt for this shot.
 * @param referenceImageUrls  URLs of reference images (supplier photos OR the
 *   previously-generated hero shot).
 */
export async function higgsfieldImage(opts: {
  prompt: string;
  referenceImageUrls?: string[];
  seed?: number;
  soulId?: string;
  aspectRatio?: string;
  apiKey?: string;
  secret?: string;
}): Promise<HiggsfieldImageResult> {
  const { apiKey, secret } = getCredentials({ apiKey: opts.apiKey, secret: opts.secret });

  const reqBody: Record<string, unknown> = {
    prompt: opts.prompt,
    aspect_ratio: opts.aspectRatio || "1:1",
    resolution: "720p",
  };

  if (opts.referenceImageUrls?.length) {
    reqBody.image_urls = opts.referenceImageUrls.slice(0, 4);
  }
  if (opts.seed !== undefined) {
    reqBody.seed = opts.seed;
  }
  // Soul ID — Higgsfield's trained-character reference for consistent UGC.
  if (opts.soulId) {
    reqBody.soul_id = opts.soulId;
    reqBody.character_id = opts.soulId; // tolerate either param name across API versions
  }

  // Submit generation request
  let submitRes: Response;
  try {
    submitRes = await fetch(`${BASE}/${IMAGE_MODEL}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Key ${apiKey}:${secret}`,
      },
      body: JSON.stringify(reqBody),
    });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    throw new Error(`Higgsfield fetch failed: ${err.cause?.code ?? err.message}`);
  }

  if (!submitRes.ok) {
    const text = await submitRes.text();
    throw new Error(`Higgsfield submit ${submitRes.status}: ${text.slice(0, 400)}`);
  }

  const submitted = (await submitRes.json()) as SubmitResponse;
  if (submitted.error) {
    throw new Error(`Higgsfield error: ${submitted.error}`);
  }

  const requestId = submitted.request_id;
  if (!requestId) {
    throw new Error("Higgsfield returned no request_id");
  }

  // Poll until completed or failed
  const mediaUrl = await pollUntilDone(requestId, apiKey, secret);

  // Download the image bytes
  const imgRes = await fetch(mediaUrl);
  if (!imgRes.ok) {
    throw new Error(`Higgsfield image download failed: HTTP ${imgRes.status}`);
  }
  const bytes = new Uint8Array(await imgRes.arrayBuffer());
  const mimeType =
    imgRes.headers.get("content-type")?.split(";")[0] || "image/jpeg";

  return { bytes, mimeType, mediaUrl };
}

/**
 * Generate one video via Higgsfield (talking-to-camera UGC or b-roll). Supports
 * Soul ID for founder consistency and aspect ratio (9:16 / 1:1 / 16:9).
 */
export async function higgsfieldVideo(opts: {
  prompt: string;
  referenceImageUrls?: string[];
  soulId?: string;
  aspectRatio?: string;
  seed?: number;
  apiKey?: string;
  secret?: string;
}): Promise<HiggsfieldImageResult> {
  const { apiKey, secret } = getCredentials({ apiKey: opts.apiKey, secret: opts.secret });

  const reqBody: Record<string, unknown> = {
    prompt: opts.prompt,
    aspect_ratio: opts.aspectRatio || "9:16",
  };
  // The video model is image-to-video: it animates a required start frame.
  if (opts.referenceImageUrls?.length) {
    reqBody.image_url = opts.referenceImageUrls[0];
    reqBody.image_urls = opts.referenceImageUrls.slice(0, 4); // tolerate either param
  }
  if (opts.seed !== undefined) reqBody.seed = opts.seed;
  if (opts.soulId) {
    reqBody.soul_id = opts.soulId;
    reqBody.character_id = opts.soulId;
  }

  let submitRes: Response;
  try {
    submitRes = await fetch(`${BASE}/${VIDEO_MODEL}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Key ${apiKey}:${secret}` },
      body: JSON.stringify(reqBody),
    });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    throw new Error(`Higgsfield video fetch failed: ${err.cause?.code ?? err.message}`);
  }
  if (!submitRes.ok) {
    throw new Error(`Higgsfield video submit ${submitRes.status}: ${(await submitRes.text()).slice(0, 400)}`);
  }

  const submitted = (await submitRes.json()) as SubmitResponse;
  if (submitted.error) throw new Error(`Higgsfield video error: ${submitted.error}`);
  const requestId = submitted.request_id;
  if (!requestId) throw new Error("Higgsfield video returned no request_id");

  const mediaUrl = await pollUntilDone(requestId, apiKey, secret, VIDEO_POLL_TIMEOUT_MS);

  const vidRes = await fetch(mediaUrl);
  if (!vidRes.ok) throw new Error(`Higgsfield video download failed: HTTP ${vidRes.status}`);
  const bytes = new Uint8Array(await vidRes.arrayBuffer());
  const mimeType = vidRes.headers.get("content-type")?.split(";")[0] || "video/mp4";
  return { bytes, mimeType, mediaUrl };
}

async function pollUntilDone(
  requestId: string,
  apiKey: string,
  secret: string,
  timeoutMs: number = POLL_TIMEOUT_MS,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);

    let pollRes: Response;
    try {
      pollRes = await fetch(`${BASE}/requests/${requestId}/status`, {
        headers: {
          Authorization: `Key ${apiKey}:${secret}`,
        },
      });
    } catch {
      // transient network error — keep polling
      continue;
    }

    if (!pollRes.ok) {
      if (pollRes.status >= 400 && pollRes.status < 500) {
        throw new Error(`Higgsfield poll ${pollRes.status} for ${requestId}`);
      }
      continue;
    }

    const status = (await pollRes.json()) as StatusResponse;

    if (status.status === "completed") {
      const url = status.images?.[0]?.url ?? status.video?.url;
      if (!url) throw new Error("Higgsfield completed but no image URL in response");
      return url;
    }

    if (status.status === "failed" || status.status === "nsfw") {
      throw new Error(
        `Higgsfield generation ${status.status}: ${status.error ?? "unknown"}`,
      );
    }

    // queued / in_progress — keep waiting
  }

  throw new Error(`Higgsfield timed out after ${timeoutMs / 1000}s for ${requestId}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Returns true when Higgsfield credentials are configured.
 * Checks session overrides first, then falls back to env vars.
 */
export function higgsfieldConfigured(overrides?: { apiKey?: string; secret?: string }): boolean {
  const ctx = currentStoreKeys();
  const apiKey = overrides?.apiKey || ctx?.higgsfieldKey || process.env.HIGGSFIELD_API_KEY;
  const secret = overrides?.secret || ctx?.higgsfieldSecret || process.env.HIGGSFIELD_SECRET;
  return !!(apiKey && secret);
}
