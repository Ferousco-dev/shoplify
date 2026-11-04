import { createSign } from "crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Firebase Cloud Messaging (web push) — server side.
 *
 * Device tokens are registered from the browser (Settings → Enable push) and
 * stored per store in store_integrations (integration_type "fcm_tokens").
 * Sends use the FCM HTTP v1 API authenticated with a service-account JWT
 * (FIREBASE_SERVICE_ACCOUNT env = the service-account JSON, stringified).
 * Unconfigured → no-op, like every other notification channel.
 */

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw) as ServiceAccount;
    return sa.project_id && sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

// Cached OAuth access token (FCM scope), refreshed 60s before expiry.
let cachedToken: { token: string; expiresAt: number } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string | null> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${unsigned}.${signature}`,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) return null;
    cachedToken = { token: body.access_token, expiresAt: Date.now() + ((body.expires_in ?? 3600) - 60) * 1000 };
    return body.access_token;
  } catch {
    return null;
  }
}

export async function getFcmTokens(storeId: string): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", storeId)
    .eq("integration_type", "fcm_tokens")
    .maybeSingle();
  const tokens = (data?.config as { tokens?: string[] } | null)?.tokens ?? [];
  return tokens.filter(Boolean);
}

export async function saveFcmToken(storeId: string, token: string): Promise<void> {
  const existing = await getFcmTokens(storeId);
  const tokens = [...new Set([...existing, token])].slice(-10); // keep last 10 devices
  await supabaseAdmin.from("store_integrations").upsert(
    {
      store_id: storeId,
      integration_type: "fcm_tokens",
      config: { tokens },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "store_id,integration_type" },
  );
}

async function removeFcmToken(storeId: string, token: string): Promise<void> {
  const tokens = (await getFcmTokens(storeId)).filter((t) => t !== token);
  await supabaseAdmin
    .from("store_integrations")
    .update({ config: { tokens }, updated_at: new Date().toISOString() })
    .eq("store_id", storeId)
    .eq("integration_type", "fcm_tokens");
}

/** True when FCM can actually send (service account configured). */
export function fcmConfigured(): boolean {
  return !!serviceAccount();
}

/**
 * Send a push notification to every registered device of a store.
 * Best-effort: dead tokens are pruned, errors never propagate.
 */
export async function sendFcmToStore(
  storeId: string,
  notification: { title: string; body: string; link?: string },
): Promise<void> {
  const sa = serviceAccount();
  if (!sa) return;
  const tokens = await getFcmTokens(storeId);
  if (!tokens.length) return;
  const auth = await accessToken(sa);
  if (!auth) return;

  await Promise.all(
    tokens.map(async (token) => {
      try {
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: notification.title, body: notification.body },
                webpush: {
                  fcm_options: notification.link ? { link: notification.link } : undefined,
                  notification: { icon: "/favicon.ico" },
                },
              },
            }),
          },
        );
        // 404/410 = token no longer valid → prune it.
        if (res.status === 404 || res.status === 400) await removeFcmToken(storeId, token);
      } catch {
        /* best-effort */
      }
    }),
  );
}

export type TestPushResult = {
  ok: boolean;
  reason?: "not_configured" | "no_tokens" | "auth_failed";
  tokenCount: number;
  delivered: number;
  failed: number;
};

/**
 * Send a one-off test push and report exactly what happened — unlike
 * sendFcmToStore (which is best-effort and silent), this surfaces why a push
 * did or didn't land so "confirm a real device push" is a single click.
 */
export async function sendTestPush(storeId: string): Promise<TestPushResult> {
  const sa = serviceAccount();
  if (!sa) return { ok: false, reason: "not_configured", tokenCount: 0, delivered: 0, failed: 0 };
  const tokens = await getFcmTokens(storeId);
  if (!tokens.length) return { ok: false, reason: "no_tokens", tokenCount: 0, delivered: 0, failed: 0 };
  const auth = await accessToken(sa);
  if (!auth) return { ok: false, reason: "auth_failed", tokenCount: tokens.length, delivered: 0, failed: 0 };

  let delivered = 0;
  let failed = 0;
  await Promise.all(
    tokens.map(async (token) => {
      try {
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: "Alivio Hub test", body: "Device push is working — you'll get alerts when images are ready." },
                webpush: { fcm_options: { link: "/dashboard/hub" }, notification: { icon: "/favicon.ico" } },
              },
            }),
          },
        );
        if (res.ok) delivered++;
        else {
          failed++;
          if (res.status === 404 || res.status === 400) await removeFcmToken(storeId, token);
        }
      } catch {
        failed++;
      }
    }),
  );
  return { ok: delivered > 0, tokenCount: tokens.length, delivered, failed };
}
