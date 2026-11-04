/**
 * Thumbnails: the grid shows a small copy, full size loads only on click or download.
 *
 * The grid used to load every image at full 2K size on every page view and poll, which is what exhausted the
 * Supabase egress quota. A 480px WebP is about 20-40 KB against 1-3 MB for the original (roughly 50x less).
 *
 * The thumbnail lives next to the original under `Generated/thumbs/<same name>.webp`, so its URL is derived
 * from the original's URL with no database column. Pure string functions, safe to import from client code.
 */
export function thumbUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  // Only Supabase "Generated" images have thumbnails (Drive and older images do not; the <img> falls back).
  const m = url.match(/^(.*\/Generated\/)([^/?]+)\.[a-z0-9]+(\?.*)?$/i);
  if (!m) return url;
  return `${m[1]}thumbs/${m[2]}.webp${m[3] ?? ""}`;
}

/** The thumbnail's storage filename (inside the Generated folder) for a given original filename. */
export function thumbFilename(filename: string): string {
  return `thumbs/${filename.replace(/\.[a-z0-9]+$/i, "")}.webp`;
}

export const THUMB_PX = 480;
