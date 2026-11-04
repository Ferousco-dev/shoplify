import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { DEFAULT_FIELD_MAP } from "@/lib/hub/airtable-sync";
import { HUB_STATUSES, HUB_STATUS_META } from "@/lib/hub/constants";

export const runtime = "nodejs";

const META = "https://api.airtable.com/v0/meta/bases";

type FieldMap = typeof DEFAULT_FIELD_MAP;

// Airtable field type + options for each Hub column.
const FIELD_SPEC: Record<keyof FieldMap, { type: string; options?: Record<string, unknown> }> = {
  sku: { type: "singleLineText" },
  productName: { type: "singleLineText" },
  shopifyProductId: { type: "singleLineText" },
  weight: { type: "number", options: { precision: 2 } },
  height: { type: "number", options: { precision: 2 } },
  dimensions: { type: "singleLineText" },
  amazonUrl: { type: "url" },
  url1688: { type: "url" },
  supplierUrl: { type: "url" },
  hubStatus: {
    type: "singleSelect",
    options: { choices: HUB_STATUSES.map((s) => ({ name: HUB_STATUS_META[s].label })) },
  },
  generationStatus: {
    type: "singleSelect",
    options: { choices: ["Not Started", "Running", "Complete", "Failed"].map((name) => ({ name })) },
  },
  generatedImages: { type: "multipleAttachments" },
  approvedImages: { type: "multipleAttachments" },
  sourceImages: { type: "multipleAttachments" },
  shopifyDraftUrl: { type: "url" },
  script: { type: "multilineText" },
  imageLinks: { type: "multilineText" },
  driveFolder: { type: "url" },
  lastScraped: {
    type: "dateTime",
    options: { dateFormat: { name: "iso" }, timeFormat: { name: "24hour" }, timeZone: "utc" },
  },
  changeSummary: { type: "multilineText" },
  designerBrief: { type: "multilineText" },
  description: { type: "multilineText" },
  features: { type: "multilineText" },
  benefits: { type: "multilineText" },
  specifications: { type: "multilineText" },
};

/**
 * Auto-create the Hub's columns in the client's Airtable table. Idempotent —
 * existing columns are skipped. Requires the PAT to have schema.bases:write.
 */
export async function POST() {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { data } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", auth.storeId)
    .eq("integration_type", "airtable")
    .maybeSingle();
  const cfg = (data?.config ?? {}) as {
    pat?: string;
    base_id?: string;
    table_id?: string;
    hub_table_id?: string;
    field_map?: Partial<FieldMap>;
  };
  const pat = cfg.pat;
  const baseId = cfg.base_id;
  const tableId = cfg.hub_table_id || cfg.table_id;
  if (!pat || !baseId || !tableId) {
    return NextResponse.json({ error: "Add your Airtable PAT, Base ID, and Table ID in Settings first." }, { status: 400 });
  }
  const fieldMap = { ...DEFAULT_FIELD_MAP, ...(cfg.field_map ?? {}) };

  const authHeaders = { Authorization: `Bearer ${pat}`, "Content-Type": "application/json" };

  // 1. List existing fields on the table.
  const tablesRes = await fetch(`${META}/${baseId}/tables`, { headers: authHeaders });
  if (!tablesRes.ok) {
    const txt = (await tablesRes.text()).slice(0, 300);
    const hint = tablesRes.status === 403 ? " — the PAT likely lacks the schema.bases:write (and schema.bases:read) scope." : "";
    return NextResponse.json({ error: `Airtable schema read ${tablesRes.status}: ${txt}${hint}` }, { status: 502 });
  }
  const tables = ((await tablesRes.json()) as { tables?: Array<{ id: string; name: string; fields: Array<{ name: string }> }> }).tables ?? [];
  const table = tables.find((t) => t.id === tableId || t.name === tableId);
  if (!table) {
    return NextResponse.json({ error: `Table "${tableId}" not found in this base.` }, { status: 404 });
  }
  const existing = new Set(table.fields.map((f) => f.name.toLowerCase()));

  // 2. Create each missing column.
  const created: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ column: string; error: string }> = [];

  for (const key of Object.keys(FIELD_SPEC) as (keyof FieldMap)[]) {
    const name = fieldMap[key];
    if (existing.has(name.toLowerCase())) {
      skipped.push(name);
      continue;
    }
    const spec = FIELD_SPEC[key];
    const res = await fetch(`${META}/${baseId}/tables/${table.id}/fields`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name, type: spec.type, ...(spec.options ? { options: spec.options } : {}) }),
    });
    if (res.ok) {
      created.push(name);
    } else {
      failed.push({ column: name, error: (await res.text()).slice(0, 160) });
    }
  }

  return NextResponse.json({
    ok: failed.length === 0,
    created,
    skipped,
    failed,
    tableName: table.name,
  });
}
