import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

/**
 * Sign out of this browser.
 *
 * Deliberately NOT the same as /api/shopify/disconnect, which marks the store
 * inactive and drops its cached token. Signing out should not uninstall
 * anything: the app is still installed on the store, the merchant's token is
 * still valid, and signing back in should just work.
 *
 * So this only destroys the session, which also clears the approved-store list
 * that the picker reads. Somebody else on the same machine does not inherit a
 * list of stores they can switch into.
 */
export async function POST() {
  const session = await getSession();
  session.destroy();
  const res = NextResponse.json({ ok: true });
  res.cookies.delete("alivio_shopify_session");
  return res;
}

export async function GET(req: Request) {
  const session = await getSession();
  session.destroy();
  const origin = new URL(req.url).origin;
  const res = NextResponse.redirect(`${origin}/?logged_out=1`);
  res.cookies.delete("alivio_shopify_session");
  return res;
}
