import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { shopifyGql } from "@/lib/shopify";

export const runtime = "nodejs";

const TOPICS = ["PRODUCTS_CREATE", "PRODUCTS_UPDATE"] as const;

const SUBSCRIPTION_CREATE = `
mutation webhookSubscriptionCreate($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) {
    webhookSubscription { id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } }
    userErrors { field message }
  }
}`;

const SUBSCRIPTIONS_LIST = `
query {
  webhookSubscriptions(first: 50) {
    edges { node { id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } } }
  }
}`;

function callbackUrl(storeId: string, req: Request): string {
  const origin =
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : new URL(req.url).origin);
  return `${origin}/api/hub/webhooks/shopify/${storeId}`;
}

/** List currently-registered product webhooks for this store. */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const creds = { shopDomain: auth.shopDomain, accessToken: auth.accessToken };
  const data = await shopifyGql<{
    webhookSubscriptions: {
      edges: Array<{
        node: { id: string; topic: string; endpoint: { callbackUrl?: string } };
      }>;
    };
  }>(creds, SUBSCRIPTIONS_LIST);

  return NextResponse.json({
    expectedCallback: callbackUrl(auth.storeId, req),
    subscriptions: data.webhookSubscriptions.edges.map((e) => ({
      id: e.node.id,
      topic: e.node.topic,
      callbackUrl: e.node.endpoint?.callbackUrl,
    })),
  });
}

/** Register products/create + products/update webhooks pointing at our receiver. */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const creds = { shopDomain: auth.shopDomain, accessToken: auth.accessToken };
  const url = callbackUrl(auth.storeId, req);

  const results: Array<{ topic: string; ok: boolean; id?: string; error?: string }> = [];
  for (const topic of TOPICS) {
    try {
      const data = await shopifyGql<{
        webhookSubscriptionCreate: {
          webhookSubscription: { id: string } | null;
          userErrors: Array<{ message: string }>;
        };
      }>(creds, SUBSCRIPTION_CREATE, {
        topic,
        sub: { callbackUrl: url, format: "JSON" },
      });
      const errs = data.webhookSubscriptionCreate.userErrors;
      if (errs?.length) {
        // "already exists" is not a failure — the webhook is registered.
        const msg = errs.map((e) => e.message).join("; ");
        results.push({ topic, ok: /already/i.test(msg), error: msg });
      } else {
        results.push({
          topic,
          ok: true,
          id: data.webhookSubscriptionCreate.webhookSubscription?.id,
        });
      }
    } catch (e) {
      results.push({ topic, ok: false, error: (e as Error).message });
    }
  }

  const allOk = results.every((r) => r.ok);
  return NextResponse.json({ ok: allOk, callbackUrl: url, results }, { status: allOk ? 200 : 207 });
}
