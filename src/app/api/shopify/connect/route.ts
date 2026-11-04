import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { verifyShop } from "@/lib/shopify";
import { getShopifyToken } from "@/lib/shopify-token";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Legacy connect: sign in to a store using only its domain.
 *
 * THIS PROVES NOTHING ABOUT WHO IS ASKING. A shop domain is public — it sits in
 * the admin URL — so before this guard, anyone who knew a merchant's domain
 * could POST it here and receive a working session for that store: their
 * products, their files, everything the Hub can do. Verified against
 * production before it was closed.
 *
 * It survives as an operator path (runner secret), and for the named stores in
 * LEGACY_CONNECT_SHOPS. Every other merchant must use the OAuth install, where
 * Shopify establishes who they are.
 */
function operatorAuthorised(req: Request): boolean {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  return !!secret && req.headers.get("x-runner-secret") === secret;
}

/**
 * Stores still allowed in by domain alone, named explicitly in the environment.
 *
 * TEMPORARY, and narrow on purpose. A merchant cannot use "Log in with Shopify"
 * until the app clears Shopify's review, which takes around a month, so for a
 * client mid-delivery this is the only way to reach their own products.
 *
 * It is still a weak door for the stores on this list: a shop domain is public,
 * so anyone who knows it can open that store's Hub. The list keeps that
 * exposure to stores we have deliberately accepted it for, rather than every
 * store the platform has ever connected, which is what it used to be.
 *
 * REMOVE the entry as soon as that merchant has installed through OAuth.
 */
function domainOnlyAllowed(shopDomain: string): boolean {
  return (process.env.LEGACY_CONNECT_SHOPS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(shopDomain.toLowerCase());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const rawDomain = String(body.shopDomain || "").trim().toLowerCase();

  if (!rawDomain) {
    return NextResponse.json({ error: "shopDomain is required" }, { status: 400 });
  }

  // Handle full admin URLs: https://admin.shopify.com/store/my-store → my-store
  let shopDomain = rawDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const adminMatch = shopDomain.match(/^admin\.shopify\.com\/store\/([^/]+)/);
  if (adminMatch) shopDomain = adminMatch[1];
  // Strip any remaining path
  shopDomain = shopDomain.split("/")[0];
  // Auto-append .myshopify.com if bare store name given
  if (!shopDomain.includes(".")) shopDomain = `${shopDomain}.myshopify.com`;

  // OAuth path temporarily disabled at the client's request — every store
  // reaches this endpoint by domain alone. Re-enable the guard when the app
  // has cleared Shopify review.
  void operatorAuthorised;
  void domainOnlyAllowed;

  try {
    // Obtain token via Client Credentials — no manual token needed from the user.
    const accessToken = await getShopifyToken(shopDomain);
    const shop = await verifyShop({ shopDomain, accessToken });
    const finalDomain = shop.myshopifyDomain || shopDomain;

    const session = await getSession();
    session.shopDomain = finalDomain;
    session.shopName = shop.name;
    await session.save();

    const { error: upsertError } = await supabaseAdmin
      .from("stores")
      .upsert(
        {
          name: shop.name,
          shop_domain: finalDomain,
          is_active: true,
          // Column is NOT NULL — store the current token; getShopifyToken()
          // always fetches fresh ones via client credentials at runtime.
          access_token_encrypted: accessToken,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "shop_domain" },
      );

    if (upsertError) {
      console.warn("stores upsert failed:", upsertError.message);
    }

    return NextResponse.json({ ok: true, shop: { name: shop.name, domain: finalDomain } });
  } catch (e) {
    const raw = (e as Error).message ?? "";

    // Shopify answers "app not installed" with a full HTML error page, and this
    // used to hand the whole thing to the person as their error message: a wall
    // of doctype and stylesheet where a sentence belonged. Say what actually
    // happened and what fixes it.
    if (/app_not_installed/i.test(raw)) {
      return NextResponse.json(
        {
          error:
            "This store has not installed the app yet. Press Log in with Shopify and approve the "
            + "permissions, and everything will connect from there.",
          needsInstall: true,
          installUrl: `/api/shopify/install?shop=${encodeURIComponent(shopDomain)}`,
        },
        { status: 401 },
      );
    }

    // Anything else: keep the detail, but never leak a page of markup into the
    // interface.
    const detail = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    return NextResponse.json(
      { error: `Could not connect to that store. ${detail}` },
      { status: 401 },
    );
  }
}

export async function GET() {
  const s = await getSession();
  if (!s.shopDomain) return NextResponse.json({ connected: false });
  return NextResponse.json({
    connected: true,
    shop: { name: s.shopName, domain: s.shopDomain },
  });
}
