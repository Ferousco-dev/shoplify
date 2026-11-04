/**
 * Live shot check: builds the REAL prompt for chosen shots on a real product,
 * generates once with the production grade-and-correct loop, and saves the images
 * plus prompts under the scratchpad. Reads the database; writes NO job rows.
 * Spends Gemini and vision-grader calls.
 *
 *   SHOTS=hero_float,human_founder HUB_SCREEN_MAX=2 \
 *     npx tsx --tsconfig tsconfig.json scripts/live-shot-check.mts
 *
 * Product = the one most recently used by a human_founder_blue job. Default SHOTS
 * is the six shots changed on 5 Oct 2026. HUB_SCREEN_MAX defaults to 1 here
 * (production is 2) to limit quota.
 */
import { config } from "dotenv"; config({ path: ".env.local" });
process.env.HUB_SCREEN_MAX ??= "1";
import fs from "node:fs";
const OUT = process.env.OUT_DIR || process.env.HOME + "/Downloads/alivio-generated-shots/smoke-2026-10-20";
fs.mkdirSync(OUT, { recursive: true });
const { supabaseAdmin } = await import("@/lib/supabase-admin");
const { buildJobPrompt } = await import("@/lib/hub/queue");
const { generateHubImage } = await import("@/lib/hub/engines");
const { fastPath } = await import("@/lib/hub/fast-path");
const { getShot, TEXT_COMPOSITED_SHOTS } = await import("@/lib/hub/shots");
const { getFounderReferenceUrl } = await import("@/lib/hub/founder");
// Product under test: PRODUCT_ID if given, else the product of the most recent job of any kind
// (i.e. what the client is working on right now).
const { data: last } = process.env.PRODUCT_ID
  ? await supabaseAdmin.from("hub_generation_jobs").select("store_id, product_id").eq("product_id", process.env.PRODUCT_ID).limit(1).single()
  : await supabaseAdmin.from("hub_generation_jobs").select("store_id, product_id").order("created_at", { ascending: false }).limit(1).single();
{ const { data: pp } = await supabaseAdmin.from("products").select("title").eq("id", last!.product_id).single(); console.log("PRODUCT UNDER TEST:", pp?.title, "|", last!.product_id); }
const founder = await getFounderReferenceUrl();
// The machine's connection to Gemini drops in and out; retry transient network failures.
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let a = 1; a <= tries; a++) {
    try { return await fn(); } catch (e) {
      last = e;
      const m = (e as Error).message ?? "";
      if (!/fetch failed|UND_ERR|ECONN|ETIMEDOUT|socket|unreachable|timeout/i.test(m) || a === tries) throw e;
      console.log(`  (network blip, retry ${a}/${tries - 1} in 20s: ${m.slice(0, 60)})`);
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
  throw last;
}
const only = (process.env.SHOTS ?? "detail_inclusions,feat_benefits,human_founder,human_founder_blue,hero_float,life_ugc1").split(",");
for (const m of only) {
  const shot = getShot(m)!;
  const j: any = { id: "00000000-0000-0000-0000-000000000000", store_id: last!.store_id, product_id: last!.product_id, module: m, colour_variant: null, engine: "higgsfield", scene_block_id: null, character_block_id: null, template_block_id: null, aspect_ratio: shot.aspectRatio ?? null, script: null, extra: null, prompt: null, attempt: 0, version: 1 };
  try {
    const t0 = Date.now();
    const bp = await buildJobPrompt(j);
    fs.writeFileSync(`${OUT}/${m}.prompt.txt`, bp.prompt);
    const img = await withRetry(() => generateHubImage({
      prompt: bp.prompt, referenceImageUrls: bp.referenceImageUrls, referenceRoles: bp.referenceRoles,
      aspectRatio: shot.aspectRatio ?? "1:1", seed: 12345, n: 1, inlineScreen: !fastPath(), bare: fastPath(), shotId: m,
      gradeReferenceImageUrls: bp.gradeReferenceUrls, graphicTemplate: TEXT_COMPOSITED_SHOTS.has(m),
      founderReferenceUrl: shot.needsCharacter ? founder : null,
    }));
    if (bp.composite) {
      const { compositeShot } = await import("@/lib/hub/composite");
      const c = await compositeShot(img.bytes, shot, bp.composite.supplier, bp.composite.brand, bp.composite.buyer);
      img.bytes = c.bytes; img.mimeType = c.mimeType;
    }
    const ext = img.mimeType.includes("jpeg") ? "jpg" : "png";
    fs.writeFileSync(`${OUT}/${m}.${ext}`, img.bytes);
    console.log(m.padEnd(20), "prompt", bp.prompt.length, "| score", img.grade?.score, "pass", img.grade?.pass, "defect", img.grade?.defect, "|", (img.grade?.summary ?? "").slice(0, 90), `| ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (e) { console.log(m.padEnd(20), "ERROR", (e as Error).message.slice(0, 200)); }
}
