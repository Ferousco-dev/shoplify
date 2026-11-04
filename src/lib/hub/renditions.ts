import { RESOLUTION_SPECS } from "@/lib/hub/constants";
import { getHubStorage } from "@/lib/hub/storage";

/**
 * Multi-resolution export on approval — Shopify (2048²) + Meta ad formats
 * (feed 1080², story 1080×1920, landscape 1200×628).
 *
 * Uses sharp when it's installed (cover-fit + centre crop to each aspect). If
 * sharp isn't present the export is skipped gracefully — the full-resolution
 * approved image still pushes to Shopify; only the Meta ad renditions wait
 * until `npm install sharp` is run.
 */

type SharpInstance = {
  metadata: () => Promise<{ width?: number; height?: number; format?: string }>;
  rotate: () => SharpInstance;
  flatten: (opts: { background: string }) => SharpInstance;
  resize: (w: number, h: number, opts: { fit: "cover"; position: "centre" }) => SharpInstance;
  jpeg: (opts: { quality: number }) => SharpInstance;
  toBuffer: () => Promise<Buffer>;
};
type Sharp = (input: Buffer | Uint8Array) => SharpInstance;

function loadSharp(): Sharp | null {
  try {
    // Indirect require so the bundler doesn't hard-resolve an optional dep.
    const req = eval("require") as NodeRequire;
    return req("sharp") as unknown as Sharp;
  } catch {
    return null;
  }
}

/**
 * Re-encode a PNG as JPEG for storage.
 *
 * normalizeProductShot (and the code compositor, when it runs) emit PNG, so the
 * four studio angle shots were stored as PNG while every other slot was JPEG:
 * inconsistent, and for a 2048px photograph several times the size for no
 * visible gain, on every product. Flattened over white first, because PNG can
 * carry alpha and JPEG cannot, and a transparent product shot would otherwise
 * come out on a black field.
 *
 * Returns the input untouched when sharp is unavailable or the encode fails.
 * A larger file is a much smaller problem than a lost image.
 */
export async function toJpeg(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (!mimeType.includes("png")) return { bytes, mimeType };
  const sharp = loadSharp();
  if (!sharp) return { bytes, mimeType };
  try {
    const buf = await sharp(bytes).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
    return { bytes: new Uint8Array(buf), mimeType: "image/jpeg" };
  } catch {
    return { bytes, mimeType };
  }
}

export type Rendition = { key: string; label: string; width: number; height: number; url: string };

export async function exportRenditions(opts: {
  storeId: string;
  sku: string;
  baseName: string;
  bytes: Uint8Array;
}): Promise<{ renditions: Rendition[]; skipped: boolean }> {
  const sharp = loadSharp();
  if (!sharp) return { renditions: [], skipped: true };

  // Validate the source ONCE. A dead/expired image URL yields non-image bytes
  // (e.g. an HTML error page), which sharp rejects with "unsupported image
  // format" — fail fast with one clear log instead of the same error 5×.
  try {
    await sharp(opts.bytes).metadata();
  } catch (e) {
    console.error(
      `[hub-renditions] source image unreadable for ${opts.baseName} (not a valid image): ${(e as Error).message}`,
    );
    return { renditions: [], skipped: false };
  }

  const storage = await getHubStorage(opts.storeId);
  const out: Rendition[] = [];
  for (const spec of RESOLUTION_SPECS) {
    try {
      const buf = await sharp(opts.bytes)
        // Honour EXIF orientation, then composite over white — JPEG has no
        // alpha, so a transparent product shot would otherwise flatten to BLACK
        // (an ugly black box in Meta feed/story ads).
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize(spec.width, spec.height, { fit: "cover", position: "centre" })
        .jpeg({ quality: 90 })
        .toBuffer();
      const saved = await storage.save({
        sku: opts.sku,
        folder: "Approved",
        filename: `${opts.baseName}-${spec.key}-${spec.width}x${spec.height}.jpg`,
        bytes: new Uint8Array(buf),
        mimeType: "image/jpeg",
      });
      out.push({ key: spec.key, label: spec.label, width: spec.width, height: spec.height, url: saved.url });
    } catch (e) {
      console.error(`[hub-renditions] ${spec.key} failed:`, (e as Error).message);
    }
  }
  return { renditions: out, skipped: false };
}
