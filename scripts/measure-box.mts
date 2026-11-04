// Product size in frame via vision bounding box (works on gradients and lifestyle scenes, unlike the colour-distance method).
import { config } from "dotenv"; config({ path: ".env.local" });
import { readFileSync, readdirSync } from "fs";
const { resolveApiKey } = await import("@/lib/gemini");
const key = await resolveApiKey();
export async function productBox(bytes: Buffer, mime: string) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(40000),
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: 'Find the main PRODUCT being sold in this image (not the person, hands, bed or background). Return the tight bounding box around the whole product, normalised 0-1000, as JSON: {"box":[ymin,xmin,ymax,xmax]}.' }, { inline_data: { mime_type: mime, data: bytes.toString("base64") } }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }),
  });
  const j: any = await res.json();
  const t = j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") ?? "";
  const m = t.match(/\[[^\]]+\]/); if (!m) return null;
  const [y0, x0, y1, x1] = JSON.parse(m[0]);
  const w = (x1 - x0) / 1000, h = (y1 - y0) / 1000;
  return { w: Math.round(w * 100), h: Math.round(h * 100), max: Math.round(Math.max(w, h) * 100), area: Math.round(w * h * 100) };
}
if (process.argv[1]?.endsWith("measure-box.mts")) {
  for (const dir of process.env.DIRS!.split(",")) {
    console.log("== " + dir.split("/").pop());
    const files = readdirSync(dir).filter((f) => /^(A-old|B-new|C-chained)__.*\.(png|jpg)$/.test(f)).sort();
    const rows: string[] = [];
    for (const f of files) {
      const b = await productBox(readFileSync(`${dir}/${f}`), f.endsWith("png") ? "image/png" : "image/jpeg");
      rows.push(`${f.replace(/\.(png|jpg)$/, "").padEnd(30)} ${b ? `box ${String(b.w).padStart(3)}% x ${String(b.h).padStart(3)}%  (larger side ${String(b.max).padStart(3)}%, area ${String(b.area).padStart(3)}%)` : "no box"}`);
    }
    console.log(rows.join("\n"));
  }
}
