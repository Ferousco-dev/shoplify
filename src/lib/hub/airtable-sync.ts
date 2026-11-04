import { supabaseAdmin } from "@/lib/supabase-admin";
import { HUB_STATUS_META, type HubStatus } from "@/lib/hub/constants";
import { jobSlotKey, variantsForShot } from "@/lib/hub/slots";

type Metafield = { namespace?: string; key?: string; value?: string };

/** Measurements produced by the supplier scrape (attributes.supplier.dimensions). */
type SupplierDimensions = {
  summary?: string;
  weight_g?: number;
  width_cm?: number;
  height_cm?: number;
  length_cm?: number;
};

function mfValue(metafields: Metafield[], needles: string[]): string {
  const hit = metafields.find((m) => {
    const k = (m.key ?? "").toLowerCase();
    return needles.some((n) => k.includes(n));
  });
  return (hit?.value ?? "").trim();
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Airtable as the source of truth (client-facing).
 *
 * Supabase stays the fast operational store + generation queue; every Hub state
 * change is written to the client's Airtable record (keyed by SKU) so Airtable
 * mirrors the truth: Hub Status, Generation Status, Generated/Approved images,
 * Last Scraped, Change Summary, Designer Brief. Hub-owned fields only — the
 * client's own copy fields (Description/Features/Benefits/Specs) are never
 * overwritten here.
 *
 * All writes are best-effort: Airtable rate limits or column mismatches never
 * break the Hub flow.
 */

const AIRTABLE_BASE = "https://api.airtable.com/v0";

// Hub concept → Airtable column name. Spec defaults; overridable per store via
// the Airtable integration config (config.field_map).
export const DEFAULT_FIELD_MAP = {
  sku: "SKU",
  productName: "Product Name",
  shopifyProductId: "Shopify Product ID",
  // Physical facts auto-filled from the Shopify scrape (authoritative — written
  // on every sync, unlike client-owned copy which is seeded once).
  weight: "Weight",
  height: "Height",
  dimensions: "Dimensions",
  // The links the product was created from. Stored on the product all along
  // (attributes.supplier.<source>.url) but absent from this map, so the client's
  // Amazon / 1688 / Supplier URL columns were never written and stayed blank.
  amazonUrl: "Amazon URL",
  url1688: "1688 URL",
  supplierUrl: "Supplier URL",
  hubStatus: "Hub Status",
  generationStatus: "Generation Status",
  generatedImages: "Generated Images",
  approvedImages: "Approved Images",
  sourceImages: "Source Images",
  shopifyDraftUrl: "Shopify Draft URL",
  script: "Script",
  imageLinks: "Image Links",
  driveFolder: "Google Drive Folder",
  lastScraped: "Last Scraped",
  changeSummary: "Change Summary",
  designerBrief: "Designer Brief",
  // Client-owned copy fields (Airtable is authoritative; seeded once on
  // create, then read at generate-time, never overwritten by sync).
  description: "Description",
  features: "Features",
  benefits: "Benefits",
  specifications: "Specifications",
} as const;

type FieldMap = typeof DEFAULT_FIELD_MAP;

// Per-view image columns: each shot id → the Airtable Attachment column that
// holds THAT view's image (names match the client's LAUNCH/PDF group labels).
// The graphics use distinct names so they don't collide with the copy fields
// "Benefits"/"Features". Any column the client hasn't created is skipped
// automatically (see getTableColumns), so this never breaks a sync.
export const SHOT_VIEW_COLUMNS: Record<string, string> = {
  angle_front: "Front View",
  angle_right: "Right Angle",
  angle_left: "Left Angle",
  angle_back: "Back View",
  detail_1: "Detail 1",
  detail_2: "Detail 2",
  detail_3: "Detail 3",
  hero_float: "Hero Float",
  human_founder: "Founders",
  human_founder_blue: "Founder Blue",
  human_hands: "Human Hands",
  human_flatlay: "Flat Lay",
  human_reviews: "Reviews",
  feat_benefits: "Benefits Graphic",
  feat_stats: "Stats",
  feat_statement: "Statement",
  life_4block: "Lifestyle 4 Block",
  life_3block: "Lifestyle 3 Block",
  life_ugc_title: "UGC Title",
  life_ugc1: "UGC 1",
  life_ugc2: "UGC 2",
  life_ugc3: "UGC 3",
  video_ugc: "UGC Video",
};

export type AirtableConfig = {
  pat: string;
  baseId: string;
  tableId: string;
  fieldMap: FieldMap;
};

export async function getAirtableConfig(storeId: string): Promise<AirtableConfig | null> {
  const { data } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", storeId)
    .eq("integration_type", "airtable")
    .maybeSingle();
  const cfg = (data?.config ?? {}) as {
    pat?: string;
    base_id?: string;
    table_id?: string;
    hub_table_id?: string;
    field_map?: Partial<FieldMap>;
  };
  if (!cfg.pat || !cfg.base_id || !(cfg.hub_table_id || cfg.table_id)) return null;
  return {
    pat: cfg.pat,
    baseId: cfg.base_id,
    tableId: (cfg.hub_table_id || cfg.table_id) as string,
    fieldMap: { ...DEFAULT_FIELD_MAP, ...(cfg.field_map ?? {}) },
  };
}

// Which columns actually exist in the client's table, so we only write fields
// that are present (a missing column would 422 the whole record write). Cached
// 5 min. Returns null if the schema can't be read (PAT lacks schema scope) — in
// that case we don't filter and fall back to writing everything.
const columnsCache = new Map<string, { at: number; cols: Map<string, string> | null }>();
const COLS_TTL = 5 * 60_000;

/** Column name → Airtable field type, so we know which cells can hold text. */
async function getTableColumns(cfg: AirtableConfig): Promise<Map<string, string> | null> {
  const key = `${cfg.baseId}:${cfg.tableId}`;
  const hit = columnsCache.get(key);
  if (hit && Date.now() - hit.at < COLS_TTL) return hit.cols;
  let cols: Map<string, string> | null = null;
  try {
    const res = await fetch(`${AIRTABLE_BASE}/meta/bases/${cfg.baseId}/tables`, {
      headers: { Authorization: `Bearer ${cfg.pat}` },
    });
    if (res.ok) {
      const body = (await res.json()) as {
        tables?: Array<{ id: string; name: string; fields?: Array<{ name: string; type: string }> }>;
      };
      const table = body.tables?.find((t) => t.id === cfg.tableId || t.name === cfg.tableId);
      if (table?.fields) cols = new Map(table.fields.map((f) => [f.name, f.type]));
    }
  } catch {
    /* schema read unavailable → don't filter */
  }
  columnsCache.set(key, { at: Date.now(), cols });
  return cols;
}

// Only these accept free text. Writing a placeholder into a number, attachment,
// select or date column would either be rejected or coerced into a wrong value
// (a "nil" in Weight becoming 0 reads as a real measurement), so those are left
// genuinely empty.
const TEXTUAL_TYPES = new Set([
  "singleLineText",
  "multilineText",
  "richText",
  "url",
  "email",
  "phoneNumber",
]);

/** The client asked for no blank cells: any text column we know about but have
 *  no value for is written as "nil", so an empty cell always means "not
 *  applicable" rather than "we forgot to send it". */
function fillBlanks(
  fields: Record<string, unknown>,
  fieldMap: FieldMap,
  known: Map<string, string> | null,
): Record<string, unknown> {
  if (!known) return fields;
  // Never blank-fill the CLIENT-OWNED copy columns. Airtable is authoritative
  // for these: they are seeded once on create and then edited by hand, so they
  // are deliberately absent from `fields` on every later sync. Treating that
  // absence as "empty" would stamp "nil" over her actual product copy.
  const clientOwned = new Set<string>([
    fieldMap.description,
    fieldMap.features,
    fieldMap.benefits,
    fieldMap.specifications,
  ]);
  // URL/email/phone are formatted field types: the literal "nil" renders as a
  // broken link / invalid address, not an empty cell. Leave those genuinely blank
  // (the "no blank cells" rule is about plain text columns, not formatted ones).
  const noFillTypes = new Set(["url", "email", "phoneNumber"]);
  const out = { ...fields };
  for (const column of Object.values(fieldMap)) {
    if (clientOwned.has(column)) continue;
    const type = known.get(column);
    if (!type || !TEXTUAL_TYPES.has(type) || noFillTypes.has(type)) continue;
    const v = out[column];
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
      out[column] = "nil";
    }
  }
  return out;
}

/** Keep only fields that exist as columns in the table (null known ⇒ keep all). */
function pickKnown(
  fields: Record<string, unknown>,
  known: Map<string, string> | null,
): Record<string, unknown> {
  if (!known) return fields;
  return Object.fromEntries(Object.entries(fields).filter(([k]) => known.has(k)));
}

async function airtable(
  cfg: AirtableConfig,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(`${AIRTABLE_BASE}/${cfg.baseId}/${encodeURIComponent(cfg.tableId)}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.pat}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function findRecordBySku(
  cfg: AirtableConfig,
  sku: string,
): Promise<{ id: string; fields: Record<string, unknown> } | null> {
  // Airtable formula strings must be double-quoted with embedded double-quotes
  // escaped; backslash-escaping single quotes is NOT valid Airtable syntax and
  // 422s for any SKU containing an apostrophe (e.g. O'BRIEN-01).
  const value = String(sku).replace(/"/g, '\\"');
  const formula = `{${cfg.fieldMap.sku}}="${value}"`;
  const res = await airtable(cfg, `?filterByFormula=${encodeURIComponent(formula)}&maxRecords=1`);
  if (!res.ok) {
    // THROW rather than return null: a transient 429 or malformed-formula 422
    // must not be mistaken for "no record exists", which would make the caller
    // POST a DUPLICATE row into the client-facing source of truth.
    throw new Error(`airtable find failed ${res.status}: ${(await res.text()).slice(0, 150)}`);
  }
  const body = (await res.json()) as { records?: Array<{ id: string; fields: Record<string, unknown> }> };
  const rec = body.records?.[0];
  return rec ? { id: rec.id, fields: rec.fields } : null;
}

const GEN_STATUS_LABEL: Record<string, string> = {
  not_started: "Not Started",
  running: "Running",
  complete: "Complete",
  failed: "Failed",
};

/**
 * Push the current Hub state of a product to Airtable (upsert by SKU).
 * `extra.designerBrief` is included only when supplied (e.g. on Completed).
 */
/**
 * Why a sync did nothing. These paths used to `return` silently, which is how a
 * store pointed at the wrong (unconfigured) row went unnoticed for weeks: every
 * product looked synced and Airtable stayed empty. Anything that stops a sync is
 * now reported with the store and product that hit it.
 */
function skip(scope: string, storeId: string, reason: string, productId?: string): void {
  console.warn(
    `[airtable-sync] ${scope} SKIPPED — ${reason} (store ${storeId}` +
      (productId ? `, product ${productId}` : "") +
      ")",
  );
}

/** Config is missing/incomplete — say exactly which part. */
async function explainMissingConfig(storeId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", storeId)
    .eq("integration_type", "airtable")
    .maybeSingle();
  if (!data) {
    return "this store has no Airtable integration row at all (is it the store you configured?)";
  }
  const cfg = (data.config ?? {}) as Record<string, unknown>;
  const missing = [
    !cfg.pat && "pat",
    !cfg.base_id && "base_id",
    !(cfg.hub_table_id || cfg.table_id) && "hub_table_id/table_id",
  ].filter(Boolean);
  return missing.length
    ? `Airtable config is incomplete — missing ${missing.join(", ")}`
    : "Airtable config could not be read";
}

export async function syncProductToAirtable(
  storeId: string,
  productId: string,
  extra?: { designerBrief?: string },
): Promise<void> {
  try {
    const cfg = await getAirtableConfig(storeId);
    if (!cfg) {
      skip("sync", storeId, await explainMissingConfig(storeId), productId);
      return;
    }

    const { data: product, error: productError } = await supabaseAdmin
      .from("products")
      .select("sku, title, shopify_product_id, description_raw, attributes, hub_status, hub_generation_status, hub_change_summary, hub_last_scraped")
      .eq("id", productId)
      .eq("store_id", storeId)
      .maybeSingle();
    if (productError) {
      skip("sync", storeId, `product lookup failed — ${productError.message}`, productId);
      return;
    }
    if (!product) {
      skip("sync", storeId, "product not found in this store", productId);
      return;
    }
    if (!product.sku) {
      // Airtable is keyed by SKU; without one there is nothing to match on.
      skip("sync", storeId, "product has no SKU", productId);
      return;
    }

    // Shop domain → build the Shopify draft/product admin link for Airtable.
    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("shop_domain")
      .eq("id", storeId)
      .maybeSingle();
    const shopDomain = (store?.shop_domain as string | null) ?? null;

    const { data: jobs } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("module, colour_variant, image_url, status, approved, version, created_at, script")
      .eq("store_id", storeId)
      .eq("product_id", productId)
      .eq("status", "done")
      .not("image_url", "is", null)
      .order("version", { ascending: true })
      .order("created_at", { ascending: true });

    // Latest done image per SLOT — ordered ascending, so the last write per slot
    // wins (highest version / most recent). Keyed by slot rather than by shot id
    // because human_hands fills three slots and would otherwise collapse to one.
    const latestByModule = new Map<string, { url: string; approved: boolean }>();
    for (const j of jobs ?? []) {
      latestByModule.set(jobSlotKey(j as never), {
        url: j.image_url as string,
        approved: !!j.approved,
      });
    }
    const generated = [...latestByModule.values()].map((v) => v.url);
    const approved = [...latestByModule.values()].filter((v) => v.approved).map((v) => v.url);

    // Physical facts. Shopify is authoritative when the product came from a
    // store (weight on the variant, height/dimensions in metafields).
    //
    // Products added from a SUPPLIER LINK have no Shopify record yet, so those
    // were all blank — the scraped measurements live under attributes.supplier
    // .dimensions instead, and were never read here. Fall back to them so the
    // Weight / Height / Dimensions columns fill in for scraped products too.
    const attrs = (product.attributes ?? {}) as Record<string, unknown>;
    const shopify = (attrs.shopify ?? {}) as { weight?: number | null; metafields?: Metafield[] };
    const mfs = shopify.metafields ?? [];

    const supplier = (attrs.supplier ?? {}) as {
      dimensions?: SupplierDimensions;
      amazon?: { url?: string };
      alibaba1688?: { url?: string };
      general?: { url?: string };
    };
    const dim = supplier.dimensions ?? {};

    const weight =
      shopify.weight != null
        ? shopify.weight
        : dim.weight_g != null
        ? dim.weight_g / 1000 // Shopify's Weight column is kilograms
        : null;
    const height = mfValue(mfs, ["height"]) || (dim.height_cm != null ? `${dim.height_cm} cm` : "");
    const dimensions = mfValue(mfs, ["dimension", "dimen"]) || dim.summary || "";

    const fm = cfg.fieldMap;
    const fields: Record<string, unknown> = {
      // Scrape facts — auto-filled on every sync so Airtable always mirrors Shopify.
      [fm.sku]: product.sku,
      [fm.productName]: product.title ?? "",
      [fm.hubStatus]: HUB_STATUS_META[product.hub_status as HubStatus]?.label ?? product.hub_status,
      [fm.generationStatus]: GEN_STATUS_LABEL[(product.hub_generation_status as string) ?? ""] ?? "Not Started",
    };
    if (product.shopify_product_id) fields[fm.shopifyProductId] = product.shopify_product_id;
    if (product.shopify_product_id && shopDomain)
      fields[fm.shopifyDraftUrl] = `https://${shopDomain}/admin/products/${product.shopify_product_id}`;
    if (weight != null) fields[fm.weight] = weight;
    if (supplier.amazon?.url) fields[fm.amazonUrl] = supplier.amazon.url;
    if (supplier.alibaba1688?.url) fields[fm.url1688] = supplier.alibaba1688.url;
    if (supplier.general?.url) fields[fm.supplierUrl] = supplier.general.url;
    if (height) fields[fm.height] = height;
    if (dimensions) fields[fm.dimensions] = dimensions;
    if (generated.length) fields[fm.generatedImages] = generated.map((url) => ({ url }));
    if (approved.length) fields[fm.approvedImages] = approved.map((url) => ({ url }));

    // Scraped supplier/source images (1688 + Amazon + general) so the client
    // sees the originals next to the generated set in Airtable.
    const supplierAttrs = ((product.attributes ?? {}) as { supplier?: { images?: string[] } }).supplier ?? {};
    const sourceImages = (supplierAttrs.images ?? []).filter((u) => /^https?:\/\//.test(u)).slice(0, 24);
    if (sourceImages.length) fields[fm.sourceImages] = sourceImages.map((url) => ({ url }));

    // Per-view image columns: each shot's latest image in its own Attachment
    // column (Front View, Side View, Back View, …). Columns the client hasn't
    // created are dropped by the schema filter just before the write.
    // A shot that fills several slots (human_hands → pink/blue/lilac) has one
    // column and several images, so look up every variant's slot key and put
    // them all in it rather than letting one arbitrarily win.
    const viewImages = (shotId: string) =>
      variantsForShot(shotId)
        .map((variant) => latestByModule.get(jobSlotKey({ module: shotId, colour_variant: variant })))
        .filter(Boolean) as Array<{ url: string; approved: boolean }>;

    for (const [shotId, column] of Object.entries(SHOT_VIEW_COLUMNS)) {
      const imgs = viewImages(shotId);
      if (imgs.length) fields[column] = imgs.map((img) => ({ url: img.url }));
    }

    // Script: the UGC video script (talking points) when one exists.
    const scriptText = (jobs ?? [])
      .filter((jb) => jb.script && String(jb.script).trim())
      .map((jb) => String(jb.script).trim())
      .slice(-1)[0];
    if (scriptText) fields[fm.script] = scriptText;

    // Image Links: plain copyable "View: URL" lines for non-technical use
    // (attachments are handy visually, but links are what she pastes elsewhere).
    const linkLines = Object.entries(SHOT_VIEW_COLUMNS).flatMap(([shotId, column]) =>
      viewImages(shotId).map((img) => `${column}: ${img.url}`),
    );
    if (linkLines.length) fields[fm.imageLinks] = linkLines.join("\n");
    if (product.hub_last_scraped) fields[fm.lastScraped] = product.hub_last_scraped;

    const summary = (product.hub_change_summary as Array<{ field: string; old: string; new: string }> | null) ?? [];
    fields[fm.changeSummary] = summary.length
      ? summary.map((c) => `${c.field}: ${c.old || "—"} → ${c.new || "—"}`).join("\n")
      : "";

    if (extra?.designerBrief) fields[fm.designerBrief] = extra.designerBrief;

    // Only write columns that exist in the client's table (missing column would
    // 422 the whole record). Falls back to writing all when schema isn't readable.
    const known = await getTableColumns(cfg);

    // Prefer the exact record the product came from (CSV-import webhook stores
    // the Airtable record id), so results land in the client's ORIGINAL row
    // instead of a new SKU-keyed row. Fall back to SKU lookup.
    const boundRecordId = ((product.attributes ?? {}) as { airtable_record_id?: string })
      .airtable_record_id;
    const existing = boundRecordId
      ? { id: boundRecordId, fields: {} as Record<string, unknown> }
      : await findRecordBySku(cfg, product.sku as string);
    let needCreate = !existing;
    if (existing) {
      const res = await airtable(cfg, `/${existing.id}`, {
        method: "PATCH",
        body: JSON.stringify({ fields: pickKnown(fillBlanks(fields, fm, known), known), typecast: true }),
      });
      if (res.ok) {
        console.log(`[airtable-sync] updated ${product.sku} (record ${existing.id})`);
      } else if (res.status === 404 && boundRecordId) {
        // The record we were bound to (stored by the CSV-import webhook) was
        // deleted in Airtable. A SKU-keyed record never 404s here (findRecordBySku
        // only returns rows that exist), so this is specific to the bound path.
        // Recreate a fresh SKU row so the product still lands in the client's
        // source-of-truth table instead of silently never re-appearing.
        console.warn(
          `[airtable-sync] bound record ${existing.id} not found (404) for product ${productId} — creating a fresh row`,
        );
        needCreate = true;
      } else {
        console.error(
          `[airtable-sync] PATCH FAILED ${res.status} for product ${productId} (record ${existing.id}): ${(await res.text()).slice(0, 300)}`,
        );
      }
    }
    if (needCreate) {
      // First-time create → also seed the client-owned copy fields from the
      // scrape so Airtable has data to edit. Subsequent syncs never touch them.
      const desc = stripHtml((product.description_raw as string | null) ?? "");
      if (desc) fields[fm.description] = desc;
      const b = mfValue(mfs, ["benefit"]);
      const f = mfValue(mfs, ["feature"]);
      const s = mfValue(mfs, ["spec"]);
      if (b) fields[fm.benefits] = b;
      if (f) fields[fm.features] = f;
      if (s) fields[fm.specifications] = s;

      const res = await airtable(cfg, ``, {
        method: "POST",
        body: JSON.stringify({ records: [{ fields: pickKnown(fillBlanks(fields, fm, known), known) }], typecast: true }),
      });
      if (!res.ok) {
        console.error(
          `[airtable-sync] CREATE FAILED ${res.status} for product ${productId} (sku ${product.sku}): ${(await res.text()).slice(0, 300)}`,
        );
      } else {
        console.log(`[airtable-sync] created row for ${product.sku}`);
      }
    }
  } catch (e) {
    console.error(`[airtable-sync] failed for product ${productId}:`, (e as Error).message);
  }
}

/**
 * Pull the client-edited copy (Description/Features/Benefits/Specifications)
 * from Airtable into the Supabase cache, so generation + the designer brief use
 * Airtable as the authoritative source for product copy. Best-effort no-op when
 * Airtable isn't configured or the SKU isn't found.
 */
export async function pullCopyFromAirtable(storeId: string, productId: string): Promise<void> {
  try {
    const cfg = await getAirtableConfig(storeId);
    if (!cfg) {
      skip("copy pull", storeId, await explainMissingConfig(storeId), productId);
      return;
    }

    const { data: product } = await supabaseAdmin
      .from("products")
      .select("sku, attributes")
      .eq("id", productId)
      .eq("store_id", storeId)
      .maybeSingle();
    if (!product?.sku) return;

    const record = await findRecordBySku(cfg, product.sku as string);
    if (!record) return;

    const fm = cfg.fieldMap;
    const f = record.fields;
    const asText = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const description = asText(f[fm.description]);
    const features = asText(f[fm.features]);
    const benefits = asText(f[fm.benefits]);
    const specifications = asText(f[fm.specifications]);

    const attrs = (product.attributes ?? {}) as Record<string, unknown>;
    const update: Record<string, unknown> = {
      attributes: {
        ...attrs,
        airtable_copy: { features, benefits, specifications },
      },
      updated_at: new Date().toISOString(),
    };
    // Only override description when Airtable actually has one.
    if (description) update.description_raw = description;

    await supabaseAdmin.from("products").update(update).eq("id", productId).eq("store_id", storeId);
  } catch (e) {
    console.error(`[airtable-sync] pull failed for product ${productId}:`, (e as Error).message);
  }
}
