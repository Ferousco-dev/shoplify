/**
 * Pipeline harness: runs the REAL generation code (prompt guards, collage/ghost checks, border trim, thumbnails)
 * for one product WITHOUT the Supabase REST API, reading the product straight from Postgres (DATABASE_URL).
 * Compares the old behaviour (A, before the ghost fix) with the current code (B) on the same reference photo.
 *
 *   PRODUCT_ID=<uuid> OUT=<dir> [SHOTS=a,b,c] npx tsx scripts/pipeline-harness.mts
 */
import { config } from "dotenv"; config({ path: ".env.local" });
import { spawnSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync, statSync } from "fs";
import sharp from "sharp";

const PRODUCT_ID = process.env.PRODUCT_ID!;
const OUT = process.env.OUT!;
const SHOTS = (process.env.SHOTS ?? "angle_front,angle_right,angle_left,angle_back,hero_float,human_hands,detail_1,detail_2").split(",");
mkdirSync(OUT, { recursive: true });

let U = process.env.DATABASE_URL_SYNC || process.env.DATABASE_URL || "";
U = U.replace("postgresql+psycopg2:", "postgresql:").replace("postgresql+asyncpg:", "postgresql:");
const q = spawnSync("/opt/homebrew/bin/psql", [U, "-t", "-A", "-c", `select row_to_json(p) from (select id,title,sku,attributes from products where id='${PRODUCT_ID}') p`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const product = JSON.parse(q.stdout.trim());
const sup = product.attributes?.supplier ?? {};
const images: string[] = (sup.images ?? []).filter(Boolean);
const { amazonDimensions } = await import("@/lib/hub/supplier-parse");
let d = sup.dimensions ?? {};
if (!(d.length_cm || d.width_cm || d.height_cm) && Array.isArray(sup.amazon?.attributes)) d = amazonDimensions(sup.amazon.attributes); // recovered size
const specs: Record<string, string> = {
  "Airtable.weight": d.weight_g ? `${d.weight_g} g` : "", "Airtable.height": d.height_cm ? `${d.height_cm} cm` : "",
  "Airtable.width": d.width_cm ? `${d.width_cm} cm` : "", "Airtable.length": d.length_cm ? `${d.length_cm} cm` : "",
  "Airtable.accent_colour": "#FFC1D6",
};
const fill = (t: string) => t.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, k) => specs[k] ?? "");

const { generateHubImage } = await import("@/lib/hub/engines");
const { pickCleanReference } = await import("@/lib/hub/pick-reference");
const { fastGuards, soloAngle } = await import("@/lib/hub/queue");
const { looksLikeCollage, productFill } = await import("@/lib/hub/collage-check");
const { trueSizeLine } = await import("@/lib/hub/buyer-copy");
const { trimUniformBorder } = await import("@/lib/hub/trim-border");
const { makeThumb } = await import("@/lib/hub/thumb-server");
const prompts = JSON.parse(readFileSync("src/lib/hub/buyer-prompts.json", "utf8"));

const ref = (await pickCleanReference(product.sku ?? product.id, images)) ?? images[0];
console.log(`PRODUCT ${String(product.title).slice(0, 60)} | ${images.length} photos | dims ${JSON.stringify(d).slice(0, 80)}`);
console.log(`REFERENCE chosen: ${ref}`);
writeFileSync(`${OUT}/_reference.jpg`, Buffer.from(await (await fetch(ref)).arrayBuffer()));

// A = old behaviour: the earlier guards, the client's raw wording, no engine checks.
const oldGuards = "[Text in the reference photos belongs to the supplier and is not part of the product: never reproduce Chinese or other non-English characters. If a reference photo shows a person, a hand, packaging or a scene, copy ONLY the product itself. Show exactly ONE copy of the product: no duplicate, no smaller copy behind it, no ghost or repeated copy.]\n\n";
type Job = { variant: "A-old" | "B-new"; shot: string };
const jobs: Job[] = SHOTS.flatMap((shot) => (["A-old", "B-new"] as const).map((variant) => ({ variant, shot })));

async function run(j: Job) {
  const raw = fill(prompts[j.shot]);
  const prompt = j.variant === "A-old" ? oldGuards + raw : fastGuards(j.shot, undefined) + trueSizeLine(specs, j.shot) + (j.shot.startsWith("angle_") ? soloAngle(raw) : raw);
  const t0 = Date.now();
  try {
    let img: any = await generateHubImage({
      prompt, referenceImageUrls: [ref], aspectRatio: "1:1", n: 1, bare: true, inlineScreen: false,
      ...(j.variant === "B-new" ? { shotId: j.shot } : {}),
    });
    if (j.variant === "B-new" && j.shot.startsWith("detail_")) { const t = await trimUniformBorder(img.bytes, img.mimeType); if (t.trimmed) img = { ...img, bytes: t.bytes, mimeType: t.mimeType }; }
    const ext = img.mimeType.includes("jpeg") ? "jpg" : "png";
    const file = `${OUT}/${j.variant}__${j.shot}.${ext}`;
    writeFileSync(file, img.bytes);
    const noPerson = j.shot.startsWith("angle_") || j.shot === "hero_float";
    const judged = await looksLikeCollage(new Uint8Array(img.bytes), img.mimeType, noPerson, j.shot !== "human_hands");
    const th = await makeThumb(new Uint8Array(img.bytes));
    const fillV = await productFill(new Uint8Array(img.bytes), img.mimeType);
    return { ...j, ok: true, secs: Math.round((Date.now() - t0) / 1000), bytes: img.bytes.length, thumbBytes: th?.length ?? 0, flagged: judged, fill: fillV, file };
  } catch (e) { return { ...j, ok: false, secs: Math.round((Date.now() - t0) / 1000), err: String((e as Error).message).slice(0, 90), bytes: 0, thumbBytes: 0, flagged: false, file: "" }; }
}
const results: any[] = []; let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => { for (;;) { const i = next++; if (i >= jobs.length) return; results.push(await run(jobs[i])); } }));
writeFileSync(`${OUT}/_results.json`, JSON.stringify(results, null, 1));

// contact sheet: row A (old) over row B (new), columns = shots
const W = 360; const tiles: any[] = [];
for (const [r, variant] of (["A-old", "B-new"] as const).entries()) for (const [c, shot] of SHOTS.entries()) {
  const res = results.find((x) => x.variant === variant && x.shot === shot);
  if (!res?.file) continue;
  const label = `${variant} ${shot}${res.flagged ? "  [FLAGGED]" : ""}`;
  tiles.push({ input: await sharp(res.file).resize(W, W, { fit: "cover" }).composite([{ input: Buffer.from(`<svg width="${W}" height="24"><rect width="${W}" height="24" fill="${res.flagged ? "#a00" : "#222"}" opacity="0.8"/><text x="6" y="17" font-size="14" fill="white" font-family="Arial">${label}</text></svg>`), top: 0, left: 0 }]).jpeg().toBuffer(), left: c * W, top: r * W });
}
await sharp({ create: { width: SHOTS.length * W, height: 2 * W, channels: 3, background: "#fff" } }).composite(tiles).jpeg({ quality: 72 }).toFile(`${OUT}/_AB-sheet.jpg`);

const sum = (v: string, f: (x: any) => number) => results.filter((x) => x.variant === v && x.ok).reduce((a, x) => a + f(x), 0);
for (const v of ["A-old", "B-new"]) {
  const rs = results.filter((x) => x.variant === v);
  const fills = rs.filter((x) => x.fill != null).map((x) => `${x.shot.replace("human_","").replace("_float","")} ${Math.round(x.fill * 100)}%`).join(", ");
  console.log(`  product fills the frame: ${fills}`);
  console.log(`${v}: ${rs.filter((x) => x.ok).length}/${rs.length} generated | flagged by judge (collage/ghost/person): ${rs.filter((x) => x.flagged).length} | avg ${Math.round(sum(v, (x) => x.secs) / Math.max(1, rs.filter((x) => x.ok).length))}s | originals ${(sum(v, (x) => x.bytes) / 1048576).toFixed(1)} MB -> thumbnails ${(sum(v, (x) => x.thumbBytes) / 1048576).toFixed(2)} MB`);
}
for (const x of results.filter((x) => !x.ok)) console.log("ERROR", x.variant, x.shot, x.err);
