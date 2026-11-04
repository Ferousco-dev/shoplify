/**
 * Deterministic self-tests over the hub's pure logic. No network, no keys.
 *   npx tsx --tsconfig tsconfig.json scripts/selftest.ts
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" }); loadEnv({ path: ".env" });

let pass = 0, fail = 0;
function t(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass++; })
    .catch((e) => { fail++; console.error(`  FAIL ${name}: ${(e as Error).message}`); });
}
function eq(a: unknown, b: unknown, msg = "") {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg} expected ${jb} got ${ja}`);
}
function ok(v: unknown, msg = "") { if (!v) throw new Error(`${msg} expected truthy, got ${JSON.stringify(v)}`); }

async function main() {
  const slots = await import("@/lib/hub/slots");
  const imageSlots = await import("@/lib/hub/image-slots");
  const change = await import("@/lib/hub/change");
  const claims = await import("@/lib/hub/claims");
  const composite = await import("@/lib/hub/composite");
  const webhook = await import("@/lib/hub/shopify-webhook");
  const sp = await import("@/lib/hub/supplier-parse");
  const bc = await import("@/lib/hub/buyer-copy");

  // ── slots ──
  await t("slotFor resolves simple shot", () => eq(slots.slotFor("angle_front", null)?.nn, 1));
  await t("slotFor hands needs variant", () => eq(slots.slotFor("human_hands", "cloud_blue")?.slot, "hands-blue"));
  await t("slotFor unknown variant gets NO slot", () => eq(slots.slotFor("human_hands", "renamed_old"), undefined));
  await t("variantsForShot hands = 3", () => eq(slots.variantsForShot("human_hands").length, 3));
  await t("jobSlotKey separates hands variants", () =>
    ok(slots.jobSlotKey({ module: "human_hands", colour_variant: "blush_bloom" }) !== slots.jobSlotKey({ module: "human_hands", colour_variant: "cloud_blue" })));
  await t("slotBaseName v1 clean, v2 suffixed", () => {
    eq(slots.slotBaseName({ sku: "A", productId: "p", shotId: "angle_front", version: 1 }), "A_01_front");
    eq(slots.slotBaseName({ sku: "A", productId: "p", shotId: "angle_front", version: 3 }), "A_01_front-v3");
  });
  await t("slotBaseName sanitises sku", () =>
    ok(!slots.slotBaseName({ sku: "we/ird sku", productId: "p", shotId: "angle_front" }).includes("/")));
  await t("every mapped shot exists in catalogue", () => {
    for (const s of slots.ALIVIO_SLOTS) ok(slots.slotShotExists(s), s.slot);
  });

  // ── image-slots ──
  await t("buildImageSlotMetafields keeps latest version per slot", () => {
    const rows = imageSlots.buildImageSlotMetafields([
      { module: "angle_front", colour_variant: null, shopify_media_id: "gid://shopify/MediaImage/1", version: 1 },
      { module: "angle_front", colour_variant: null, shopify_media_id: "gid://shopify/MediaImage/2", version: 2 },
    ]);
    const canonical = rows.filter((r) => r.namespace === "custom");
    eq(canonical.length, 1);
    eq(canonical[0].value, "gid://shopify/MediaImage/2");
  });
  await t("buildImageSlotMetafields keeps hands variants apart", () => {
    const rows = imageSlots.buildImageSlotMetafields([
      { module: "human_hands", colour_variant: "blush_bloom", shopify_media_id: "gid://shopify/MediaImage/9", version: 1 },
      { module: "human_hands", colour_variant: "cloud_blue", shopify_media_id: "gid://shopify/MediaImage/10", version: 1 },
    ]);
    eq(rows.filter((r) => r.namespace === "custom").length, 2);
  });
  await t("buildImageSlotMetafields rejects video media ids", () => {
    eq(imageSlots.buildImageSlotMetafields([
      { module: "angle_front", colour_variant: null, shopify_media_id: "gid://shopify/Video/5", version: 1 },
    ]).length, 0);
  });

  // ── change detection ──
  const mapped = (over: Partial<import("@/lib/hub/shopify-webhook").MappedProduct> = {}) => ({
    shopifyProductId: "1", title: "T", handle: null, descriptionHtml: "<p>same</p>", sku: null,
    vendor: null, productType: null, tags: [], images: [], weight: null, weightUnit: null,
    isPublished: true, ...over,
  });
  await t("no change on identical description", () =>
    eq(change.detectChanges({ description_raw: "<p>same</p>", attributes: {} }, mapped()), []));
  await t("pushed_snapshot is the baseline after a push", () => {
    const c = change.detectChanges(
      { description_raw: "supplier scrape text", attributes: { pushed_snapshot: { description_html: "<p>same</p>" } } },
      mapped(),
    );
    eq(c, [], "snapshot should suppress the phantom change");
  });
  await t("weight compares in grams across units", () => {
    const c = change.detectChanges(
      { description_raw: "<p>same</p>", attributes: { shopify: { weight: 0.816, weight_unit: "kg" } } },
      mapped({ weight: 816, weightUnit: "g" }),
    );
    eq(c.filter((x) => x.field === "Weight"), [], "0.816kg == 816g");
  });
  await t("metafield compare aggregates all benefit keys", () => {
    const old = [{ namespace: "custom", key: "alivio_benefit1_title", value: "A" }, { namespace: "custom", key: "alivio_benefit2_title", value: "B" }];
    const fresh = [{ namespace: "custom", key: "alivio_benefit1_title", value: "A" }, { namespace: "custom", key: "alivio_benefit2_title", value: "EDITED" }];
    const c = change.detectChanges(
      { description_raw: "<p>same</p>", attributes: { shopify: { metafields: old } } },
      mapped(), fresh,
    );
    ok(c.some((x) => x.field === "Benefits"), "benefit2 edit must be detected");
  });

  // ── claims ──
  await t("claim verb pointed at condition blocks", () =>
    ok(claims.screenText("Relieves arthritis pain fast", "hero_hook").some((v) => v.severity === "block")));
  await t("naming a condition without a claim is fine", () =>
    eq(claims.screenText("Popular with people who have arthritis", "hero_hook"), []));
  await t("person-subject construction is allowed", () =>
    eq(claims.screenText("for people managing a long term condition", "hero_hook"), []));
  await t("banned-regardless phrase blocks anywhere", () =>
    ok(claims.screenText("clinically proven comfort", "x").length > 0));
  await t("safety field may name conditions with verbs", () =>
    eq(claims.screenText("Do not use if you have reduced sensation from neuropathy", "safety_note"), []));
  await t("regulated device warns on bare claim verb", () =>
    ok(claims.screenText("soothing tired muscles", "x", { tier: 2 }).some((v) => v.category === "regulated device claim")));

  // ── composite/renderedTextFor matches renderers ──
  await t("life_4block alt words = hook + sub only", () => {
    const tc = { benefits: { headline: "h", items: [] }, stats: { headline: "s", panels: [] },
      statement: { eyebrow: "e", line1: "l1", line2: "l2" }, reviews: { header: "r", cards: [] },
      lifestyle: { hook: "HOOK", headline: "HEAD", sub: "SUB", captions: ["c1", "c2", "c3"] } } as never;
    eq(composite.renderedTextFor("life_4block", tc), ["HOOK", "SUB"]);
    eq(composite.renderedTextFor("life_3block", tc), ["HEAD", "c1", "c2", "c3"]);
  });

  // ── webhook mapping ──
  await t("mapShopifyProduct published logic", () => {
    ok(!webhook.mapShopifyProduct({ id: 1, status: "draft", published_at: null }).isPublished);
    ok(!webhook.mapShopifyProduct({ id: 1, status: "active", published_at: null }).isPublished);
    ok(webhook.mapShopifyProduct({ id: 1, status: "active", published_at: "2026-01-01" }).isPublished);
  });
  await t("mapShopifyProduct picks first variant WITH sku", () =>
    eq(webhook.mapShopifyProduct({ id: 1, variants: [{ id: 1, sku: "" }, { id: 2, sku: "REAL" }] }).sku, "REAL"));

  // ── supplier-parse dimensions ──
  await t("parses labelled inches", () => {
    const d = sp.dimensionsFromText('25"L x 15.75"W x 1"H');
    ok(Math.abs((d.length_cm ?? 0) - 63.5) < 0.2, `expected ~63.5 got ${d.length_cm}`);
  });
  await t("parses metric triple", () => {
    const d = sp.dimensionsFromText("63.5 x 40 x 2.5 cm");
    eq(d.length_cm, 63.5); eq(d.width_cm, 40); eq(d.height_cm, 2.5);
  });
  await t("parses labelled weight in pounds", () => {
    const d = sp.dimensionsFromText("Item Weight: 1.8 lbs");
    ok(Math.abs((d.weight_g ?? 0) - 816) < 2, `expected ~816 got ${d.weight_g}`);
  });

  // ── buyer copy pure helpers ──
  await t("fillBuyerTemplate strips em dashes and fills", () => {
    const out = bc.fillBuyerTemplate("A {{copy.headline}} B", { "copy.headline": "Your meds — sorted" });
    ok(!out.includes("—"), "em dash must not survive");
    ok(out.includes("Your meds"), "value filled");
  });
  await t("sizeScaleContext understands inches", () => {
    const ctx = bc.sizeScaleContext({ "Airtable.length": "25 in", "copy.size_scale_note": "" });
    ok(ctx.includes("LARGE"), "25in = 63.5cm should trigger the large-item clause");
  });

  // ── edit-diff (TC-201..205) ──
  const ed = await import("@/lib/hub/edit-diff");
  const sharp = (await import("sharp")).default;
  const solid = (hex: string) =>
    sharp({ create: { width: 256, height: 256, channels: 3, background: hex } }).jpeg().toBuffer();
  const withPatch = async (bg: string, patch: string, size: number) => {
    const overlay = await sharp({ create: { width: size, height: size, channels: 3, background: patch } }).png().toBuffer();
    return sharp({ create: { width: 256, height: 256, channels: 3, background: bg } })
      .composite([{ input: overlay, top: 20, left: 20 }]).jpeg().toBuffer();
  };
  await t("TC-201 identical images are a noop", async () => {
    const a = new Uint8Array(await solid("#888888"));
    const d = await ed.measureEditDiff(a, new Uint8Array(await solid("#888888")));
    ok(d && d.noop, `expected noop, got ${JSON.stringify(d)}`);
  });
  await t("TC-202 small patch is within local footprint", async () => {
    const a = new Uint8Array(await solid("#888888"));
    const b = new Uint8Array(await withPatch("#888888", "#000000", 60));
    const d = await ed.measureEditDiff(a, b);
    ok(d && !d.noop && !d.exceedsLocal, `expected local-ok, got ${JSON.stringify(d)}`);
  });
  await t("TC-203 wholesale repaint exceeds local", async () => {
    const a = new Uint8Array(await solid("#101010"));
    const b = new Uint8Array(await solid("#f0f0f0"));
    const d = await ed.measureEditDiff(a, b);
    ok(d && d.exceedsLocal && d.exceedsGlobal, `expected exceeds, got ${JSON.stringify(d)}`);
  });
  await t("TC-204 unreadable bytes return null, not a verdict", async () => {
    const d = await ed.measureEditDiff(new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]));
    eq(d, null);
  });
  await t("TC-205 describeEditDiff names the failure", async () => {
    const a = new Uint8Array(await solid("#101010"));
    const b = new Uint8Array(await solid("#f0f0f0"));
    const d = (await ed.measureEditDiff(a, b))!;
    ok(ed.describeEditDiff(d, "local").includes("local"), "local wording");
  });

  // ── neon-client query builder ──
  await t("NeonQueryBuilder handles .or() PostgREST syntax", async () => {
    const { NeonQueryBuilder } = await import("@/lib/neon-client");
    const qb = new NeonQueryBuilder("hub_generation_jobs");
    qb.eq("product_id", "p1").or("qa_pass.is.null,qa_pass.eq.false");
    const params: unknown[] = [];
    const where = (qb as any).buildWhereClause(params);
    ok(where.includes('("qa_pass" IS NULL OR "qa_pass" = $2)'), `where clause: ${where}`);
    eq(params, ["p1", false]);
  });

  console.log(`\nselftest: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main();
