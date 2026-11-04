import { uploadToR2 } from "@/lib/storage/r2";

/**
 * Hub image storage.
 *
 * Cloudflare R2 is the primary storage backend: zero egress fees, unlimited
 * bandwidth, and direct public CDN URLs for Shopify ingestion.
 */

export type SavedImage = { url: string; path: string };

export interface HubStorage {
  readonly kind: "r2" | "supabase" | "drive";
  save(opts: {
    sku: string;
    folder: "Generated" | "Approved" | "versions" | "Blocks";
    filename: string;
    bytes: Uint8Array;
    mimeType: string;
  }): Promise<SavedImage>;
}

function safeSku(sku: string): string {
  return (sku || "no-sku").replace(/[^a-zA-Z0-9._-]/g, "_");
}

const r2Storage: HubStorage = {
  kind: "r2",
  async save({ sku, folder, filename, bytes, mimeType }) {
    const key = `hub/${safeSku(sku)}/${folder}/${filename}`;
    const result = await uploadToR2(key, Buffer.from(bytes), mimeType);
    return { url: result.publicUrl, path: key };
  },
};

/**
 * Resolve the active storage backend for a store.
 * Always defaults to Cloudflare R2 (zero egress fees, fast CDN).
 */
export async function getHubStorage(_storeId?: string): Promise<HubStorage> {
  return r2Storage;
}
