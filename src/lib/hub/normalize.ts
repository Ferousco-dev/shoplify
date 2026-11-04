/**
 * Framing normaliser for the pure-product "ecommerce" shots (the four angles).
 *
 * Nano Banana won't reliably hit "dead-center, 62% of canvas, identical across
 * all four rotations" from prompt text alone, and each angle is generated
 * independently so they drift in size/position. This fixes it in code: detect
 * the product's bounding box against the flat studio background, then re-place
 * it dead-center on a clean canvas at a fixed target size with equal margins —
 * so all four angles match exactly (buyer feedback #1/#2).
 */

// Shots that must be a uniform, centered ecommerce set.
export const NORMALIZE_SHOTS = new Set(["angle_front", "angle_back", "angle_left", "angle_right"]);

export function shouldNormalize(shotId: string): boolean {
  return NORMALIZE_SHOTS.has(shotId);
}

const TARGET_FRACTION = 0.72; // product's larger dimension fills 72% of the canvas
const BG_THRESHOLD = 60; // colour distance (sum of |ΔR|+|ΔG|+|ΔB|) from bg = product

export async function normalizeProductShot(
  bytes: Uint8Array,
  sourceMimeType = "image/png",
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  // On any bail-out the ORIGINAL bytes go back with their ORIGINAL mime type.
  // Stamping image/png on untouched jpeg bytes sent them through the png-to-
  // jpeg re-encode downstream: a needless second lossy compression.
  try {
    const sharp = (await import("sharp")).default;
    const src = sharp(Buffer.from(bytes));
    const meta = await src.metadata();
    const W = meta.width ?? 0;
    const H = meta.height ?? 0;
    if (!W || !H) return { bytes, mimeType: sourceMimeType };

    // Read raw RGB (drop alpha) to find the product's bounding box.
    const { data, info } = await sharp(Buffer.from(bytes))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const ch = info.channels; // 3
    const w = info.width;
    const h = info.height;

    // Background = median colour of a border ring (robust to a subtle vignette
    // and to the product touching an edge).
    const bg = borderMedian(data, w, h, ch);

    // Count foreground pixels per column/row, then take the bbox as the span
    // where a column/row has a real amount of product — this ignores sparse
    // vignette/noise pixels that a naive per-pixel min/max would latch onto.
    const colFg = new Int32Array(w);
    const rowFg = new Int32Array(h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * ch;
        const d =
          Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
        if (d > BG_THRESHOLD) {
          colFg[x]++;
          rowFg[y]++;
        }
      }
    }
    const colMin = Math.max(3, Math.floor(h * 0.02));
    const rowMin = Math.max(3, Math.floor(w * 0.02));
    let minX = -1, maxX = -1, minY = -1, maxY = -1;
    for (let x = 0; x < w; x++) if (colFg[x] > colMin) { if (minX < 0) minX = x; maxX = x; }
    for (let y = 0; y < h; y++) if (rowFg[y] > rowMin) { if (minY < 0) minY = y; maxY = y; }

    if (minX < 0 || maxX < 0 || minY < 0 || maxY < 0) {
      return { bytes, mimeType: sourceMimeType };
    }

    // Center a SQUARE crop window on the product so it fills TARGET_FRACTION of
    // the frame, then scale that crop to the output. We crop from the ORIGINAL
    // image (continuous background) and pad with the border colour only where the
    // window runs off-canvas — so there is NO paste seam / "box" around the
    // product (the earlier crop-onto-a-flat-canvas approach left a visible box).
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const D = Math.max(maxX - minX + 1, maxY - minY + 1);
    const side = Math.round(D / TARGET_FRACTION);
    const left = Math.round(cx - side / 2);
    const top = Math.round(cy - side / 2);

    const padLeft = Math.max(0, -left);
    const padTop = Math.max(0, -top);
    const padRight = Math.max(0, left + side - W);
    const padBottom = Math.max(0, top + side - H);

    let img = sharp(Buffer.from(bytes));
    if (padLeft || padTop || padRight || padBottom) {
      img = sharp(
        await img
          .extend({
            top: padTop,
            bottom: padBottom,
            left: padLeft,
            right: padRight,
            background: { r: bg[0], g: bg[1], b: bg[2] },
          })
          .toBuffer(),
      );
    }

    const outSize = Math.max(W, H);
    const out = await img
      .extract({ left: left + padLeft, top: top + padTop, width: side, height: side })
      .resize(outSize, outSize, { fit: "fill" })
      .png()
      .toBuffer();

    return { bytes: new Uint8Array(out), mimeType: "image/png" };
  } catch {
    // Any failure — return the original untouched.
    return { bytes, mimeType: sourceMimeType };
  }
}

/** Median colour of a 1px border ring — robust to a vignette and edge content. */
function borderMedian(data: Buffer, w: number, h: number, ch: number): [number, number, number] {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const push = (x: number, y: number) => {
    const i = (y * w + x) * ch;
    rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
  };
  const step = Math.max(1, Math.floor(w / 256));
  for (let x = 0; x < w; x += step) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y += step) { push(0, y); push(w - 1, y); }
  const med = (a: number[]) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; };
  return [med(rs), med(gs), med(bs)];
}
