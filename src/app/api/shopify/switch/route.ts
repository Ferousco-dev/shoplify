import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { normaliseShopDomain } from "@/lib/shopify-oauth";

export const runtime = "nodejs";

/**
 * Switch which approved store the session is working on.
 *
 * The guard is the whole point: a domain is only accepted if it is already in
 * this session's approved list. Without that, posting any shop domain here
 * would hand the caller another merchant's store, since the token for it is
 * sitting in the database and would be looked up quite happily.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const wanted = normaliseShopDomain(String(body.shopDomain ?? ""));
  if (!wanted) return NextResponse.json({ error: "Unknown store" }, { status: 400 });

  const session = await getSession();
  const match = (session.connectedShops ?? []).find((s) => s.domain === wanted);
  if (!match) {
    return NextResponse.json(
      { error: "That store has not been connected in this browser." },
      { status: 403 },
    );
  }

  session.shopDomain = match.domain;
  session.shopName = match.name;
  await session.save();

  return NextResponse.json({ ok: true, shop: match });
}
