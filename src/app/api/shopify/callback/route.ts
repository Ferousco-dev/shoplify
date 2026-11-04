import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getSession } from "@/lib/session";
import { verifyShop } from "@/lib/shopify";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { clearShopifyToken } from "@/lib/shopify-token";
import {
  STATE_COOKIE,
  exchangeCodeForToken,
  missingScopes,
  normaliseShopDomain,
  verifyCallbackHmac,
} from "@/lib/shopify-oauth";

export const runtime = "nodejs";

/**
 * Step two of "Log in with Shopify".
 *
 * Shopify sends the merchant back here after they approve. We check the
 * request really came from Shopify, swap the one-time code for that store's
 * token, save it, and sign them in.
 *
 * Three things are verified before anything is written, in this order, because
 * each one is cheap and rules out a different way of being lied to:
 *
 *   1. the shop parameter is a real myshopify.com domain
 *   2. the HMAC matches, so Shopify signed these exact parameters
 *   3. the state matches the nonce we set, so this is our flow and not a replay
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const params = url.searchParams;

  const shopDomain = normaliseShopDomain(params.get("shop") ?? "");
  const code = params.get("code");
  const state = params.get("state");

  if (!shopDomain || !code || !state) {
    return fail("That sign in link was incomplete. Please start again.");
  }

  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return fail("This deployment is missing its Shopify app credentials.", 500);
  }

  if (!verifyCallbackHmac(params, clientSecret)) {
    return fail("That sign in link could not be verified. Please start again.");
  }

  // The nonce is bound to the shop it was issued for, so a callback cannot be
  // replayed against a different store with a state we already accepted.
  const cookie = req.headers.get("cookie") ?? "";
  const stored = readCookie(cookie, STATE_COOKIE);
  if (!stored || !timingSafeEquals(stored, `${state}:${shopDomain}`)) {
    return fail("That sign in attempt expired. Please start again.");
  }

  let accessToken: string;
  let granted: string[];
  try {
    const out = await exchangeCodeForToken({ shopDomain, clientId, clientSecret, code });
    accessToken = out.accessToken;
    granted = out.scopes;
  } catch (e) {
    return fail(`Shopify would not complete the connection. ${(e as Error).message}`, 502);
  }

  // A token that came back short is the failure that cost this project days:
  // it looks like success, and only shows up later as an empty page. Say so
  // now, while the person who can fix it is still looking at the screen.
  const missing = missingScopes(granted);

  let shopName = shopDomain;
  try {
    const shop = await verifyShop({ shopDomain, accessToken });
    shopName = shop.name || shopDomain;
  } catch {
    // Non fatal: the token works or the next call will say so plainly.
  }

  const { error } = await supabaseAdmin.from("stores").upsert(
    {
      name: shopName,
      shop_domain: shopDomain,
      is_active: true,
      access_token_encrypted: accessToken,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "shop_domain" },
  );
  if (error) return fail(`Connected, but the store could not be saved. ${error.message}`, 500);

  // Drop any cached token for this shop. The cache holds whatever worked
  // before the install - typically a client-credentials token WITHOUT the
  // newly granted scopes - for up to an hour on a warm instance, so the
  // merchant's fresh permissions would not take effect until it expired.
  clearShopifyToken(shopDomain);

  const session = await getSession();
  session.shopDomain = shopDomain;
  session.shopName = shopName;

  // Remember it so the picker can offer it later. Most recent first, and
  // de-duplicated so re-approving the same store does not stack up.
  const others = (session.connectedShops ?? []).filter((s) => s.domain !== shopDomain);
  session.connectedShops = [{ domain: shopDomain, name: shopName }, ...others].slice(0, 20);
  await session.save();

  // With more than one store approved, ask which to work on rather than
  // silently switching them to whichever they just happened to approve.
  const many = (session.connectedShops?.length ?? 0) > 1;
  const dest = new URL(many ? "/connect/choose" : "/dashboard", url.origin);
  dest.searchParams.set("connected", shopDomain);
  if (missing.length) dest.searchParams.set("missing_scopes", missing.join(","));

  const res = NextResponse.redirect(dest);
  res.cookies.delete(STATE_COOKIE);
  return res;
}

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function readCookie(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function timingSafeEquals(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
