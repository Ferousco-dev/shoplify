import { supabaseAdmin } from "@/lib/supabase-admin";
import { getAirtableConfig, type AirtableConfig } from "@/lib/hub/airtable-sync";
import { ingestSupplierProduct } from "@/lib/hub/ingest-supplier";
import { enqueueAnglesForReview } from "@/lib/hub/generate-standard";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import { getStoreKeys, runWithStoreKeys } from "@/lib/hub/key-context";

const AIRTABLE_BASE = "https://api.airtable.com/v0";

type AirtableRecord = { id: string; fields: Record<string, unknown> };

/** Pull every record from the configured Airtable table (paginated). */
async function listAllRecords(cfg: AirtableConfig): Promise<AirtableRecord[]> {
  const out: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const qs = new URLSearchParams({ pageSize: "100" });
    if (offset) qs.set("offset", offset);
    const res = await fetch(
      `${AIRTABLE_BASE}/${cfg.baseId}/${encodeURIComponent(cfg.tableId)}?${qs}`,
      { headers: { Authorization: `Bearer ${cfg.pat}` } },
    );
    if (!res.ok) {
      throw new Error(`airtable list failed ${res.status}: ${(await res.text()).slice(0, 150)}`);
    }
    const body = (await res.json()) as { records?: AirtableRecord[]; offset?: string };
    out.push(...(body.records ?? []));
    offset = body.offset;
  } while (offset);
  return out;
}

/** Same loose URL-field matching the webhook uses, applied to one record's fields. */
function pickUrls(fields: Record<string, unknown>): {
  url1688?: string;
  urlAmazon?: string;
  urlSupplier?: string;
} {
  const pick = (re: RegExp): string => {
    for (const [k, v] of Object.entries(fields)) {
      if (typeof v === "string" && re.test(k) && /^https?:\/\//.test(v.trim())) return v.trim();
    }
    return "";
  };
  const urlAmazon = (typeof fields.urlAmazon === "string" && fields.urlAmazon) || pick(/amazon/i);
  const url1688 = (typeof fields.url1688 === "string" && fields.url1688) || pick(/1688/i);
  const urlSupplier =
    (typeof fields.urlSupplier === "string" && fields.urlSupplier) ||
    pick(/aliexpress|alibaba|supplier|custom|other/i) ||
    (() => {
      const u = pick(/url|link/i);
      return u && u !== urlAmazon && u !== url1688 ? u : "";
    })();
  return {
    url1688: url1688 || undefined,
    urlAmazon: urlAmazon || undefined,
    urlSupplier: urlSupplier || undefined,
  };
}

export type ImportPlan = {
  total: number; // rows in the table
  withUrls: number; // rows that have at least one supplier URL
  alreadyImported: number; // rows already bound to a product
  toImport: AirtableRecord[]; // NEW rows we'll ingest (capped)
  cappedAt: number | null; // set when more new rows exist than the cap
};

/**
 * Look at the whole table and decide what's new. A row is "already imported"
 * when some product for this store is bound to its record id
 * (attributes.airtable_record_id). Read-only — safe to call for a preview.
 */
export async function planAirtableImport(
  storeId: string,
  opts: { cap?: number } = {},
): Promise<{ config: false } | { config: true; plan: ImportPlan; cfg: AirtableConfig }> {
  const cfg = await getAirtableConfig(storeId);
  if (!cfg) return { config: false };

  const records = await listAllRecords(cfg);
  const withUrls = records.filter((r) => {
    const u = pickUrls(r.fields);
    return u.url1688 || u.urlAmazon || u.urlSupplier;
  });

  // Which record ids are already bound to a product for this store.
  const { data: bound } = await supabaseAdmin
    .from("products")
    .select("attributes")
    .eq("store_id", storeId);
  const boundIds = new Set(
    (bound ?? [])
      .map((p) => (p.attributes as { airtable_record_id?: string } | null)?.airtable_record_id)
      .filter(Boolean) as string[],
  );

  const fresh = withUrls.filter((r) => !boundIds.has(r.id));
  const cap = opts.cap ?? 25;
  const toImport = fresh.slice(0, cap);

  return {
    config: true,
    cfg,
    plan: {
      total: records.length,
      withUrls: withUrls.length,
      alreadyImported: withUrls.length - fresh.length,
      toImport,
      cappedAt: fresh.length > cap ? cap : null,
    },
  };
}

/**
 * Ingest one Airtable record end-to-end — mirrors the webhook: scrape the
 * supplier URLs, bind the product to the originating row, enqueue the standard
 * 21-shot set, and sync state back. Throws on scrape failure so the caller can
 * count it.
 */
export async function ingestAirtableRecord(
  storeId: string,
  record: AirtableRecord,
): Promise<string> {
  const urls = pickUrls(record.fields);
  const result = await runWithStoreKeys(await getStoreKeys(storeId), () =>
    ingestSupplierProduct({ storeId, ...urls }),
  );

  const { data: prod } = await supabaseAdmin
    .from("products")
    .select("attributes")
    .eq("id", result.productId)
    .maybeSingle();
  await supabaseAdmin
    .from("products")
    .update({
      attributes: {
        ...((prod?.attributes as Record<string, unknown>) ?? {}),
        airtable_record_id: record.id,
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", result.productId);

  await enqueueAnglesForReview(storeId, result.productId);
  await syncProductToAirtable(storeId, result.productId);
  return result.productId;
}
