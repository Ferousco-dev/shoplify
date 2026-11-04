/**
 * Download a product's latest approved-or-not image set to a folder.
 *
 *   npm run download:set -- <productId> [outDir]
 *
 * Names files by the spec's slot convention ({sku}_{NN}_{slot}.ext) so the
 * folder reads in gallery order, and writes a report.txt alongside carrying the
 * QA verdict for each shot — the score, whether it passed, and what the grader
 * objected to. The point is that a human can look at the folder and the report
 * together and see WHY a shot was held, rather than just that it is missing.
 */
import { config as loadEnv } from "dotenv";
import fs from "node:fs";
import path from "node:path";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const PRODUCT = process.argv[2];
const OUT = process.argv[3] || path.join(process.env.HOME ?? ".", "Downloads", "alivio-image-set");

async function main() {
  if (!PRODUCT) throw new Error("usage: npm run download:set -- <productId> [outDir]");

  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const { slotFor, slotFilename } = await import("@/lib/hub/slots");

  const { data: product } = await supabaseAdmin
    .from("products").select("id, sku, title").eq("id", PRODUCT).single();

  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, colour_variant, image_url, version, qa, qa_score, qa_pass, created_at")
    .eq("product_id", PRODUCT)
    .eq("status", "done")
    .not("image_url", "is", null)
    .order("created_at", { ascending: true });

  // Latest version per slot: a regenerated shot supersedes the one it replaced,
  // and downloading both would put two files in the same gallery position.
  type Job = NonNullable<typeof jobs>[number];
  const latest = new Map<string, Job>();
  for (const j of jobs ?? []) {
    const slot = slotFor(j.module as string, j.colour_variant as string | null);
    if (!slot) continue;
    const key = String(slot.nn);
    const prev = latest.get(key);
    if (!prev || ((j.version as number) ?? 1) >= ((prev.version as number) ?? 1)) latest.set(key, j);
  }

  fs.mkdirSync(OUT, { recursive: true });
  const lines: string[] = [
    `${product?.title ?? PRODUCT}`,
    `SKU ${product?.sku ?? "(none)"}`,
    `${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    "",
    "slot  shot                 QA    verdict",
    "----  -------------------  ----  -------------------------------------------",
  ];

  let saved = 0;
  let held = 0;
  const ordered = [...latest.values()].sort((a, b) => {
    const sa = slotFor(a.module as string, a.colour_variant as string | null)!.nn;
    const sb = slotFor(b.module as string, b.colour_variant as string | null)!.nn;
    return sa - sb;
  });

  for (const j of ordered) {
    const slot = slotFor(j.module as string, j.colour_variant as string | null)!;
    const url = j.image_url as string;
    const ext = /\.png($|\?)/i.test(url) ? "png" : "jpg";
    const name = slotFilename({
      sku: product?.sku as string | null,
      productId: PRODUCT,
      shotId: j.module as string,
      colourVariant: j.colour_variant as string | null,
      version: j.version as number | null,
      ext,
    });

    const pass = j.qa_pass as boolean | null;
    const score = j.qa_score as number | null;
    const qa = j.qa as { problems?: string[]; summary?: string; defect?: string } | null;
    // Ungraded is not the same as passed, and must not look like it in the
    // folder. A shot with no verdict has not been cleared by anything, so it is
    // marked for a person exactly as a failure is.
    const cleared = pass === true;
    if (!cleared) held++;

    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // A held shot is still written, prefixed, so it can be looked at rather
      // than merely counted. Seeing the bad image is how you judge the fix.
      const prefix = cleared ? "" : pass === false ? "HELD_" : "UNCHECKED_";
      fs.writeFileSync(path.join(OUT, prefix + name), Buffer.from(await res.arrayBuffer()));
      saved++;
    } catch (e) {
      lines.push(`  ${String(slot.nn).padStart(2, "0")}  ${slot.slot.padEnd(19)} ----  DOWNLOAD FAILED: ${(e as Error).message}`);
      continue;
    }

    const verdict = pass === false
      ? `HELD ${(qa?.defect && qa.defect !== "ok") ? `(${qa.defect}) ` : ""}${qa?.problems?.[0] ?? qa?.summary ?? ""}`
      : pass === true ? "passed" : "not graded";
    lines.push(
      `  ${String(slot.nn).padStart(2, "0")}  ${slot.slot.padEnd(19)}  ${String(score ?? "-").padStart(2)}  ${verdict}`.slice(0, 200),
    );
  }

  lines.push("", `${saved} image(s) saved, ${held} not cleared for publishing.`);
  if (held) lines.push(`HELD_ was rejected by the checker. UNCHECKED_ has no verdict at all and needs a person to look.`);
  fs.writeFileSync(path.join(OUT, "report.txt"), lines.join("\n") + "\n");

  console.log(lines.join("\n"));
  console.log(`\nfolder: ${OUT}`);
}

main().catch((e) => { console.error(`FAILED: ${(e as Error).message}`); process.exit(1); });
