import { THUMB_PX } from "@/lib/hub/thumb";

/**
 * SERVER ONLY: uses sharp. Kept out of thumb.ts because the hub pages (client code) import thumbUrl from there, and
 * webpack cannot bundle sharp for the browser (that broke the production build).
 */
/** Make a thumbnail from image bytes. Returns null if it cannot (never throws): a thumbnail is optional. */
export async function makeThumb(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const sharp = (await import("sharp")).default;
    const out = await sharp(Buffer.from(bytes))
      .resize(THUMB_PX, THUMB_PX, { fit: "cover" })
      .webp({ quality: 74 })
      .toBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}
