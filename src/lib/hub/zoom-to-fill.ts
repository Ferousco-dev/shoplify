/**
 * Zoom a photo in on the product until it fills a target share of the frame.
 *
 * Prompting for "make the product larger" fights "true size relative to the hands" and often fails (a palm-sized
 * TENS unit stayed at 43% of a hands shot after two re-renders). Cropping closer keeps every proportion exactly as
 * drawn and cannot fail. The crop is a square window centred on the product's bounding box (clamped inside the
 * image) and scaled back to the original size.
 */
export async function zoomToFill(
  bytes: Uint8Array,
  mimeType: string,
  box: { x0: number; y0: number; x1: number; y1: number }, // normalised 0..1
  target: number,
): Promise<{ bytes: Uint8Array; mimeType: string; zoomed: boolean }> {
  try {
    const sharp = (await import("sharp")).default;
    const meta = await sharp(Buffer.from(bytes)).metadata();
    const W = meta.width ?? 0, H = meta.height ?? 0;
    if (!W || !H) return { bytes, mimeType, zoomed: false };
    const bw = (box.x1 - box.x0) * W, bh = (box.y1 - box.y0) * H;
    const prod = Math.max(bw, bh);
    const side = Math.round(Math.max(prod * 1.08, prod / target)); // product fills `target`, never cropped into
    if (side >= Math.min(W, H) * 0.97) return { bytes, mimeType, zoomed: false }; // nothing to zoom
    const cx = ((box.x0 + box.x1) / 2) * W, cy = ((box.y0 + box.y1) / 2) * H;
    const left = Math.max(0, Math.min(W - side, Math.round(cx - side / 2)));
    const top = Math.max(0, Math.min(H - side, Math.round(cy - side / 2)));
    const out = await sharp(Buffer.from(bytes))
      .extract({ left, top, width: side, height: side })
      .resize(Math.max(W, H), Math.max(W, H), { fit: "fill", kernel: "lanczos3" })
      .jpeg({ quality: 93 })
      .toBuffer();
    return { bytes: new Uint8Array(out), mimeType: "image/jpeg", zoomed: true };
  } catch {
    return { bytes, mimeType, zoomed: false };
  }
}
