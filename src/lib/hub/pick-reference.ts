import { getSession } from "@/lib/session";
import { currentStoreKeys } from "@/lib/hub/key-context";

/**
 * Choose the best REFERENCE photo to regenerate a product from.
 *
 * Supplier image sets lead with busy marketing collages (people, text, multiple
 * insets) — a terrible reference that makes the engine render a generic object.
 * This asks Gemini vision to pick the single, isolated, clean product shot from
 * the pool. Cached per SKU. Falls back to the first image on any failure.
 */

const MODEL = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta";
const cache = new Map<string, string>();
const angleCache = new Map<string, string>();

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

// The viewpoint each angle shot wants — used to pick the best-matching supplier
// photo per angle so the four e-commerce shots are genuinely distinct.
const ANGLE_HINT: Record<string, string> = {
  angle_front: "a straight-on FRONT view — the product's main face/surface square to the camera",
  angle_right: "a THREE-QUARTER (about 45°) angled view showing the front and one side together, with depth",
  angle_left: "a SIDE / EDGE PROFILE view — the product seen from the side end-on, showing its thickness and edge",
  angle_back: "the BACK / rear of the product if one is shown (reverse side, outer shell, rear panel, clip, hinge, or back label); otherwise the cleanest single-product photo from a DIFFERENT angle than the straight-on front (e.g. a top-down or opposite side)",
};

/**
 * Pick the supplier photo that best matches a specific angle's viewpoint, so the
 * four e-commerce angles are distinct rather than four copies of one reference.
 * Falls back to the general clean reference when no image matches that viewpoint.
 */
export async function pickAngleReference(
  key: string,
  shotId: string,
  images: string[],
): Promise<string | null> {
  const hint = ANGLE_HINT[shotId];
  if (!hint) return null;
  const pool = images.filter(Boolean).slice(0, 10);
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0];
  const ck = `${key}::${shotId}`;
  const cached = angleCache.get(ck);
  if (cached) return cached;

  try {
    const session = await getSession();
    const apiKey = currentStoreKeys()?.gemini || session.geminiApiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) return pool[0];

    const parts: Part[] = [
      {
        text:
          `From the ${pool.length} candidate product photos below (each labelled with its index), pick the ONE that best shows the product from ${hint}. ` +
          `It must be a clean photo of the SINGLE product only — REJECT collages, lifestyle scenes with people, packaging/pouches, "what's in the box" kit layouts, dimension diagrams, and marketing graphics with text. ` +
          `If NONE matches that exact viewpoint, pick the cleanest single-product photo available. Return strict JSON: {"index": <number>}.`,
      },
    ];
    for (let i = 0; i < pool.length; i++) {
      try {
        const r = await fetch(pool[i], { signal: AbortSignal.timeout(20_000) });
        if (!r.ok) continue;
        const mime = r.headers.get("content-type")?.split(";")[0] || "image/jpeg";
        const b64 = Buffer.from(await r.arrayBuffer()).toString("base64");
        parts.push({ text: `Image ${i}:` });
        parts.push({ inline_data: { mime_type: mime, data: b64 } });
      } catch {
        /* skip */
      }
    }

    const res = await fetch(`${BASE}/models/${MODEL}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    if (!res.ok) return pool[0];
    const body = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
    const m = text.match(/\{[\s\S]*\}/);
    const idx = m ? Number((JSON.parse(m[0]) as { index?: number }).index ?? 0) : 0;
    const chosen = pool[Math.max(0, Math.min(pool.length - 1, Number.isFinite(idx) ? idx : 0))];
    angleCache.set(ck, chosen);
    return chosen;
  } catch {
    return pool[0];
  }
}

export async function pickCleanReference(key: string, images: string[]): Promise<string | null> {
  const pool = images.filter(Boolean).slice(0, 10);
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0];
  const cached = cache.get(key);
  if (cached) return cached;

  try {
    const session = await getSession();
    const apiKey = currentStoreKeys()?.gemini || session.geminiApiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) return pool[0];

    const parts: Part[] = [
      {
        text:
          `Choose the best REFERENCE photo for regenerating a product. Below are ${pool.length} candidate images, each labelled with its index. ` +
          `It MUST be a real, full-colour PHOTOGRAPH of the physical product — showing its true colours, materials and finish. ` +
          `Pick the ONE that shows the SINGLE MAIN product ALONE, fully shown and unfolded/assembled, on a plain or white background: no people, no hands, no multi-image collage, no lifestyle scene. ` +
          `HARD REJECT (never pick these): ` +
          `(a) technical drawings, blueprints, CAD/line illustrations, dimension or measurement diagrams (anything with cm/inch/mm size labels, arrows, crosshairs, or callout lines), spec sheets, and marketing graphics with headline text; ` +
          `(b) packaging pouches, zip-lock bags, retail boxes, and instruction leaflets, manuals or "How to Use" cards; ` +
          `(c) KIT / INCLUSIONS / "what's in the box" flat-lays that show MULTIPLE separate items or accessories laid out together (e.g. the product PLUS its straps, pouch, cable, and manual) — these make the engine render the whole kit instead of the one product. Pick an image of just the ONE main product on its own. ` +
          `Prefer a clean studio product photo. If several qualify, choose the most front-facing, best-lit one that shows the complete single product. ` +
          `Return strict JSON: {"index": <number>}.`,
      },
    ];
    for (let i = 0; i < pool.length; i++) {
      try {
        const r = await fetch(pool[i], { signal: AbortSignal.timeout(20_000) });
        if (!r.ok) continue;
        const mime = r.headers.get("content-type")?.split(";")[0] || "image/jpeg";
        const b64 = Buffer.from(await r.arrayBuffer()).toString("base64");
        parts.push({ text: `Image ${i}:` });
        parts.push({ inline_data: { mime_type: mime, data: b64 } });
      } catch {
        /* skip unfetchable candidate */
      }
    }

    const res = await fetch(`${BASE}/models/${MODEL}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    if (!res.ok) return pool[0];
    const body = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
    const m = text.match(/\{[\s\S]*\}/);
    const idx = m ? Number((JSON.parse(m[0]) as { index?: number }).index ?? 0) : 0;
    const chosen = pool[Math.max(0, Math.min(pool.length - 1, Number.isFinite(idx) ? idx : 0))];
    cache.set(key, chosen);
    return chosen;
  } catch {
    return pool[0];
  }
}
