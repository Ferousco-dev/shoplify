import { resolveApiKey } from "@/lib/gemini";

/**
 * Collage guard for single-frame shots (angles, hero, hands, details).
 * The image model sometimes returns a 2x2 grid or a contact sheet of several views when it was asked for ONE
 * picture. A tiny yes/no vision question catches that without judging shape, colour or anything the grader
 * is unreliable at. Fail-open: any error means "not a collage" so a flaky check never blocks a delivery.
 */
const FLASH = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export async function looksLikeCollage(bytes: Uint8Array, mimeType: string, noPerson = false, checkGhost = true, singleUnit = false): Promise<boolean> {
  try {
    const apiKey = await resolveApiKey();
    if (!apiKey) return false;
    const call = () => fetch(`${BASE}/models/${FLASH}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [
          { text: 'Look at this product image. (1) Is it ONE single photograph, or a collage / grid / contact sheet of several separate pictures (panels, tiles, split frames, several different views side by side)? (2) Does it show a person, a hand, a body part, clothing, or a lifestyle scene (anything other than the product on a plain studio backdrop)? (3) Is there a faded, blurred, transparent, mirrored or ghosted extra copy of the product behind or beside the main one (not a genuine second item)? (4) Count the separate sellable units of the main product in the image. A matching pair sold together (two gloves, two shoes, two earbuds) counts as ONE unit; two stacked, overlapping or side-by-side copies of the same item count as TWO. Answer strict JSON: {"collage": true|false, "person_or_scene": true|false, "ghost_copy": true|false, "units": <number>}.' },
          { inline_data: { mime_type: mimeType || "image/jpeg", data: Buffer.from(bytes).toString("base64") } },
        ] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    // One retry: a 429 or 5xx used to make the check silently pass (fail-open) and a collage shipped.
    let res = await call().catch(() => null as unknown as Response);
    if (!res || !res.ok) {
      await new Promise((r) => setTimeout(r, 2500));
      res = await call();
    }
    if (!res.ok) { console.warn(`[collage-check] vision call failed: HTTP ${res.status}`); return false; }
    const body = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) { console.warn(`[collage-check] no JSON in answer: ${text.slice(0, 80)}`); return false; }
    const j = JSON.parse(m[0]) as { collage?: boolean; person_or_scene?: boolean; ghost_copy?: boolean; units?: number };
    return j.collage === true || (noPerson && j.person_or_scene === true) || (checkGhost && j.ghost_copy === true) || (singleUnit && typeof j.units === "number" && j.units >= 2);
  } catch (e) {
    console.warn(`[collage-check] check failed (treated as not a collage): ${(e as Error).message?.slice(0, 120)}`);
    return false;
  }
}

/** Shots that must be one picture. The designed multi-panel shots are excluded on purpose. */
export const SINGLE_FRAME_SHOTS = new Set([
  "angle_front", "angle_right", "angle_left", "angle_back",
  "hero_float", "human_hands", "detail_1", "detail_2", "detail_3",
]);


/** Minimum share of the frame (larger side of the product's bounding box) the product must fill, per shot. */
export const MIN_PRODUCT_FILL: Record<string, number> = {
  human_hands: 0.55,
  human_founder: 0.3,
  human_founder_blue: 0.3,
};

/**
 * How much of the frame the main product fills: the larger side of its bounding box, 0..1. A vision model boxes the
 * product (not the person, hands or scene), so it works on gradients and lifestyle scenes where colour-distance
 * methods fail. Null when it cannot tell (the caller then accepts the image).
 */
export async function productBox(bytes: Uint8Array, mimeType: string): Promise<{ x0: number; y0: number; x1: number; y1: number; fill: number } | null> {
  try {
    const apiKey = await resolveApiKey();
    if (!apiKey) return null;
    const call = () => fetch(`${BASE}/models/${FLASH}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [
          { text: 'Find the main PRODUCT being sold in this image (not the person, hands, bed, furniture or background). Return the tight bounding box around the whole product, normalised 0-1000, as JSON: {"box":[ymin,xmin,ymax,xmax]}.' },
          { inline_data: { mime_type: mimeType || "image/jpeg", data: Buffer.from(bytes).toString("base64") } },
        ] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    let res = await call().catch(() => null as unknown as Response);
    if (!res || !res.ok) { await new Promise((r) => setTimeout(r, 2500)); res = await call(); }
    if (!res.ok) return null;
    const body = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
    const m = text.match(/\[[^\]]+\]/);
    if (!m) return null;
    const [y0, x0, y1, x1] = JSON.parse(m[0]) as number[];
    return { x0: x0 / 1000, y0: y0 / 1000, x1: x1 / 1000, y1: y1 / 1000, fill: Math.max((x1 - x0) / 1000, (y1 - y0) / 1000) };
  } catch {
    return null;
  }
}

export async function productFill(bytes: Uint8Array, mimeType: string): Promise<number | null> {
  return (await productBox(bytes, mimeType))?.fill ?? null;
}
