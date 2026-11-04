import crypto from "node:crypto";

/**
 * Shopify OAuth: the "Log in with Shopify" install flow.
 *
 * A merchant clicks one button, sees one screen listing what the app wants,
 * and approves. They never open a developer dashboard, never pick a scope and
 * never release a version. We declare the permissions here, in code, once, so
 * the only person who can get them wrong is us.
 *
 * The flow:
 *
 *   /api/shopify/install?shop=x.myshopify.com
 *      → redirect to Shopify's approve screen
 *   merchant approves
 *      → Shopify redirects to /api/shopify/callback?code=…&hmac=…&state=…
 *      → we verify, swap the code for that store's token, and save it
 *
 * The code is single use and short lived, so a failure anywhere means start
 * again rather than retry.
 */

/** Exactly what this product touches. Nothing wider: the tokens live on a server. */
export const OAUTH_SCOPES = [
  "read_products", "write_products",
  "read_files", "write_files",
  "read_product_listings", "write_product_listings",
  "read_product_feeds", "write_product_feeds",
  "read_themes", "write_themes",
].join(",");

/** Cookie holding the one-time nonce, so a callback cannot be forged or replayed. */
export const STATE_COOKIE = "alivio_oauth_state";

/**
 * Accept what a merchant would actually type and return a real shop domain.
 *
 * Anything that is not <handle>.myshopify.com is rejected. This is the check
 * that stops `?shop=evil.com` turning our install route into an open redirect,
 * so it stays strict on purpose.
 */
export function normaliseShopDomain(input: string): string | null {
  let s = String(input || "").trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^https?:\/\//, "").replace(/\/+$/, "");

  // https://admin.shopify.com/store/my-store → my-store
  const admin = s.match(/^admin\.shopify\.com\/store\/([^/]+)/);
  if (admin) s = admin[1];

  s = s.split("/")[0].split("?")[0];
  if (!s.includes(".")) s = `${s}.myshopify.com`;

  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s) ? s : null;
}

/** Where to send the merchant to approve. */
export function buildInstallUrl(opts: {
  shopDomain: string;
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const q = new URLSearchParams({
    client_id: opts.clientId,
    scope: OAUTH_SCOPES,
    redirect_uri: opts.redirectUri,
    state: opts.state,
  });
  return `https://${opts.shopDomain}/admin/oauth/authorize?${q.toString()}`;
}

/**
 * Verify Shopify actually sent this callback.
 *
 * Every parameter except `hmac` is signed with the app secret. Without this
 * check anyone who knows the callback URL could hand us a shop domain and a
 * code of their choosing, so it is not optional.
 */
export function verifyCallbackHmac(params: URLSearchParams, clientSecret: string): boolean {
  const supplied = params.get("hmac");
  if (!supplied) return false;

  const message = [...params.entries()]
    .filter(([k]) => k !== "hmac" && k !== "signature")
    .map(([k, v]) => [k, v] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const digest = crypto.createHmac("sha256", clientSecret).update(message).digest("hex");

  // Timing safe, and length checked first because timingSafeEqual throws on a
  // length mismatch rather than returning false.
  const a = Buffer.from(digest, "utf8");
  const b = Buffer.from(supplied, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Swap the one-time code for that store's permanent access token. */
export async function exchangeCodeForToken(opts: {
  shopDomain: string;
  clientId: string;
  clientSecret: string;
  code: string;
}): Promise<{ accessToken: string; scopes: string[] }> {
  const res = await fetch(`https://${opts.shopDomain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      code: opts.code,
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`token exchange failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }

  const data = (await res.json()) as { access_token?: string; scope?: string };
  if (!data.access_token) throw new Error("token exchange returned no access_token");

  return {
    accessToken: data.access_token,
    scopes: (data.scope ?? "").split(",").filter(Boolean),
  };
}

/** The scopes we asked for that the token did not come back with. */
export function missingScopes(granted: string[]): string[] {
  return OAUTH_SCOPES.split(",").filter((s) => !granted.includes(s));
}
