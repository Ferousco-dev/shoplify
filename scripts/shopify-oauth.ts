/**
 * Get a fresh Admin API access token (shpat_) by hand, the Postman way.
 *
 *   npm run shopify:oauth                 # step 1: print the approve link
 *   npm run shopify:oauth -- <code>       # step 2: swap the code for a token
 *
 * Why this exists: the store's app now lives in Shopify's Dev Dashboard, which
 * does not hand out an Admin token directly. The only way to mint one is the
 * OAuth install: approve in the browser, then exchange the one-time code for a
 * token. Step 2 also prints the scopes the token actually carries, because a
 * token silently keeps whatever the app declared at approval time and that is
 * the exact trap that cost us a day.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

/** Exactly what this automation touches. Nothing wider: the token lives on a server. */
const SCOPES = [
  "read_products", "write_products",
  "read_files", "write_files",
  "read_product_listings", "write_product_listings",
  "read_product_feeds", "write_product_feeds",
  "read_themes", "write_themes",
].join(",");

const SHOP = process.env.SHOPIFY_STORE || "apywtr-kj.myshopify.com";
const REDIRECT = process.env.SHOPIFY_OAUTH_REDIRECT || "https://shoplify-sigma.vercel.app/";

async function main() {
  const id = process.env.SHOPIFY_CLIENT_ID;
  const secret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!id || !secret) throw new Error("SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET must be in .env");

  const code = process.argv[2];

  if (!code) {
    const url = `https://${SHOP}/admin/oauth/authorize`
      + `?client_id=${encodeURIComponent(id)}`
      + `&scope=${encodeURIComponent(SCOPES)}`
      + `&redirect_uri=${encodeURIComponent(REDIRECT)}`
      + `&state=alivio${Math.abs(Number(process.env.OAUTH_NONCE ?? 1))}`;
    console.log(`\nSTEP 1. Open this while logged into the store, and approve:\n`);
    console.log(url);
    console.log(`\nThe browser then lands on ${REDIRECT} with ?code=... in the address bar.`);
    console.log(`Copy that code and run:\n\n  npm run shopify:oauth -- <code>\n`);
    console.log(`Note: ${REDIRECT} must be listed in the app's redirect URLs, or Shopify refuses.`);
    return;
  }

  // A code is single use and expires quickly, so a failure here means go back to step 1.
  const r = await fetch(`https://${SHOP}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: id, client_secret: secret, code }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`exchange failed ${r.status}: ${body.slice(0, 300)}`);

  const j = JSON.parse(body) as { access_token: string; scope?: string };
  const granted = (j.scope ?? "").split(",").filter(Boolean).sort();

  console.log(`\nTOKEN (put this in .env as SHOPIFY_ADMIN_TOKEN):\n`);
  console.log(j.access_token);
  console.log(`\nscopes granted (${granted.length}):`);
  for (const s of granted) console.log(`  ${s}`);
  console.log(`\nread_themes  : ${granted.includes("read_themes") ? "YES" : "NO"}`);
  console.log(`write_themes : ${granted.includes("write_themes") ? "YES" : "NO"}`);
}

main().catch((e) => { console.error(`\nFAILED: ${(e as Error).message}`); process.exit(1); });
