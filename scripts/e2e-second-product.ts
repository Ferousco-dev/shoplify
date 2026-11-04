/**
 * End-to-end SECOND-PRODUCT test against the TEST store (test-dwtvxwo7).
 *
 * A deliberately different product from the mat: a multi-part kit, measured in
 * INCHES, with customer reviews - to exercise the kit/count logic, the unit
 * conversion, and the review plumbing. Generation is the only substituted
 * stage (pre-made bytes stand in for Gemini output); everything after it is
 * the REAL pipeline: brand copy, claims screen, draft creation, staged
 * uploads with slot filenames, alt text, metafields, slot pinning, finalize.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/e2e-second-product.ts           # run
 *   npx tsx --tsconfig tsconfig.json scripts/e2e-second-product.ts --clean   # remove artifacts
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" }); loadEnv({ path: ".env" });

const SHOP = "test-dwtvxwo7.myshopify.com";
const MARKER = "E2E-KIT-001";
const CLEAN = process.argv.includes("--clean");

async function main() {
  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const { getShopifyToken } = await import("@/lib/shopify-token");
  const { shopifyGql } = await import("@/lib/shopify");
  const { getHubStorage } = await import("@/lib/hub/storage");
  const { ACTIVE_SHOTS } = await import("@/lib/hub/shots");
  const { variantsForShot } = await import("@/lib/hub/slots");
  const { pushNextApproved } = await import("@/lib/hub/push");
  const sharp = (await import("sharp")).default;

  const { data: store } = await supabaseAdmin
    .from("stores").select("id").eq("shop_domain", SHOP).single();
  const storeId = store!.id as string;
  const creds = { shopDomain: SHOP, accessToken: await getShopifyToken(SHOP) };

  if (CLEAN) {
    const { data: prods } = await supabaseAdmin
      .from("products").select("id, shopify_product_id").eq("store_id", storeId).eq("sku", MARKER);
    for (const p of prods ?? []) {
      if (p.shopify_product_id) {
        await shopifyGql(creds, `mutation($input: ProductDeleteInput!){ productDelete(input:$input){ deletedProductId userErrors{message} } }`,
          { input: { id: `gid://shopify/Product/${p.shopify_product_id}` } }).catch(() => {});
        console.log(`deleted Shopify product ${p.shopify_product_id}`);
      }
      await supabaseAdmin.from("hub_generation_jobs").delete().eq("product_id", p.id);
      await supabaseAdmin.from("products").delete().eq("id", p.id);
      console.log(`deleted DB product ${p.id}`);
    }
    return;
  }

  // ── 1. A different product: multi-part kit, inch units, with reviews ──
  const attributes = {
    supplier: {
      sku: MARKER,
      images: [],
      copy: {
        title: "Acupressure Wellness Kit with Pillow, Two Gel Pads and Carry Bag",
        brand: "CalmKit",
        benefits: [
          "Full-body coverage from neck to lower back",
          "Two gel pads for targeted spots like shoulders and calves",
          "Everything packs into the drawstring carry bag in seconds",
          "Foam core keeps its shape wash after wash",
        ],
        features: [
          "Mat, contoured neck pillow, 2 reusable gel pads, carry bag",
          "6,210 stimulation points across mat and pillow",
          "Skin-friendly cotton cover, hook-and-loop pillow strap",
        ],
        specifications: 'Mat 26"L x 16"W x 1"H; pillow 15" x 6" x 4"; Item Weight: 2.1 lbs',
        description:
          "A complete acupressure set for winding down at home. Lie back for twenty minutes " +
          "while the points do their thing, then pack the whole kit into its bag.",
      },
      dimensions: (await import("@/lib/hub/supplier-parse")).dimensionsFromText(
        '26"L x 16"W x 1"H, Item Weight: 2.1 lbs',
      ),
      attributes: { material: "Cotton cover, ABS points, foam core" },
    },
    sources: {
      amazon: {
        reviews: [
          "I keep it beside the sofa and use it most evenings while watching TV, the bag makes it easy to move around the house.",
          "The little gel pads are the sleeper hit, I strap one to my shoulder while working at my desk.",
          "Bigger than I expected in a good way, it covers my whole back with room to spare.",
        ],
      },
    },
  };

  const now = new Date().toISOString();
  const { data: product, error: pErr } = await supabaseAdmin
    .from("products")
    .insert({
      store_id: storeId,
      sku: MARKER,
      title: "Acupressure Wellness Kit with Pillow, Two Gel Pads and Carry Bag",
      description_raw: attributes.supplier.copy.description,
      source_url: `https://example.com/${MARKER}`,
      source_supplier: "amazon",
      category: "Health & Beauty > Health Care",
      attributes,
      hub_status: "approved",
      hub_generation_status: "complete",
      status: "hub_live",
      updated_at: now,
    })
    .select("id")
    .single();
  if (pErr) throw new Error(`insert product: ${pErr.message}`);
  const productId = product.id as string;
  console.log(`1. product inserted: ${productId}`);

  // ── 2. Distinct placeholder bytes per slot (stand-in for Gemini) ──
  const storage = await getHubStorage(storeId);
  const shots = ACTIVE_SHOTS.filter((s) => s.kind === "image");
  let made = 0;
  for (const shot of shots) {
    for (const variant of variantsForShot(shot.id)) {
      const hue = (made * 37) % 360;
      const svg = `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
        <rect width="256" height="256" fill="hsl(${hue},60%,72%)"/>
        <text x="128" y="128" font-size="20" text-anchor="middle" font-family="sans-serif">${shot.id}${variant ? ` ${variant}` : ""}</text>
      </svg>`;
      const bytes = new Uint8Array(await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer());
      const saved = await storage.save({
        sku: MARKER, folder: "Generated",
        filename: `e2e-${shot.id}${variant ? `-${variant}` : ""}.jpg`,
        bytes, mimeType: "image/jpeg",
      });
      const { error } = await supabaseAdmin.from("hub_generation_jobs").insert({
        store_id: storeId, product_id: productId, module: shot.id,
        colour_variant: variant, engine: shot.engine,
        aspect_ratio: shot.aspectRatio ?? null, version: 1,
        status: "done", approved: true, qa_pass: true, qa_score: 9,
        image_url: saved.url, image_path: saved.path, updated_at: now,
      });
      if (error) throw new Error(`insert job ${shot.id}: ${error.message}`);
      made++;
    }
  }
  console.log(`2. ${made} placeholder images saved + jobs inserted`);

  // ── 3. THE REAL PUSH ──
  console.log("3. pushing (brand copy -> claims screen -> draft -> uploads -> metafields -> pins)…");
  const t0 = Date.now();
  let rounds = 0;
  for (let i = 0; i < 30; i++) {
    const r = await pushNextApproved(storeId, productId);
    rounds++;
    if (r.error) console.log(`   round ${rounds}: error: ${r.error.slice(0, 160)}`);
    if (!r.remaining) break;
  }
  console.log(`   push done in ${rounds} round(s), ${Math.round((Date.now() - t0) / 1000)}s`);

  // ── 4. VERIFY on Shopify + in DB ──
  const { data: prodRow } = await supabaseAdmin
    .from("products")
    .select("shopify_product_id, hub_status, attributes")
    .eq("id", productId).single();
  const shopifyId = prodRow!.shopify_product_id as string | null;
  console.log(`4. shopify_product_id=${shopifyId}  hub_status=${prodRow!.hub_status}`);
  if (!shopifyId) throw new Error("no Shopify product was created");

  const d = await shopifyGql<{
    product: {
      status: string;
      media: { nodes: Array<{ __typename: string; alt: string | null; image?: { url: string } | null }> };
      metafields: { nodes: Array<{ namespace: string; key: string; type: string; reference?: { __typename?: string } | null }> };
    };
  }>(creds, `query($id:ID!){ product(id:$id){ status
      media(first:50){ nodes{ __typename alt ... on MediaImage { image{url} } } }
      metafields(first:200){ nodes{ namespace key type reference{ __typename } } } } }`,
    { id: `gid://shopify/Product/${shopifyId}` });

  const media = d.product.media.nodes;
  const files = media.map((m) => (m.image?.url ?? "").split("/").pop()?.split("?")[0] ?? "");
  const inOrder = files.every((f, i) => {
    const m = f.match(/_(\d{2})_/); return !m || i === 0 || Number(m[1]) >= Number(files[i - 1].match(/_(\d{2})_/)?.[1] ?? 0);
  });
  const noAlt = media.filter((m) => !m.alt?.trim()).length;
  const mfs = d.product.metafields.nodes;
  const imgPins = mfs.filter((m) => m.key.startsWith("alivio_img_") && m.namespace === "custom");
  const resolvedPins = imgPins.filter((m) => m.reference?.__typename === "MediaImage");
  const copyMfs = mfs.filter((m) => m.namespace === "custom" && !m.key.startsWith("alivio_img_")).length;

  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("pushed_at, shopify_media_id, alt_text")
    .eq("product_id", productId);
  const pushed = (jobs ?? []).filter((j) => j.pushed_at && j.shopify_media_id).length;

  console.log(`   status=${d.product.status}  media=${media.length}  slot-named=${files.filter((f) => /_\d{2}_/.test(f)).length}  gallery-in-order=${inOrder}`);
  console.log(`   alt text present on ${media.length - noAlt}/${media.length}`);
  console.log(`   copy metafields=${copyMfs}  slot pins=${imgPins.length} (resolving: ${resolvedPins.length})`);
  console.log(`   db: pushed jobs=${pushed}/${made}  pushed_snapshot=${!!(prodRow!.attributes as Record<string, unknown>)?.pushed_snapshot}`);

  const failures: string[] = [];
  if (d.product.status !== "DRAFT") failures.push(`status ${d.product.status} != DRAFT`);
  if (media.length !== made) failures.push(`media ${media.length} != ${made}`);
  if (!inOrder) failures.push("gallery out of slot order");
  if (noAlt) failures.push(`${noAlt} media missing alt`);
  if (imgPins.length !== 25) failures.push(`slot pins ${imgPins.length} != 25`);
  if (resolvedPins.length !== imgPins.length) failures.push("unresolved slot pins");
  if (pushed !== made) failures.push(`pushed ${pushed} != ${made}`);
  if (prodRow!.hub_status !== "completed") failures.push(`hub_status ${prodRow!.hub_status} != completed`);
  if (copyMfs < 20) failures.push(`copy metafields ${copyMfs} - a copyless draft shipped`);

  console.log(failures.length ? `\nE2E FAILURES:\n  - ${failures.join("\n  - ")}` : "\nE2E: ALL CHECKS PASSED");
  process.exit(failures.length ? 1 : 0);
}
main().catch((e) => { console.error("E2E crashed:", e.message); process.exit(1); });
