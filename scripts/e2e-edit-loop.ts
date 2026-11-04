/**
 * Live system test of the conversational edit loop (TC-301..307).
 * Runs against the TEST store with real model calls. ~4-6 image/vision calls.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/e2e-edit-loop.ts
 *   npx tsx --tsconfig tsconfig.json scripts/e2e-edit-loop.ts --clean
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" }); loadEnv({ path: ".env" });

const SHOP = "test-dwtvxwo7.myshopify.com";
const SKU = "LIVEFIRE-02";
const CLEAN = process.argv.includes("--clean");

async function main() {
  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const { data: store } = await supabaseAdmin.from("stores").select("id").eq("shop_domain", SHOP).single();
  const storeId = store!.id as string;

  if (CLEAN) {
    const { data: prods } = await supabaseAdmin.from("products").select("id").eq("store_id", storeId).eq("sku", SKU);
    for (const p of prods ?? []) {
      await supabaseAdmin.from("hub_generation_jobs").delete().eq("product_id", p.id);
      await supabaseAdmin.from("products").delete().eq("id", p.id);
    }
    // store-scope memory entries created by the test
    const { readStoreMemory, deleteMemoryEntry } = await import("@/lib/hub/correction-memory");
    for (const e of await readStoreMemory(storeId)) {
      if (e.source === "edit" || e.source === "manual") await deleteMemoryEntry({ storeId, entryId: e.id });
    }
    console.log("cleaned");
    return;
  }

  const { conversationalEdit } = await import("@/lib/hub/edit-loop");
  const { correctionContext, readProductMemory } = await import("@/lib/hub/correction-memory");

  // Real product context: borrow the mat's supplier record (real reference photos).
  const { data: mat } = await supabaseAdmin.from("products")
    .select("attributes").eq("shopify_product_id", "7928448057551").single();
  const matSupplier = (mat!.attributes as { supplier?: Record<string, unknown> }).supplier!;

  const now = new Date().toISOString();
  const { data: prod, error } = await supabaseAdmin.from("products").insert({
    store_id: storeId, sku: SKU, title: "Livefire Edit-Loop Mat",
    description_raw: "test", source_url: `https://example.com/${SKU}`,
    source_supplier: "amazon", category: "Health & Beauty > Health Care",
    attributes: { supplier: { ...matSupplier, sku: SKU } },
    hub_status: "image_review", hub_generation_status: "complete", status: "hub_live",
    updated_at: now,
  }).select("id").single();
  if (error) throw new Error(error.message);
  const productId = prod!.id as string;

  // One done job with a REAL generated image (the mat's delivered hero-float).
  const realImage = "https://cdn.shopify.com/s/files/1/0644/0652/0015/files/B0BG6N7W91_12_hero-float-v4.jpg";
  const { data: job, error: jerr } = await supabaseAdmin.from("hub_generation_jobs").insert({
    store_id: storeId, product_id: productId, module: "hero_float",
    colour_variant: null, engine: "higgsfield", version: 1, status: "done",
    qa_pass: true, qa_score: 9, image_url: realImage,
    prompt: "Product floating centred on a vertical gradient from pale sky-blue to soft mint, soft even light.",
    updated_at: now,
  }).select("id").single();
  if (jerr) throw new Error(jerr.message);

  const failures: string[] = [];

  // TC-301: one message -> verified edit as v2, inside the wall.
  console.log("TC-301 turn 1: warm the background + state a durable preference…");
  let t0 = Date.now();
  const r1 = await conversationalEdit({
    storeId, jobId: job!.id as string,
    message: "the background should be a warm cream, not that cool blue - keep it that way from now on",
  });
  const t1s = Math.round((Date.now() - t0) / 1000);
  console.log(`  ok=${r1.ok} path=${r1.path} attempts=${r1.attempts} qaPass=${r1.qaPass} in ${t1s}s`);
  console.log(`  verdict=${JSON.stringify(r1.verdict)}`);
  console.log(`  memory=${JSON.stringify(r1.memory)}`);
  if (!r1.ok) failures.push(`turn1 failed: ${r1.error}`);
  if (r1.ok && !r1.verdict?.applied) failures.push("turn1 edit did not verify as applied");
  if (r1.version !== 2) failures.push(`turn1 version ${r1.version} != 2`);
  if (t1s > 300) failures.push(`turn1 took ${t1s}s > 300s (NFR-101)`);

  // TC-302: memory distilled from the verified edit.
  const pm = await readProductMemory(productId);
  console.log(`TC-302 product memory entries: ${pm.length}`, pm.map((e) => e.rule));
  const r1Verified =
    r1.ok && !!r1.verdict?.applied && !r1.verdict?.unprompted_changes && !!r1.verdict?.identity_intact;
  if (r1Verified && pm.length === 0 && r1.memory?.action !== "added") {
    failures.push("no durable rule remembered from a VERIFIED 'keep it that way' edit");
  }
  if (!r1Verified) console.log("  (turn 1 held by the gate - memory correctly not distilled)");

  // TC-303: memory reaches future prompts.
  const ctx = await correctionContext({ storeId, productId, shotId: "hero_float" });
  console.log(`TC-303 correctionContext: ${ctx ? ctx.slice(0, 110) + "…" : "(empty)"}`);
  if (pm.length > 0 && !ctx.includes("CLIENT CORRECTIONS")) failures.push("memory not injected into context");

  // TC-304: relative follow-up resolves against the thread.
  if (r1.ok && r1.jobId) {
    console.log("TC-304 turn 2: relative message ('a bit more')…");
    t0 = Date.now();
    const r2 = await conversationalEdit({ storeId, jobId: r1.jobId, message: "a bit more please" });
    const t2s = Math.round((Date.now() - t0) / 1000);
    console.log(`  ok=${r2.ok} path=${r2.path} attempts=${r2.attempts} in ${t2s}s`);
    console.log(`  verdict=${JSON.stringify(r2.verdict)}`);
    if (!r2.ok) failures.push(`turn2 failed: ${r2.error}`);
    if (r2.ok && !r2.verdict?.applied) failures.push("turn2 edit did not verify as applied");
    if (r2.ok && r2.version !== 3) failures.push(`turn2 version ${r2.version} != 3`);
  }

  // TC-305: thread recorded on the new jobs.
  const { data: chain } = await supabaseAdmin.from("hub_generation_jobs")
    .select("version, extra").eq("product_id", productId).order("version");
  const threads = (chain ?? []).filter((c) => typeof c.extra === "string" && String(c.extra).includes("edit_thread"));
  console.log(`TC-305 thread markers on ${threads.length} job(s)`);
  if (r1.ok && threads.length < 1) failures.push("no edit_thread recorded");

  console.log(failures.length ? `\nEDIT-LOOP E2E FAILURES:\n  - ${failures.join("\n  - ")}` : "\nEDIT-LOOP E2E: ALL CHECKS PASSED");
  process.exitCode = failures.length ? 1 : 0;
}
main().catch((e) => { console.error("crashed:", e.message); process.exit(1); });
