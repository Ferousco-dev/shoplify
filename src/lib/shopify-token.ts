import { supabaseAdmin } from "@/lib/supabase-admin";

interface TokenEntry {
  accessToken: string;
  expiresAt: number;
}

// In-process cache: survives for the lifetime of the Next.js server process.
// In serverless (Vercel), each instance has its own cache — tokens are
// re-fetched on cold starts, which is fine.
const tokenCache = new Map<string, TokenEntry>();

/**
 * The token a merchant granted us by installing the app.
 *
 * This is the normal path. It is per store, it never expires, and it carries
 * exactly the scopes shown on the approve screen. Client credentials below is
 * the fallback for the single store this app was originally wired to by hand.
 */
async function storedToken(shopDomain: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("stores")
    .select("access_token_encrypted")
    .eq("shop_domain", shopDomain)
    .maybeSingle();

  // A database blip must not read as "no token" and silently send us down the
  // fallback: that turns an outage into a confusing permissions error.
  if (error) throw new Error(`could not read stored token: ${error.message}`);

  const token = (data?.access_token_encrypted as string | null) ?? null;
  return token && token.startsWith("shpat_") ? token : null;
}

/** Cheap liveness check, so a revoked token falls through instead of failing every call. */
async function tokenWorks(shopDomain: string, token: string): Promise<boolean> {
  try {
    const r = await fetch(`https://${shopDomain}/admin/oauth/access_scopes.json`, {
      headers: { "X-Shopify-Access-Token": token },
      cache: "no-store",
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function clientCredentialsToken(shopDomain: string): Promise<TokenEntry> {
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error(
      "No stored token for this shop, and SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET "
      + "are not set. Connect the store with Log in with Shopify.",
    );
  }

  const res = await fetch(
    `https://${shopDomain}/admin/oauth/access_token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "client_credentials",
      }),
      cache: "no-store",
    },
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Shopify token request failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }

  const data = (await res.json()) as {
    access_token: string;
    expires_in?: number;
  };

  if (!data.access_token) {
    throw new Error("Shopify token response did not include access_token");
  }

  // Refresh 60 seconds before actual expiry; default to 55 min if not provided.
  const expiresInSeconds = data.expires_in ?? 3600;
  const expiresAt = Date.now() + (expiresInSeconds - 60) * 1000;

  return { accessToken: data.access_token, expiresAt };
}

/**
 * Returns a valid access token for the given shop.
 *
 * Prefers the token the merchant granted at install. Falls back to client
 * credentials, which only works for a store this app was configured against
 * directly, and is what the original single-tenant setup used.
 *
 * A stored token that has been revoked falls through to the fallback rather
 * than breaking every call, because a merchant who reinstalls should recover
 * on their own.
 */
export async function getShopifyToken(shopDomain: string): Promise<string> {
  const cached = tokenCache.get(shopDomain);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.accessToken;
  }

  const granted = await storedToken(shopDomain);
  if (granted) {
    // Merchant-granted tokens do not expire. Re-check hourly so a revoked one
    // is noticed in reasonable time rather than being trusted forever.
    //
    // The liveness probe gets ONE retry: it is a plain network call, and a
    // single blip used to silently reroute an OAuth-installed store onto the
    // client-credentials fallback - which for such a store can only answer
    // app_not_installed. One dropped packet became a baffling OAuth error.
    if ((await tokenWorks(shopDomain, granted)) || (await tokenWorks(shopDomain, granted))) {
      tokenCache.set(shopDomain, { accessToken: granted, expiresAt: Date.now() + 3600_000 });
      return granted;
    }
  }

  try {
    const entry = await clientCredentialsToken(shopDomain);
    tokenCache.set(shopDomain, entry);
    return entry.accessToken;
  } catch (e) {
    const msg = (e as Error).message;
    if (granted && /app_not_installed/i.test(msg)) {
      // The truth for this store is about ITS token, not about the fallback app.
      throw new Error(
        `the stored token for ${shopDomain} stopped working (revoked, or Shopify was briefly unreachable), ` +
        `and the fallback app is not installed on that store. Reconnect it with Log in with Shopify. (${msg.slice(0, 120)})`,
      );
    }
    throw e;
  }
}

/** Clears the cached token for a shop (e.g. on disconnect). */
export function clearShopifyToken(shopDomain: string): void {
  tokenCache.delete(shopDomain);
}
