/**
 * Set up per-slot image metafields, so a theme section can be pointed at a
 * NAMED shot instead of at a gallery position.
 *
 *   npm run slots                      # report: definitions, and what is pinned
 *   npm run slots -- --apply           # create the 24 definitions on the store
 *   npm run slots -- --backfill        # pin slots on products already pushed
 *   npm run slots -- --apply --backfill
 *   npm run slots -- --product <uuid>  # limit the backfill to one product
 *
 * The definitions are what makes the slots appear in the theme editor under
 * "Connect dynamic source". The backfill is only needed for products that were
 * pushed before this existed; every push from now on pins its own slots.
 *
 * Created through the API on purpose. A definition created from the admin UI
 * while a product is open silently inherits that product's CATEGORY as a
 * constraint, and then only products in that category can be written to — the
 * failure that produced scripts/fix-metafield-constraints.ts.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const APPLY = process.argv.includes("--apply");
const BACKFILL = process.argv.includes("--backfill");
const productIdx = process.argv.indexOf("--product");
const ONLY_PRODUCT = productIdx > -1 ? process.argv[productIdx + 1] : null;
const SHOP = process.env.SHOP_DOMAIN || "apywtr-kj.myshopify.com";

async function main() {
  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const { getShopifyToken } = await import("@/lib/shopify-token");
  const { shopifyGql } = await import("@/lib/shopify");
  const {
    IMAGE_SLOT_DEFINITIONS,
    ensureImageSlotDefinitions,
    writeImageSlotMetafields,
  } = await import("@/lib/hub/image-slots");

  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("id, shop_domain")
    .eq("shop_domain", SHOP)
    .maybeSingle();
  if (!store) throw new Error(`store ${SHOP} not found`);
  const creds = { shopDomain: SHOP, accessToken: await getShopifyToken(SHOP) };

  console.log(`Store: ${SHOP}`);
  console.log(APPLY || BACKFILL ? "MODE: APPLY\n" : "MODE: report only, nothing will change\n");

  // ── 1. Definitions ────────────────────────────────────────────
  const LIST = `query { metafieldDefinitions(ownerType: PRODUCT, first: 250) {
    nodes { namespace key constraints { key } } } }`;
  const existing = await shopifyGql<{
    metafieldDefinitions: {
      nodes: Array<{ namespace: string; key: string; constraints?: { key: string } | null }>;
    };
  }>(creds, LIST);
  const have = new Set(existing.metafieldDefinitions.nodes.map((n) => `${n.namespace}.${n.key}`));
  const missing = IMAGE_SLOT_DEFINITIONS.filter((d) => !have.has(`${d.namespace}.${d.key}`));

  console.log(`Slot definitions: ${IMAGE_SLOT_DEFINITIONS.length - missing.length}/${IMAGE_SLOT_DEFINITIONS.length} present`);
  if (missing.length) {
    for (const d of missing) console.log(`  missing  ${d.namespace}.${d.key}  (${d.name})`);
  }

  if (APPLY && missing.length) {
    const res = await ensureImageSlotDefinitions(creds);
    console.log(`\n  created ${res.created.length}, already there ${res.existing.length}`);
    for (const e of res.errors) console.log(`  ERROR ${e}`);

    // A constrained definition can only be written to products in one
    // category, which is silent until a push fails. Check rather than assume.
    const after = await shopifyGql<{
      metafieldDefinitions: {
        nodes: Array<{ namespace: string; key: string; constraints?: { key: string } | null }>;
      };
    }>(creds, LIST);
    const constrained = after.metafieldDefinitions.nodes.filter(
      (n) => n.constraints?.key && IMAGE_SLOT_DEFINITIONS.some((d) => d.key === n.key),
    );
    if (constrained.length) {
      console.log(`\n  WARNING: ${constrained.length} slot definitions carry a category constraint:`);
      for (const c of constrained) console.log(`    ${c.namespace}.${c.key}`);
      console.log(`  Run: npm run fix:constraints -- --apply`);
    } else {
      console.log(`  No category constraints. Good.`);
    }
  }

  // ── 2. What is pinned today ───────────────────────────────────
  let q = supabaseAdmin
    .from("products")
    .select("id, title, shopify_product_id")
    .eq("store_id", store.id)
    .not("shopify_product_id", "is", null);
  if (ONLY_PRODUCT) q = q.eq("id", ONLY_PRODUCT);
  const { data: products } = await q;

  console.log(`\nProducts on Shopify: ${products?.length ?? 0}`);

  for (const p of products ?? []) {
    const { data: jobs } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("module, colour_variant, shopify_media_id, version")
      .eq("store_id", store.id)
      .eq("product_id", p.id)
      .not("shopify_media_id", "is", null);

    const { buildImageSlotMetafields } = await import("@/lib/hub/image-slots");
    const would = buildImageSlotMetafields((jobs ?? []) as never);
    // The legacy mirror doubles the list; count only the canonical namespace.
    const slots = would.filter((m) => m.namespace === "custom").length;

    console.log(`\n  ${String(p.title ?? "").slice(0, 60)}`);
    console.log(`    ${slots}/${IMAGE_SLOT_DEFINITIONS.length} slots resolvable from the database`);

    if (!BACKFILL) continue;
    const res = await writeImageSlotMetafields(
      creds,
      p.shopify_product_id as string,
      (jobs ?? []) as never,
    );
    if (res.errors.length) {
      for (const e of res.errors) console.log(`    ERROR ${e}`);
    } else {
      console.log(`    pinned ${res.written} metafields`);
    }
  }

  if (!APPLY && !BACKFILL) {
    console.log(`\nNothing changed. Re-run with --apply --backfill to create the`);
    console.log(`definitions and pin the products above.`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
