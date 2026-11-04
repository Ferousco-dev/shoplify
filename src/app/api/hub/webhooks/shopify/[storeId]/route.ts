import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  verifyShopifyWebhook,
  mapShopifyProduct,
  type ShopifyProductPayload,
} from "@/lib/hub/shopify-webhook";
import { handleShopifyProductEvent } from "@/lib/hub/ingest";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Shopify product webhook receiver (products/create, products/update).
 *
 * Shopify requires a 2xx within ~5s, so we verify + parse synchronously, ack
 * immediately, and run the ingest in `after()` (which survives on Vercel after
 * the response is sent — see the airtable/sheets webhooks).
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ storeId: string }> },
) {
  const { storeId } = await params;

  // Must verify against the RAW body, before JSON parsing.
  const raw = await req.text();
  const secret = process.env.SHOPIFY_CLIENT_SECRET || "";
  const hmac = req.headers.get("x-shopify-hmac-sha256");
  if (!verifyShopifyWebhook(raw, hmac, secret)) {
    return NextResponse.json({ error: "Invalid HMAC" }, { status: 401 });
  }

  let payload: ShopifyProductPayload;
  try {
    payload = JSON.parse(raw) as ShopifyProductPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Confirm the store exists + is active. Cross-check the shop domain header so
  // a webhook can't be replayed against a different store's id.
  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("id, shop_domain, is_active")
    .eq("id", storeId)
    .maybeSingle();
  if (!store || !store.is_active) {
    return NextResponse.json({ error: "Store not found or inactive" }, { status: 404 });
  }
  const shopHeader = req.headers.get("x-shopify-shop-domain");
  if (shopHeader && store.shop_domain && shopHeader !== store.shop_domain) {
    return NextResponse.json({ error: "Shop domain mismatch" }, { status: 401 });
  }

  const mapped = mapShopifyProduct(payload);
  const topic = req.headers.get("x-shopify-topic") || "unknown";

  // Unpublished products are NOT dropped here: handleShopifyProductEvent
  // routes them to a Draft shell (visible in the hub, no scrape, no
  // generation), which is the spec's Status Flow. This route used to filter
  // them out first, which made that branch unreachable and meant a merchant's
  // draft products never appeared at all.
  after(async () => {
    try {
      await handleShopifyProductEvent(storeId, mapped);
      console.log(`[hub-webhook] ${topic} handled (sku ${mapped.sku ?? "none"})`);
    } catch (e) {
      console.error(`[hub-webhook] handling failed for store ${storeId}:`, e);
    }
  });

  return NextResponse.json({ ok: true, topic, sku: mapped.sku });
}
