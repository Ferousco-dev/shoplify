/**
 * Stray-element remover for flat-background product shots.
 *
 * The client's "still having floating elements": on a plain cream product shot the
 * model sometimes leaves a pale smear in the empty background, a ghost of a text
 * label or watermark copied from the supplier photo. It is faint, disconnected from
 * the product and floating in empty space, so neither the framing step (its
 * product threshold is 60; the smear sits far below) nor the grader's "invented
 * elements" check reliably catches it.
 *
 * Method, no model involved:
 *  1. Work on a downscaled copy. The product is the high-contrast mass; mask it out.
 *  2. Model the background LOCALLY (smoothed image over the unmasked pixels). A single
 *     global background colour is not enough: the cream drifts by up to ~40 colour
 *     units across the frame, which swamps a faint smear.
 *  3. Flag pixels that differ from the local background by CHROMA (blue minus red,
 *     noise floor <= 7, a pale-blue smear reads 9-19) or by a large luminance step.
 *  4. Label connected blobs. A blob is "floating" only if it is small (<= 12% of the
 *     product), FAINT (almost none of it is high-contrast, so a real product part is
 *     never touched) and not touching the band around the product (contact shadow).
 *  5. Paint floating blobs out with the background colour around them.
 *
 * Calibrated on the client's own screenshot (11:32 on 4 Oct): the two smear blobs
 * were ~1,000 px each at the right place and nothing else on the image exceeded
 * ~120 px at the chosen threshold.
 *
 * Limits, on purpose: only flat-background product shots (STRAY_CLEAN_SHOTS); a
 * strongly dark/high-contrast stray mark is left for the grader, because telling it
 * from a real product part by pixels alone is not safe.
 */

export const STRAY_CLEAN_SHOTS = new Set(["angle_front", "angle_back", "angle_left", "angle_right"]);

const WORK = 384; // longest side of the analysis copy
const PRODUCT_DEV = 90; // sum |dR|+|dG|+|dB| from the border colour that marks the product
const CHROMA_THRESHOLD = 8; // |(B-R) - local(B-R)|: noise floor was <= 7
const LUMA_THRESHOLD = 40; // sum-abs deviation from the local background: noise floor was ~31
const CLOSE_RADIUS = 2; // px at working size: merges letter fragments into one blob
const MIN_AREA_FRAC = 0.0004; // ignore specks smaller than this share of the image
const KEEP_BAND_FRAC = 0.012; // a blob within this band of the product is its shadow/edge
const MAX_REL_AREA = 0.12; // a floating mark is at most this share of the product's area
const MAX_STRONG_FRAC = 0.15; // ...and at most this share of it may be high-contrast

export type StrayResult = {
  bytes: Uint8Array;
  mimeType: string;
  /** Bounding boxes (original pixels) of the floating elements that were removed. */
  removed: Array<{ x: number; y: number; w: number; h: number }>;
};

export function shouldCleanStray(shotId: string): boolean {
  return STRAY_CLEAN_SHOTS.has(shotId);
}

export async function removeStrayElements(bytes: Uint8Array, sourceMimeType = "image/png"): Promise<StrayResult> {
  const untouched: StrayResult = { bytes, mimeType: sourceMimeType, removed: [] };
  try {
    const sharp = (await import("sharp")).default;
    const meta = await sharp(Buffer.from(bytes)).metadata();
    const W = meta.width ?? 0;
    const H = meta.height ?? 0;
    if (!W || !H) return untouched;

    const scale = Math.min(1, WORK / Math.max(W, H));
    const w = Math.max(16, Math.round(W * scale));
    const h = Math.max(16, Math.round(H * scale));
    const px = await sharp(Buffer.from(bytes)).removeAlpha().resize(w, h, { fit: "fill" }).raw().toBuffer();
    const N = w * h;

    // 1. product mask: high contrast against the border colour, grown a little.
    const bg0 = borderMedian(px, w, h);
    const strong = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const d = Math.abs(px[i * 3] - bg0[0]) + Math.abs(px[i * 3 + 1] - bg0[1]) + Math.abs(px[i * 3 + 2] - bg0[2]);
      if (d > PRODUCT_DEV) strong[i] = 1;
    }
    const prod = dilate(strong, w, h, Math.max(1, Math.round(Math.max(w, h) * 0.006)));

    // 2. local background: box-smoothed colour over the NON-product pixels.
    const R = Math.max(4, Math.round(Math.max(w, h) * 0.06));
    const valid = new Float32Array(N);
    for (let i = 0; i < N; i++) valid[i] = prod[i] ? 0 : 1;
    const den = boxSum(valid, w, h, R);
    const local: Float32Array[] = [];
    for (let k = 0; k < 3; k++) {
      const ch = new Float32Array(N);
      for (let i = 0; i < N; i++) ch[i] = px[i * 3 + k] * valid[i];
      const num = boxSum(ch, w, h, R);
      const out = new Float32Array(N);
      for (let i = 0; i < N; i++) out[i] = den[i] > 0.5 ? num[i] / den[i] : bg0[k];
      local.push(out);
    }

    // 3. deviation mask over non-product pixels.
    const dev = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (prod[i]) continue;
      const dr = px[i * 3] - local[0][i];
      const dg = px[i * 3 + 1] - local[1][i];
      const db = px[i * 3 + 2] - local[2][i];
      const chroma = Math.abs(db - dr);
      if (chroma > CHROMA_THRESHOLD || Math.abs(dr) + Math.abs(dg) + Math.abs(db) > LUMA_THRESHOLD) dev[i] = 1;
    }

    // 4. blobs of (product ∪ deviation), merged across small gaps.
    const union = new Uint8Array(N);
    for (let i = 0; i < N; i++) union[i] = prod[i] || dev[i] ? 1 : 0;
    const closed = dilate(union, w, h, CLOSE_RADIUS);
    const label = new Int32Array(N);
    type Comp = { area: number; strong: number; x0: number; y0: number; x1: number; y1: number };
    const comps: Comp[] = [];
    const stack = new Int32Array(N);
    for (let start = 0; start < N; start++) {
      if (!closed[start] || label[start]) continue;
      const id = comps.length + 1;
      let sp = 0;
      stack[sp++] = start;
      label[start] = id;
      const c: Comp = { area: 0, strong: 0, x0: w, y0: h, x1: 0, y1: 0 };
      while (sp) {
        const p = stack[--sp];
        const x = p % w;
        const y = (p / w) | 0;
        c.area++;
        if (strong[p]) c.strong++;
        if (x < c.x0) c.x0 = x;
        if (x > c.x1) c.x1 = x;
        if (y < c.y0) c.y0 = y;
        if (y > c.y1) c.y1 = y;
        if (x > 0 && closed[p - 1] && !label[p - 1]) { label[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && closed[p + 1] && !label[p + 1]) { label[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && closed[p - w] && !label[p - w]) { label[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && closed[p + w] && !label[p + w]) { label[p + w] = id; stack[sp++] = p + w; }
      }
      comps.push(c);
    }
    if (comps.length < 2) return untouched;

    // The product is the blob with the most high-contrast pixels.
    let mainIdx = 0;
    comps.forEach((c, i) => { if (c.strong > comps[mainIdx].strong) mainIdx = i; });
    const mainId = mainIdx + 1;
    const main = comps[mainIdx];
    if (main.strong < N * 0.01) return untouched; // no clear product: do nothing

    const mainMask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (label[i] === mainId) mainMask[i] = 1;
    const band = dilate(mainMask, w, h, Math.max(2, Math.round(Math.max(w, h) * KEEP_BAND_FRAC)));
    const touchesBand = new Uint8Array(comps.length + 1);
    for (let i = 0; i < N; i++) if (label[i] && band[i]) touchesBand[label[i]] = 1;

    const minArea = Math.max(6, Math.round(N * MIN_AREA_FRAC));
    const strays: number[] = [];
    comps.forEach((c, i) => {
      if (i === mainIdx || c.area < minArea) return;
      if (touchesBand[i + 1]) return; // contact shadow / soft edge of the product
      if (c.area > main.area * MAX_REL_AREA) return; // too big to be a stray mark
      if (c.strong > c.area * MAX_STRONG_FRAC) return; // high-contrast: could be a real product part
      strays.push(i + 1);
    });
    if (process.env.STRAY_DEBUG) {
      console.log("[stray] main", mainId, "area", main.area, "strong", main.strong, "| comps:", comps.map((c, i) => `${i + 1}:a${c.area}/s${c.strong}@${c.x0},${c.y0}-${c.x1},${c.y1}`).join(" "), "| strays", strays);
    }
    if (!strays.length) return untouched;

    // 5. paint the strays out at FULL resolution.
    const strayIds = new Set(strays);
    const smallMask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (strayIds.has(label[i])) smallMask[i] = 1;
    const grown = dilate(smallMask, w, h, 5);
    // sharp may return the mask with more than one channel after resize/blur; read it by
    // its real stride, one value per pixel (indexing it as if it were 1-channel scrambled
    // the lower half of the image in the first version of this function).
    const m = await sharp(Buffer.from(grown.map((v) => (v ? 255 : 0))), { raw: { width: w, height: h, channels: 1 } })
      .resize(W, H, { fit: "fill", kernel: "nearest" })
      .blur(1.2)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const maskFull = Buffer.alloc(W * H);
    for (let i = 0; i < W * H; i++) maskFull[i] = m.data[i * m.info.channels];

    const full = await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = Buffer.from(full.data);
    const ch = full.info.channels;
    const fill = ringFill(full.data, W, H, ch, maskFull);
    for (let i = 0; i < W * H; i++) {
      const a = maskFull[i] / 255;
      if (a <= 0) continue;
      for (let k = 0; k < 3; k++) out[i * ch + k] = Math.round(out[i * ch + k] * (1 - a) + fill[k] * a);
    }

    const png = await sharp(out, { raw: { width: W, height: H, channels: ch } }).png().toBuffer();
    const removed = strays.map((id) => {
      const c = comps[id - 1];
      return { x: Math.round(c.x0 / scale), y: Math.round(c.y0 / scale), w: Math.round((c.x1 - c.x0 + 1) / scale), h: Math.round((c.y1 - c.y0 + 1) / scale) };
    });
    return { bytes: new Uint8Array(png), mimeType: "image/png", removed };
  } catch {
    return untouched; // a cleaner that breaks must never lose the image
  }
}

function borderMedian(d: Buffer, w: number, h: number): [number, number, number] {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const push = (x: number, y: number) => { const i = (y * w + x) * 3; rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]); };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  const med = (a: number[]) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; };
  return [med(rs), med(gs), med(bs)];
}

/** Square dilation by radius r (r <= 0 returns a copy). */
function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m.slice();
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx >= 0 && xx < w) tmp[y * w + xx] = 1; }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!tmp[y * w + x]) continue;
      for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy >= 0 && yy < h) out[yy * w + x] = 1; }
    }
  }
  return out;
}

/** Box SUM over a (2r+1) window, edge-clamped, via separable running sums. */
function boxSum(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Median colour of untouched pixels in a thin ring just outside the mask. */
function ringFill(data: Buffer, W: number, H: number, ch: number, mask: Buffer): [number, number, number] {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const step = Math.max(1, Math.floor(Math.max(W, H) / 400));
  for (let y = 1; y < H - 1; y += step) {
    for (let x = 1; x < W - 1; x += step) {
      const i = y * W + x;
      if (mask[i] > 8) continue; // inside the stray
      let near = false;
      for (const [dx, dy] of [[14, 0], [-14, 0], [0, 14], [0, -14]]) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < W && yy >= 0 && yy < H && mask[yy * W + xx] > 200) { near = true; break; }
      }
      if (!near) continue;
      rs.push(data[i * ch]); gs.push(data[i * ch + 1]); bs.push(data[i * ch + 2]);
    }
  }
  const med = (a: number[]) => (a.length ? (a.sort((p, q) => p - q), a[Math.floor(a.length / 2)]) : 245);
  return [med(rs), med(gs), med(bs)];
}
