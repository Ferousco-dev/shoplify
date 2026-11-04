import { updateAttrs } from "@/lib/hub/product-attrs";

/**
 * Persisted copy cache. Generated copy used to live only in process memory, so every serverless instance
 * (and every parallel worker) regenerated it: 1-2 minutes each time on the Gemini fallback. Saving it on
 * the product means it is written once. Keyed so edited inputs (manual variables, a different listing)
 * invalidate it.
 */
export function readCopyCache<T>(attributes: Record<string, unknown> | null | undefined, field: string, key: string): T | null {
  const slot = (attributes as Record<string, unknown> | null | undefined)?.[field] as { key?: string; value?: T } | undefined;
  return slot && slot.key === key && slot.value ? slot.value : null;
}

/** Best effort, and safe against concurrent writers (see updateAttrs). */
export async function writeCopyCache(productId: string | null | undefined, field: string, key: string, value: unknown): Promise<void> {
  if (!productId) return;
  try {
    await updateAttrs(productId, (attrs) => ({ ...attrs, [field]: { key, value } }));
  } catch {
    /* a cache write failing must never fail a generation */
  }
}

/** One in-flight generation per key: concurrent callers share the same promise. */
const inflight = new Map<string, Promise<unknown>>();
export function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = inflight.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
