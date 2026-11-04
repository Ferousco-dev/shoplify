/**
 * Delete the temporary `alivio.*` mirror from products already pushed.
 *
 *   npm run legacy:strip                  # report only, writes nothing
 *   npm run legacy:strip -- --delete      # actually remove them
 *   npm run legacy:strip -- --delete --product <shopifyProductId>
 *
 * The mirror exists so the un-repointed theme renders. Once the theme reads
 * `custom.alivio_*`, the copies are dead weight: two values per field with
 * nothing keeping them equal.
 *
 * ORDER MATTERS. Repoint the theme FIRST and confirm the page still renders,
 * THEN strip. Doing it the other way round blanks the live product pages, which
 * is the exact failure this whole mirror was built to avoid.
 *
 * Dry run by default, because this deletes data on a live store.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const DELETE = process.argv.includes("--delete");
const pIdx = process.argv.indexOf("--product");
const ONLY = pIdx > -1 ? process.argv[pIdx + 1] : null;

async function main() {
  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const { getShopifyToken } = await import("@/lib/shopify-token");
  const { shopifyGql } = await import("@/lib/shopify");
  const { LEGACY_METAFIELD_NAMESPACE, mirrorLegacyNamespace } = await import("@/lib/hub/spec");

  // Stripping while the pipeline still writes the mirror just recreates it on
  // the next push, so refuse rather than do half a job.
  if (mirrorLegacyNamespace() && DELETE) {
    throw new Error(
      "the mirror is still ON. Set ALIVIO_MIRROR_LEGACY_NAMESPACE=false first, "
      + "or the next push writes these fields straight back.",
    );
  }

  const { data: store } = await supabaseAdmin
    .from("stores").select("shop_domain").eq("shop_domain", "apywtr-kj.myshopify.com").single();
  const shopDomain = store!.shop_domain as string;
  const creds = { shopDomain, accessToken: await getShopifyToken(shopDomain) };

  const { data: products } = await supabaseAdmin
    .from("products").select("id, title, shopify_product_id").not("shopify_product_id", "is", null);

  const targets = (products ?? []).filter(
    (p) => !ONLY || String(p.shopify_product_id) === String(ONLY));
  if (!targets.length) throw new Error("no pushed products found");

  console.log(`${DELETE ? "DELETING" : "DRY RUN, nothing will be written"}\n`);
  let found = 0;
  let removed = 0;

  for (const p of targets) {
    const gid = `gid://shopify/Product/${p.shopify_product_id}`;
    const q = await shopifyGql<{ product: { metafields: { nodes: Array<{ id: string; key: string }> } } }>(
      creds,
      `query($id:ID!,$ns:String!){ product(id:$id){ metafields(first:250, namespace:$ns){ nodes{ id key } } } }`,
      { id: gid, ns: LEGACY_METAFIELD_NAMESPACE },
    );
    const nodes = q.product?.metafields?.nodes ?? [];
    found += nodes.length;
    console.log(`${String(p.title).slice(0, 52).padEnd(54)} ${nodes.length} legacy field(s)`);
    if (!DELETE || !nodes.length) continue;

    // metafieldsDelete takes 25 at a time.
    for (let i = 0; i < nodes.length; i += 25) {
      const batch = nodes.slice(i, i + 25);
      const r = await shopifyGql<{ metafieldsDelete: { userErrors: Array<{ message: string }> } }>(
        creds,
        `mutation d($mf:[MetafieldIdentifierInput!]!){ metafieldsDelete(metafields:$mf){ userErrors{ message } } }`,
        { mf: batch.map((n) => ({ ownerId: gid, namespace: LEGACY_METAFIELD_NAMESPACE, key: n.key })) },
      );
      const errs = r.metafieldsDelete.userErrors;
      if (errs.length) console.log(`   ERROR ${errs[0].message.slice(0, 90)}`);
      else removed += batch.length;
    }
  }

  console.log(`\n${found} legacy field(s) across ${targets.length} product(s)`);
  if (DELETE) console.log(`${removed} removed`);
  else console.log(`re-run with --delete to remove them`);
}

main().catch((e) => { console.error(`\nFAILED: ${(e as Error).message}`); process.exit(1); });
