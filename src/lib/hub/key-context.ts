import { AsyncLocalStorage } from "node:async_hooks";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Per-store AI provider keys.
 *
 * The provider keys (Gemini, Anthropic, Higgsfield) used to live ONLY in the
 * user's session cookie — but the automated generation runner is kicked
 * server-to-server with no session, so it could only ever fall back to the
 * global env keys, never the store's own. This stores each store's keys in the
 * DB (store_integrations / "ai_keys", same pattern as Airtable + Drive) and
 * exposes them to the deep generation calls (gemini/claude/higgsfield/veo) via
 * an AsyncLocalStorage context set at the top of the runner — so the automation
 * uses the store's own keys. Resolution order everywhere: store context → user
 * session → env. Fully backward-compatible: no per-store keys → old behaviour.
 */

export type StoreKeys = {
  gemini?: string;
  anthropic?: string;
  higgsfieldKey?: string;
  higgsfieldSecret?: string;
};

const als = new AsyncLocalStorage<StoreKeys>();

/** Run `fn` with the store's keys available to currentStoreKeys(). */
export function runWithStoreKeys<T>(keys: StoreKeys | null | undefined, fn: () => Promise<T>): Promise<T> {
  return keys && Object.values(keys).some(Boolean) ? als.run(keys, fn) : fn();
}

/** The store keys for the current async context, if any. */
export function currentStoreKeys(): StoreKeys | undefined {
  return als.getStore();
}

const cache = new Map<string, { keys: StoreKeys; at: number }>();
const TTL_MS = 60_000;

/** Load a store's saved provider keys (cached 60s). Empty object on any failure. */
export async function getStoreKeys(storeId: string): Promise<StoreKeys> {
  const hit = cache.get(storeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.keys;
  let keys: StoreKeys = {};
  try {
    const { data } = await supabaseAdmin
      .from("store_integrations")
      .select("config")
      .eq("store_id", storeId)
      .eq("integration_type", "ai_keys")
      .maybeSingle();
    const c = (data?.config ?? {}) as Record<string, string>;
    keys = {
      gemini: c.gemini || undefined,
      anthropic: c.anthropic || undefined,
      higgsfieldKey: c.higgsfield_key || undefined,
      higgsfieldSecret: c.higgsfield_secret || undefined,
    };
    // Cache ONLY on a successful load. Caching {} after a transient DB error
    // would pin the store to env/global provider keys for the full 60s TTL even
    // though it has valid keys configured.
    cache.set(storeId, { keys, at: Date.now() });
  } catch {
    /* table missing / error → return {} (env fallback) WITHOUT caching, so the
       next call retries instead of being stuck on env keys for a minute */
  }
  return keys;
}

/** Persist a store's provider keys and bust the cache. Only non-empty keys are stored. */
export async function saveStoreKeys(
  storeId: string,
  patch: { gemini?: string; anthropic?: string; higgsfieldKey?: string; higgsfieldSecret?: string },
): Promise<void> {
  const { data } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", storeId)
    .eq("integration_type", "ai_keys")
    .maybeSingle();
  const current = (data?.config ?? {}) as Record<string, string>;
  const next: Record<string, string> = { ...current };
  if (patch.gemini !== undefined) setOrDelete(next, "gemini", patch.gemini);
  if (patch.anthropic !== undefined) setOrDelete(next, "anthropic", patch.anthropic);
  if (patch.higgsfieldKey !== undefined) setOrDelete(next, "higgsfield_key", patch.higgsfieldKey);
  if (patch.higgsfieldSecret !== undefined) setOrDelete(next, "higgsfield_secret", patch.higgsfieldSecret);

  await supabaseAdmin.from("store_integrations").upsert(
    {
      store_id: storeId,
      integration_type: "ai_keys",
      config: next,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "store_id,integration_type" },
  );
  cache.delete(storeId);
}

function setOrDelete(obj: Record<string, string>, key: string, val: string | undefined): void {
  if (val && val.trim()) obj[key] = val.trim();
  else delete obj[key];
}
