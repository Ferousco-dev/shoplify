/**
 * Re-grade already-generated images against the CURRENT rubric.
 *
 *   npm run regrade -- <productId> [--version N]
 *
 * Grading is cheap; generation is not. When the rubric changes, re-running the
 * grader over images that already exist re-decides what ships without spending
 * a single image-generation call, which matters against a daily quota.
 *
 * Writes qa, qa_pass and qa_score, so the approve and push gates immediately
 * reflect the new verdict.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const PRODUCT = process.argv[2];
const vIdx = process.argv.indexOf("--version");
const VERSION = vIdx > -1 ? Number(process.argv[vIdx + 1]) : null;

async function main() {
  if (!PRODUCT) throw new Error("usage: npm run regrade -- <productId> [--version N]");

  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const { getStoreKeys, runWithStoreKeys } = await import("@/lib/hub/key-context");
  const { gradeImage } = await import("@/lib/hub/screen");
  const { getShot, TEXT_COMPOSITED_SHOTS } = await import("@/lib/hub/shots");
  const { compareTexture, reconcileTexture, textureCheckApplies } = await import("@/lib/hub/texture");
  const { getSupplierData } = await import("@/lib/hub/shot-prompt");
  const { classifyReferences, referencesForShot } = await import("@/lib/hub/reference-roles");

  const { data: product } = await supabaseAdmin
    .from("products").select("id, store_id, attributes").eq("id", PRODUCT).single();
  if (!product) throw new Error("product not found");

  const supplier = getSupplierData(product as never);
  const refUrl =
    (supplier?.imagesAmazon ?? [])[0] ?? (supplier?.images1688 ?? [])[0] ?? (supplier?.images ?? [])[0];
  if (!refUrl) throw new Error("no supplier reference image to grade against");

  let q = supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, colour_variant, image_url, version")
    .eq("product_id", PRODUCT)
    .eq("status", "done")
    .not("image_url", "is", null);
  if (VERSION !== null) q = q.eq("version", VERSION);
  const { data: jobs } = await q.order("created_at", { ascending: true });
  if (!jobs?.length) throw new Error("nothing to grade");

  const fetchBytes = async (u: string) => ({
    bytes: new Uint8Array(await (await fetch(u)).arrayBuffer()),
    mimeType: /\.png($|\?)/i.test(u) ? "image/png" : "image/jpeg",
  });
  const ref = await fetchBytes(refUrl);

  const keys = await getStoreKeys(product.store_id as string);
  await runWithStoreKeys(keys, async () => {
    const classified = await classifyReferences({
      productId: PRODUCT,
      imageUrls: [
        ...(supplier?.imagesAmazon ?? []),
        ...(supplier?.images1688 ?? []),
        ...(supplier?.images ?? []),
      ],
    });

    let changed = 0;
    let skipped = 0;
    for (const j of jobs) {
      const shotId = j.module as string;

      // A RE-GRADE MAY ONLY RE-DECIDE WHAT IT CAN ASK THE SAME QUESTION ABOUT.
      //
      // Composited marketing graphics are generated as a text-free background
      // with the product placed on a panel, and at runtime they are graded
      // against that background. This script cannot reconstruct it, so any
      // verdict it produces answers a different question — which it duly did,
      // scoring 0 on templates the runner had scored 9 and 10.
      //
      // Skipping is not a gap. Their runtime verdict is the better-informed one
      // and it already exists.
      if (TEXT_COMPOSITED_SHOTS.has(shotId)) {
        console.log(`  ${shotId.padEnd(20)} skipped (graded at generation time against its own background)`);
        skipped++;
        continue;
      }

      try {
        const img = await fetchBytes(j.image_url as string);

        // Grade against the SAME references the runner used for this shot.
        //
        // An earlier version always compared against one supplier photograph,
        // which is a harsher and simply different question: it re-graded a full
        // run and dropped it from 17 passing to 6, failing shots that had
        // legitimately passed. A re-grade that asks a different question is not
        // a re-grade, it is a second opinion masquerading as one.
        const shot = getShot(shotId);
        const picked = referencesForShot({
          classified,
          shotId,
          needsCharacter: shot?.needsCharacter,
          needsText: shot?.needsText,
        });
        const refs = picked.length
          ? await Promise.all(picked.map(async (r) => ({ ...(await fetchBytes(r.url)), role: r.role })))
          : [ref];

        const grade = await gradeImage({
          image: img,
          references: refs,
          shotHint: getShot(shotId)?.label,
          graphicTemplate: TEXT_COMPOSITED_SHOTS.has(shotId),
        });

        // Same deterministic second opinion the runner applies, so a re-grade
        // and a fresh grade cannot disagree about the same image.
        if (textureCheckApplies(shotId)) {
          const t = await compareTexture({ generated: img.bytes, reference: ref.bytes });
          if (t) reconcileTexture(grade, t);
        }

        await supabaseAdmin
          .from("hub_generation_jobs")
          .update({ qa: grade, qa_pass: grade.pass, qa_score: grade.score })
          .eq("id", j.id);
        changed++;
        console.log(
          `  ${shotId.padEnd(20)} v${j.version ?? 1}  ${String(grade.score).padStart(2)}/10  ` +
          `${grade.pass ? "pass" : "HELD"}  ${grade.defect}`,
        );
      } catch (e) {
        console.log(`  ${shotId.padEnd(20)} ERROR ${(e as Error).message.slice(0, 70)}`);
      }
    }
    console.log(`\n${changed} re-graded, ${skipped} left with their generation-time verdict`);
  });
}

main().catch((e) => { console.error(`FAILED: ${(e as Error).message}`); process.exit(1); });
