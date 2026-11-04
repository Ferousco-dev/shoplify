import { config } from "dotenv"; config({ path: ".env.local" });
import { readFileSync, readdirSync } from "fs";
const { normalizeProductShot } = await import("@/lib/hub/normalize");
process.env.ROWS = "/dev/null";
const { fillOf } = await import("./measure-fill.mts");
const B = process.env.BASE!;
for (const prod of readdirSync(B).filter((d) => /^\d-/.test(d))) {
  console.log("== " + prod);
  for (const f of readdirSync(`${B}/${prod}`).filter((f) => /^B-new__angle_.*\.(png|jpg)$/.test(f)).sort()) {
    const buf = readFileSync(`${B}/${prod}/${f}`);
    const mime = f.endsWith("png") ? "image/png" : "image/jpeg";
    const before = await fillOf(buf);
    const n = await normalizeProductShot(new Uint8Array(buf), mime);
    const after = await fillOf(Buffer.from(n.bytes));
    const changed = n.mimeType === "image/png" && n.bytes.length !== buf.length;
    console.log(`  ${f.replace(/\.(png|jpg)$/, "").padEnd(22)} before ${String(before?.max).padStart(3)}% -> after ${String(after?.max).padStart(3)}% (centre ${after?.cx}/${after?.cy})  ${changed ? "" : "[normalizer bailed out, unchanged]"}`);
  }
}
