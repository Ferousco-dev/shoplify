import { NextResponse } from "next/server";
import {
  getSession,
  ensureLocalStore,
  LOCAL_MODE,
  LOCAL_SHOP_DOMAIN,
} from "@/lib/session";

/**
 * Enter local testing mode. Provisions the synthetic local store and marks the
 * session as connected to it — no Shopify OAuth. Only works when LOCAL_MODE=1.
 */
async function enterLocal(): Promise<void> {
  await ensureLocalStore();
  const session = await getSession();
  session.shopDomain = LOCAL_SHOP_DOMAIN;
  session.shopName = "Local Dev";
  await session.save();
}

export async function POST() {
  if (!LOCAL_MODE) {
    return NextResponse.json({ error: "LOCAL_MODE is not enabled" }, { status: 403 });
  }
  try {
    await enterLocal();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * GET auto-enters and lands on the dashboard — used so the app skips the manual
 * "Enter local test mode" step entirely when LOCAL_MODE is on.
 */
export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  if (!LOCAL_MODE) return NextResponse.redirect(`${origin}/`);
  try {
    await enterLocal();
    return NextResponse.redirect(`${origin}/dashboard`);
  } catch {
    // Provisioning failed — fall back to the landing so we never loop.
    return NextResponse.redirect(`${origin}/?localerror=1`);
  }
}
