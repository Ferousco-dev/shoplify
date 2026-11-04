import { NextResponse } from "next/server";
import crypto from "node:crypto";
import {
  STATE_COOKIE,
  buildInstallUrl,
  normaliseShopDomain,
} from "@/lib/shopify-oauth";

export const runtime = "nodejs";

/**
 * Step one of "Log in with Shopify".
 *
 *   GET /api/shopify/install?shop=alivio.myshopify.com
 *
 * Sends the merchant to Shopify's approve screen. Everything they need to
 * decide is on that one screen, and nothing about this route touches their
 * store: it only builds a URL and sets a nonce.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const shopDomain = normaliseShopDomain(url.searchParams.get("shop") ?? "");

  // A domain we do not recognise never becomes a redirect. This is the guard
  // that stops the route being used to bounce people to an arbitrary site.
  if (!shopDomain) {
    return NextResponse.json(
      { error: "Enter your store address, for example my-store.myshopify.com" },
      { status: 400 },
    );
  }

  const clientId = process.env.SHOPIFY_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json({ error: "SHOPIFY_CLIENT_ID is not set" }, { status: 500 });
  }

  const redirectUri = `${appOrigin(req)}/api/shopify/callback`;
  const state = crypto.randomBytes(24).toString("hex");

  const res = NextResponse.redirect(
    buildInstallUrl({ shopDomain, clientId, redirectUri, state }),
  );

  // The callback compares this against the state Shopify echoes back, which is
  // what makes a forged or replayed callback fail. Short lived and host only.
  res.cookies.set(STATE_COOKIE, `${state}:${shopDomain}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60,
  });

  return res;
}

/**
 * The origin Shopify should send the merchant back to.
 *
 * The REQUEST wins, so localhost, a preview deployment and production each get
 * a callback that points at themselves. Reading NEXT_PUBLIC_APP_URL here sent
 * a merchant installing from a dev machine to the live site instead, which
 * looks like the flow simply hanging.
 *
 * SHOPIFY_APP_URL overrides it, for the case where the app sits behind a proxy
 * whose forwarded headers cannot be trusted.
 */
function appOrigin(req: Request): string {
  const override = process.env.SHOPIFY_APP_URL;
  if (override) return override.replace(/\/+$/, "");
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return `${proto}://${host}`;
}
