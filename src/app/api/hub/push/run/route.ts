import { NextResponse, after } from "next/server";
import { pushNextApproved } from "@/lib/hub/push";

export const runtime = "nodejs";
// Alt text (~3s) + Shopify attach + rendition export per image, well under 300s.
export const maxDuration = 300;

/**
 * Internal worker: push one approved image to Shopify, then chain to the next
 * until every approved image for the product is live.
 */
export async function POST(req: Request) {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  if (!secret || req.headers.get("x-runner-secret") !== secret) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { storeId?: string; productId?: string };
  if (!body.storeId || !body.productId) {
    return NextResponse.json({ error: "storeId + productId required" }, { status: 400 });
  }

  const result = await pushNextApproved(body.storeId, body.productId);

  if (result.remaining) {
    const origin = new URL(req.url).origin;
    after(async () => {
      await fetch(`${origin}/api/hub/push/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-runner-secret": secret },
        body: JSON.stringify({ storeId: body.storeId, productId: body.productId }),
      }).catch((e) => console.error(`[hub-push] chain failed:`, e));
    });
  }

  return NextResponse.json(result);
}
