/**
 * Remove a plain border that the image model sometimes leaves around a full-bleed photograph (a pale strip on
 * the bottom and right of a macro detail shot), then stretch the photo back to the full canvas.
 *
 * Detects a border per side by checking that whole rows or columns, counted in from that edge, are one nearly
 * uniform colour matching that edge's corner. Capped at 15% per side so a genuinely plain photo is never
 * hollowed out. Returns the original bytes untouched when there is no border.
 */
export async function trimUniformBorder(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ bytes: Uint8Array; mimeType: string; trimmed: boolean }> {
  try {
    const sharp = (await import("sharp")).default;
    const { data, info } = await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: W, height: H, channels: C } = info;
    const px = (x: number, y: number, c: number) => data[(y * W + x) * C + c];
    const TOL = 14;
    const near = (x: number, y: number, ref: number[]) =>
      Math.abs(px(x, y, 0) - ref[0]) <= TOL && Math.abs(px(x, y, 1) - ref[1]) <= TOL && Math.abs(px(x, y, 2) - ref[2]) <= TOL;
    const corner = (x: number, y: number) => [px(x, y, 0), px(x, y, 1), px(x, y, 2)];
    const rowUniform = (y: number, ref: number[]) => {
      let ok = 0;
      for (let x = 0; x < W; x += 2) if (near(x, y, ref)) ok++;
      return ok / Math.ceil(W / 2) > 0.97;
    };
    const colUniform = (x: number, ref: number[]) => {
      let ok = 0;
      for (let y = 0; y < H; y += 2) if (near(x, y, ref)) ok++;
      return ok / Math.ceil(H / 2) > 0.97;
    };
    const maxV = Math.floor(H * 0.15);
    const maxH = Math.floor(W * 0.15);
    let top = 0, bottom = 0, left = 0, right = 0;
    const tRef = corner(0, 0), bRef = corner(W - 1, H - 1);
    while (top < maxV && rowUniform(top, tRef)) top++;
    while (bottom < maxV && rowUniform(H - 1 - bottom, bRef)) bottom++;
    while (left < maxH && colUniform(left, tRef)) left++;
    while (right < maxH && colUniform(W - 1 - right, bRef)) right++;
    // Ignore hairline edges (anti-aliasing); act only on a visible frame.
    const MIN = Math.max(6, Math.round(Math.min(W, H) * 0.006));
    if (top < MIN) top = 0;
    if (bottom < MIN) bottom = 0;
    if (left < MIN) left = 0;
    if (right < MIN) right = 0;
    if (!top && !bottom && !left && !right) return { bytes, mimeType, trimmed: false };
    const out = await sharp(Buffer.from(bytes))
      .extract({ left, top, width: W - left - right, height: H - top - bottom })
      .resize(W, H, { fit: "fill" })
      .jpeg({ quality: 92 })
      .toBuffer();
    return { bytes: new Uint8Array(out), mimeType: "image/jpeg", trimmed: true };
  } catch {
    return { bytes, mimeType, trimmed: false };
  }
}
