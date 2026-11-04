import { getSession } from "@/lib/session";
import { currentStoreKeys } from "@/lib/hub/key-context";

const MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
// Output canvas size. The spec's resolution table needs 2048px for the Shopify
// exports, so generate at 2K rather than upscaling a 1024px render.
const IMAGE_SIZE = process.env.GEMINI_IMAGE_SIZE || "2K";
const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || "gemini-2.5-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

let lastGeminiRequestTime = 0;
const MIN_REQUEST_INTERVAL_MS = 1200; // Paces requests to prevent automated burst triggers

async function paceGeminiRequest(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastGeminiRequestTime;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await new Promise((r) => setTimeout(r, MIN_REQUEST_INTERVAL_MS - elapsed));
  }
  lastGeminiRequestTime = Date.now();
}

export async function resolveApiKey(): Promise<string> {
  // Resolution order: store context (background runner) → user session → env.
  const ctxKey = currentStoreKeys()?.gemini;
  if (ctxKey) return ctxKey;
  const session = await getSession();
  if (session.geminiApiKey) return session.geminiApiKey;
  const envKey = process.env.GEMINI_API_KEY;
  if (!envKey) throw new Error("GEMINI_API_KEY not configured");
  return envKey;
}

type GeminiTextResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
};

/**
 * Generate text via Gemini. Used as the final fallback in the AI chain:
 *  Claude (Sonnet) → Gemini (Flash).
 *
 * Returns the concatenated text from the first candidate. Throws on HTTP
 * errors or when Gemini returns no text part.
 */
export async function geminiText(opts: {
  prompt: string;
  system?: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
}): Promise<string> {
  await paceGeminiRequest();
  const apiKey = await resolveApiKey();
  const url = `${BASE}/models/${opts.model || TEXT_MODEL}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
      ...(opts.system
        ? { systemInstruction: { parts: [{ text: opts.system }] } }
        : {}),
      generationConfig: {
        temperature: opts.temperature ?? 0.6,
        // Default 8192 to match Claude's safe ceiling for the copy schema —
        // the spoonie metafield block can easily exceed 4K tokens.
        maxOutputTokens: opts.maxTokens ?? 8192,
        responseMimeType: "text/plain",
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gemini text ${res.status}: ${text.slice(0, 400)}`);
  }
  const body = (await res.json()) as GeminiTextResponse;
  const parts = body.candidates?.[0]?.content?.parts || [];
  const out = parts
    .map((p) => p.text || "")
    .join("")
    .trim();
  if (!out) throw new Error("Gemini returned no text part");
  return out;
}

export type GeminiImageResult = {
  bytes: Uint8Array;
  mimeType: string;
};

type Part =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

type InlineData = { data?: string; mimeType?: string; mime_type?: string };
type GeminiResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; inlineData?: InlineData; inline_data?: InlineData }>;
    };
  }>;
};

/**
 * Generate one image via Gemini (Nano Banana).
 * Accepts optional reference images (e.g. supplier product photos) which Gemini
 * uses as visual anchors — important for keeping the product consistent.
 */
function imageTemperature(): number {
  const v = Number(process.env.HUB_IMAGE_TEMPERATURE);
  return Number.isFinite(v) && v >= 0 && v <= 2 ? v : 0.4;
}

export async function geminiImage(opts: {
  prompt: string;
  /**
   * Reference images. `role` says what each one is FOR, and is emitted as a
   * label immediately before the image — without it the model cannot tell the
   * photo that DEFINES the product from one that merely shows its size.
   */
  referenceImages?: Array<{ bytes: Uint8Array; mimeType: string; role?: string }>;
  model?: string;
  /** Overrides the default product-preservation preamble (e.g. correction mode). */
  preface?: string;
  /** Output canvas aspect ratio, e.g. "9:16", "1:1", "4:5". Passed to the API's
   *  imageConfig so portrait UGC shots are actually rendered portrait (a value in
   *  the prompt text alone is not reliably honoured). */
  aspectRatio?: string;
  /** Sampling seed. Same seed + same prompt + same references reproduces the
   *  same render, which is what stops a re-run from re-rolling every unspecified
   *  detail (box colour, background tint) into a new combination. */
  seed?: number;
  /** Sampling temperature. Default is HUB_IMAGE_TEMPERATURE, else 0.4: the
   *  model's own default of 1.0 invents details the brief did not pin down. */
  temperature?: number;
}): Promise<GeminiImageResult> {
  const apiKey = await resolveApiKey();

  // Reference images FIRST — nano-banana treats leading images as the base to
  // edit, which preserves the real product far better than trailing them.
  const parts: Part[] = [];
  const refs = opts.referenceImages || [];
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i];
    // Say what each image is FOR, immediately before it.
    //
    // They used to arrive anonymously: every image, then one block of text. The
    // model had no way to tell the photo that defines the product from one that
    // only shows its size, so a second reference did not add information, it
    // added ambiguity — and the model settled that ambiguity by drawing the
    // product twice or tiling the views into a collage. Both were observed.
    //
    // Labelled, an extra reference can carry something the first cannot: the
    // macro that shows what the surface pattern really looks like, or the shot
    // with a person in it that shows how big the thing is.
    if (ref.role) {
      parts.push({ text: `IMAGE ${i + 1} — ${ref.role}` });
    }
    parts.push({
      inline_data: {
        mime_type: ref.mimeType || "image/jpeg",
        data: bytesToBase64(ref.bytes),
      },
    });
  }
  // A strong, product-AGNOSTIC preservation directive stops the model both
  // reinventing the product AND assuming it's a specific kind of thing (e.g. an
  // electronic device) or anthropomorphising it (the "smiley face" failure).
  // A caller-supplied `preface` (e.g. the correction pass) overrides it.
  // Which attached image actually DEFINES the product? Without roles it is the
  // first one. With roles, it is the one labelled as the product - on founder
  // shots IMAGE 1 is the founder's photo, and pointing the preservation
  // directive at her picture told the model a person defines the product.
  const productRefIndex = refs.findIndex((r) => !r.role || r.role.includes("THE REAL PRODUCT"));
  const productRefName = `IMAGE ${(productRefIndex >= 0 ? productRefIndex : 0) + 1}`;
  const preservation =
    opts.preface != null
      ? opts.preface
      : refs.length
        ? `${productRefName} is the ONE source of truth for the product; any later image is supporting context only and must never be copied as a second product. Reproduce EXACTLY the product shown there — its real shape, proportions, colour, materials, contours, surface details, and any printed labels. It may be ANY kind of product (a cushion, pillow, brace, organiser, tool, or device) — do NOT assume it is electronic and do NOT add parts it doesn't have (no screens, buttons, wires, or electrodes unless they are clearly visible in the reference). Do NOT invent, anthropomorphise, or add faces, eyes, or smiles from its surface features. Do NOT redesign, restyle, or recolour it. IMPORTANT: if the reference has any dimension lines, measurement numbers (cm/inch), arrows, callout lines, crop marks, watermarks, or overlaid annotation/marketing text, those are NOT part of the product — reproduce ONLY the physical product and never draw any of those measurement markings, arrows, or overlaid text. The references come from a Chinese supplier: NEVER reproduce any Chinese or other non-English characters from them; any text you draw must be English and exactly what the prompt supplies. Only build the scene, background, lighting, and composition described below.\n\n`
        : "";
  parts.push({ text: preservation + opts.prompt });

  const url = `${BASE}/models/${opts.model || MODEL}:generateContent?key=${apiKey}`;
  const reqBody = JSON.stringify({
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["IMAGE", "TEXT"],
      temperature: opts.temperature ?? imageTemperature(),
      ...(typeof opts.seed === "number" && Number.isFinite(opts.seed)
        ? { seed: Math.abs(Math.floor(opts.seed)) % 2_147_483_647 }
        : {}),
      imageConfig: {
        ...(opts.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}),
        imageSize: IMAGE_SIZE,
      },
    },
  });

  let res: Response;
  let attempts = 0;
  while (true) {
    attempts++;
    await paceGeminiRequest();
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: reqBody,
      });
    } catch (e) {
      const err = e as Error & { cause?: { code?: string; message?: string } };
      const causeMsg = err.cause?.code || err.cause?.message || "";
      if (attempts < 2) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      throw new Error(`Gemini fetch failed${causeMsg ? `: ${causeMsg}` : ""} (${err.message})`);
    }

    if ((res.status === 429 || res.status === 503) && attempts < 2) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    break;
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gemini ${res.status}: ${text.slice(0, 400)}`);
  }

  const body = (await res.json()) as GeminiResponse;
  const candidate = body.candidates?.[0];
  const respParts = candidate?.content?.parts || [];
  for (const p of respParts) {
    const inline = p.inlineData ?? p.inline_data;
    if (inline?.data) {
      const mime = inline.mimeType ?? inline.mime_type ?? "image/png";
      return { bytes: base64ToBytes(inline.data), mimeType: mime };
    }
  }
  throw new Error("Gemini returned no image part");
}

/**
 * Reference photos are the same few files fetched again by every job (the founder photo is 1.6 MB and goes
 * with every person shot; approved angles go with every later shot). Each fetch from Supabase storage counts as
 * egress, so keep recently used ones in memory. Bounded (about 48 MB) and short-lived (15 min, so a replaced
 * founder photo is picked up), per server instance.
 */
const REF_CACHE = new Map<string, { at: number; bytes: Uint8Array; mimeType: string }>();
const REF_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const REF_CACHE_TTL_MS = 15 * 60 * 1000;
function refCacheGet(url: string) {
  const hit = REF_CACHE.get(url);
  if (!hit) return null;
  if (Date.now() - hit.at > REF_CACHE_TTL_MS) { REF_CACHE.delete(url); return null; }
  REF_CACHE.delete(url); REF_CACHE.set(url, hit); // refresh recency
  return { bytes: hit.bytes, mimeType: hit.mimeType };
}
function refCachePut(url: string, bytes: Uint8Array, mimeType: string) {
  if (bytes.length > 12 * 1024 * 1024) return; // never cache one huge file
  REF_CACHE.set(url, { at: Date.now(), bytes, mimeType });
  let total = 0;
  for (const v of REF_CACHE.values()) total += v.bytes.length;
  for (const k of REF_CACHE.keys()) { // evict oldest first
    if (total <= REF_CACHE_MAX_BYTES) break;
    total -= REF_CACHE.get(k)!.bytes.length;
    REF_CACHE.delete(k);
  }
}

export async function fetchReferenceImage(
  url: string,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const cached = refCacheGet(url);
  if (cached) return cached;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
    },
    // A hung host must fail the fetch, not eat the serverless budget: one dead
    // reference URL used to stall the whole job until the function wall.
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`reference image ${url}: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const mime = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  refCachePut(url, buf, mime);
  return { bytes: buf, mimeType: mime };
}

function bytesToBase64(bytes: Uint8Array): string {
  // Buffer handles this directly. The old char-by-char string build was O(n)
  // string concatenation over multi-megabyte images - pure CPU burn on every
  // generation call (a 2K render is several MB, and every reference too).
  return Buffer.from(bytes).toString("base64");
}

function base64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

/**
 * Ask a vision model a question about several images and get JSON back.
 *
 * Used to classify a listing's photographs by what each is useful for. Kept
 * here beside geminiImage so both share the same key resolution, and pointed at
 * the TEXT model: this is a reading task, not a drawing one, and the text model
 * is both cheaper and not on the image model's deprecation clock.
 */
export async function geminiJsonVision<T>(opts: {
  prompt: string;
  images: Array<{ bytes: Uint8Array; mimeType: string }>;
  model?: string;
}): Promise<T> {
  const apiKey = await resolveApiKey();
  const parts: Part[] = [];
  opts.images.forEach((img, i) => {
    // Numbered, so the answer can refer back to a specific image.
    parts.push({ text: `IMAGE ${i + 1}:` });
    parts.push({
      inline_data: { mime_type: img.mimeType || "image/jpeg", data: bytesToBase64(img.bytes) },
    });
  });
  parts.push({ text: opts.prompt });

  const res = await fetch(
    `${BASE}/models/${opts.model || TEXT_MODEL}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        // temperature 0: a classification should not vary between runs, or the
        // cached answer and a fresh one would disagree about the same photo.
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    },
  );
  if (!res.ok) throw new Error(`gemini vision ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const body = (await res.json()) as GeminiTextResponse;
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("gemini vision returned no JSON");
  return JSON.parse(m[0]) as T;
}
