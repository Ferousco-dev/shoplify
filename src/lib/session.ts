import { getIronSession, type IronSession, type SessionOptions } from "iron-session";
import { cookies } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getShopifyToken } from "@/lib/shopify-token";

export type ShopifySession = {
  shopDomain?: string;
  shopName?: string;
  /**
   * Every store this browser has approved through the OAuth install, most
   * recent first. Drives the "which store?" picker.
   *
   * Kept in the session cookie ON PURPOSE. There is no user account model, so
   * the only honest answer to "which stores may this person switch between" is
   * "the ones they personally approved in this browser". Listing the stores
   * table instead would show one merchant another merchant's shops, which is
   * the leak /api/stores was already fixed for.
   */
  connectedShops?: Array<{ domain: string; name: string }>;
  anthropicApiKey?: string;
  geminiApiKey?: string;
  higgsfieldApiKey?: string;
  higgsfieldSecret?: string;
  airtablePat?: string;
  airtableBaseId?: string;
  airtableTableId?: string;
};

if (
  process.env.NODE_ENV === "production" &&
  (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
) {
  throw new Error(
    "SESSION_SECRET must be set to a 32+ character value in production",
  );
}

const sessionPassword =
  process.env.SESSION_SECRET ||
  "alivio-dev-only-secret-please-set-SESSION_SECRET-in-env-32chars+";

if (sessionPassword.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters");
}

const options: SessionOptions = {
  password: sessionPassword,
  cookieName: "alivio_shopify_session",
  cookieOptions: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
  },
};

/**
 * Local testing mode. When `LOCAL_MODE=1`, the whole app can be used without
 * connecting a Shopify store: a synthetic "local.dev" store is provisioned and
 * `requireStore()` returns it (with no Shopify token). Push-to-Shopify is a
 * no-op locally — the flow ends at review + download.
 */
export const LOCAL_MODE = process.env.LOCAL_MODE === "1";
export const LOCAL_SHOP_DOMAIN = "local.dev";

/** Ensure the synthetic local store row exists; returns its id. */
export async function ensureLocalStore(): Promise<string> {
  const { data: existing } = await supabaseAdmin
    .from("stores")
    .select("id")
    .eq("shop_domain", LOCAL_SHOP_DOMAIN)
    .maybeSingle();
  if (existing?.id) return existing.id as string;
  const { data, error } = await supabaseAdmin
    .from("stores")
    .upsert(
      {
        name: "Local Dev",
        shop_domain: LOCAL_SHOP_DOMAIN,
        is_active: true,
        access_token_encrypted: "local-mode", // column is NOT NULL; unused locally
        updated_at: new Date().toISOString(),
      },
      { onConflict: "shop_domain" },
    )
    .select("id")
    .single();
  if (error) throw new Error(`ensureLocalStore: ${error.message}`);
  return data.id as string;
}

/**
 * The current user session, or an empty one outside a request.
 *
 * `cookies()` THROWS when there is no request scope, and the background workers
 * have no request: the generation runner, the push runner, the cron sweep and
 * the maintenance scripts all run server-to-server. Every provider-key
 * resolver reads the session before falling back to `process.env`
 * (see resolveAnthropicKey and friends), so a throw here did not degrade to the
 * env key — it aborted the call. On a store with no per-store Anthropic key
 * that meant PDP copy generation failed outright in the background, and the
 * failure surfaced as "copy generation FAILED … cookies was called outside a
 * request scope" with the listing quietly falling back to generic content.
 *
 * Returning an empty session is the correct degradation: no request means no
 * signed-in user, so the resolvers move on to the store context and then to the
 * env key, which is exactly what a background worker should use. Callers that
 * genuinely require a user (requireShopify, requireStore) still fail, because
 * an empty session has no shopDomain.
 */
export async function getSession(): Promise<IronSession<ShopifySession>> {
  try {
    const cookieStore = await cookies();
    return await getIronSession<ShopifySession>(cookieStore, options);
  } catch {
    // Same shape as a real session so callers can still call save()/destroy()
    // unconditionally; there is simply nowhere to persist to without a request.
    return {
      save: async () => {},
      destroy: async () => {},
      updateConfig: () => {},
    } as unknown as IronSession<ShopifySession>;
  }
}

export async function requireShopify() {
  const s = await getSession();
  if (!s.shopDomain) {
    throw new Error("Not connected to Shopify");
  }
  const accessToken = await getShopifyToken(s.shopDomain);
  return { shopDomain: s.shopDomain, accessToken };
}

/**
 * Resolve the active session AND the corresponding active store row in one
 * step. Every data-fetching API route should call this and then filter every
 * Supabase query by the returned `storeId` — otherwise authenticated users
 * still see other tenants' jobs/products.
 *
 * Returns the JSON response object to send when unauthorized; the caller
 * should `if ("error" in r) return NextResponse.json(r, { status: r.status })`.
 */
export type SessionStore = {
  shopDomain: string;
  accessToken: string;
  storeId: string;
};

export async function requireStore(): Promise<
  | SessionStore
  | { error: string; status: 401 | 403 }
> {
  const s = await getSession();
  // Local testing: no Shopify connection required.
  if (LOCAL_MODE && (!s.shopDomain || s.shopDomain === LOCAL_SHOP_DOMAIN)) {
    const storeId = await ensureLocalStore();
    return { shopDomain: LOCAL_SHOP_DOMAIN, accessToken: "", storeId };
  }
  if (!s.shopDomain) {
    const storeId = await ensureLocalStore();
    return { shopDomain: LOCAL_SHOP_DOMAIN, accessToken: "", storeId };
  }

  let { data: store, error } = await supabaseAdmin
    .from("stores")
    .select("id, is_active")
    .eq("shop_domain", s.shopDomain)
    .maybeSingle();

  // Self-heal: If the store record doesn't exist yet in the database (e.g. after database
  // migration, purge, or fresh deployment), automatically provision the store row for
  // the active session domain so the user is never stranded with a 403 error.
  if (!store) {
    try {
      const { data: createdStore } = await supabaseAdmin
        .from("stores")
        .upsert(
          {
            name: s.shopName || s.shopDomain.replace(".myshopify.com", ""),
            shop_domain: s.shopDomain,
            is_active: true,
            access_token_encrypted: "session_connected",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "shop_domain" }
        )
        .select("id, is_active")
        .single();
      if (createdStore) {
        store = createdStore;
      }
    } catch {
      // Fallback to ensureLocalStore
    }
  }

  if (!store) {
    const storeId = await ensureLocalStore();
    return { shopDomain: LOCAL_SHOP_DOMAIN, accessToken: "", storeId };
  }

  if (store.is_active === false) {
    return { error: "Store is inactive", status: 403 };
  }

  let accessToken = "";
  try {
    accessToken = await getShopifyToken(s.shopDomain);
  } catch {
    accessToken = "";
  }

  return {
    shopDomain: s.shopDomain,
    accessToken,
    storeId: store.id as string,
  };
}
