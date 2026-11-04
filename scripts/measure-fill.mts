// Measures how much of the canvas the product fills (larger bbox side / canvas) for angle images listed in ROWS.
import { readFileSync } from "fs"; import sharp from "sharp";
const rows = readFileSync(process.env.ROWS!, "utf8").split("\n").filter(Boolean).map((l) => { const [sku, module, cv, version, url] = l.split("|"); return { sku, module, cv, version: +version, url }; });
const latest = new Map<string, any>(); for (const r of rows) { const k = r.sku + "|" + r.module + "|" + r.cv; if (!latest.has(k) || r.version > latest.get(k).version) latest.set(k, r); }
export async function fillOf(buf: Buffer) {
  const { data, info } = await sharp(buf).resize(512, 512, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const px: number[][] = [[], [], []];
  for (let x = 0; x < w; x++) for (const y of [0, 1, h - 2, h - 1]) for (let c = 0; c < 3; c++) px[c].push(data[(y * w + x) * 3 + c]);
  for (let y = 0; y < h; y++) for (const x of [0, 1, w - 2, w - 1]) for (let c = 0; c < 3; c++) px[c].push(data[(y * w + x) * 3 + c]);
  const bg = px.map((a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; });
  const col = new Int32Array(w), row = new Int32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 60) { col[x]++; row[y]++; } }
  const cm = Math.max(3, Math.floor(h * 0.02)), rm = Math.max(3, Math.floor(w * 0.02));
  let x0 = -1, x1 = -1, y0 = -1, y1 = -1;
  for (let x = 0; x < w; x++) if (col[x] > cm) { if (x0 < 0) x0 = x; x1 = x; }
  for (let y = 0; y < h; y++) if (row[y] > rm) { if (y0 < 0) y0 = y; y1 = y; }
  if (x0 < 0) return null;
  const bw = (x1 - x0 + 1) / w, bh = (y1 - y0 + 1) / h;
  return { w: Math.round(bw * 100), h: Math.round(bh * 100), max: Math.round(Math.max(bw, bh) * 100), cx: Math.round(((x0 + x1) / 2 / w) * 100), cy: Math.round(((y0 + y1) / 2 / h) * 100) };
}
if (process.argv[1]?.endsWith("measure-fill.mts")) {
  const out: Record<string, string[]> = {};
  for (const r of [...latest.values()].filter((r) => r.module.startsWith("angle_")).sort((a, b) => (a.sku + a.module).localeCompare(b.sku + b.module))) {
    try { const f = await fillOf(Buffer.from(await (await fetch(r.url, { signal: AbortSignal.timeout(30000) })).arrayBuffer())); (out[r.sku] ??= []).push(r.module.replace("angle_", "").padEnd(6) + (f ? ` fills ${String(f.max).padStart(3)}% (w${f.w}% h${f.h}%), centre ${f.cx}/${f.cy}` : " no product found")); }
    catch (e: any) { (out[r.sku] ??= []).push(r.module + " ERR " + e.message.slice(0, 40)); }
  }
  for (const [sku, l] of Object.entries(out)) { console.log("== product " + sku); l.forEach((x) => console.log("   " + x)); }
}
