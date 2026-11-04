import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { type HubStatus } from "@/lib/hub/constants";
import { primarySupplierReference } from "@/lib/hub/shot-prompt";

export const runtime = "nodejs";

export type FieldChange = { field: string; old: string; new: string };

export type HubProduct = {
  id: string;
  sku: string | null;
  title: string | null;
  hub_status: HubStatus;
  shopify_product_id: string | null;
  shopify_handle: string | null;
  hero_url: string | null;
  change_summary: FieldChange[];
  updated_at: string;
};

type AssetRef = { public_url: string | null; kind: string; slot: string | null };

/**
 * Derive a Hub Status from the legacy product row when the hub_status column
 * hasn't been populated yet (pre-migration, or products created by the
 * supplier pipeline). Published → completed; everything else → draft.
 */
function deriveHubStatus(row: { hub_status?: string | null; shopify_product_id: string | null }): HubStatus {
  if (row.hub_status && row.hub_status !== "draft") return row.hub_status as HubStatus;
  if (row.shopify_product_id) return "completed";
  return "draft";
}

export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) {
    // If not connected or store cannot be resolved, degrade gracefully to an empty product list
    // so the dashboard displays the clean empty state rather than an error banner.
    return NextResponse.json({ products: [], migrated: true });
  }

  const q = (new URL(req.url).searchParams.get("q") || "").trim();

  // Select the new hub columns when present; fall back gracefully if the
  // migration hasn't been run yet (PostgREST 42703 = undefined column).
  const baseCols =
    "id, title, shopify_product_id, shopify_handle, updated_at, attributes, product_assets(public_url, kind, slot)";

  let rows: Array<Record<string, unknown> & { product_assets?: AssetRef[] }> = [];
  let hasHubCols = true;

  const full = await supabaseAdmin
    .from("products")
    .select(`${baseCols}, sku, hub_status, hub_change_summary`)
    .eq("store_id", auth.storeId)
    .order("updated_at", { ascending: false })
    .limit(300);

  if (full.error) {
    if (full.error.code === "42703") {
      hasHubCols = false;
      const fallback = await supabaseAdmin
        .from("products")
        .select(baseCols)
        .eq("store_id", auth.storeId)
        .order("updated_at", { ascending: false })
        .limit(300);
      if (fallback.error) {
        return NextResponse.json({ error: fallback.error.message }, { status: 500 });
      }
      rows = fallback.data ?? [];
    } else {
      return NextResponse.json({ error: full.error.message }, { status: 500 });
    }
  } else {
    rows = full.data ?? [];
  }

  // Fetch completed front-angle or latest images from hub_generation_jobs so cards show real generated renders
  const productIds = rows.map((r) => r.id as string).filter(Boolean);
  const heroJobsByProduct = new Map<string, string>();
  if (productIds.length > 0) {
    try {
      const { data: jobRows } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("product_id, image_url, module, status")
        .eq("store_id", auth.storeId)
        .in("product_id", productIds)
        .eq("status", "done")
        .not("image_url", "is", null);

      if (jobRows) {
        for (const j of jobRows as Array<{ product_id: string; image_url?: string | null; module?: string }>) {
          if (!j.image_url) continue;
          const existing = heroJobsByProduct.get(j.product_id);
          if (!existing || j.module === "angle_front" || j.module === "front") {
            heroJobsByProduct.set(j.product_id, j.image_url);
          }
        }
      }
    } catch {
      // Best-effort: fall back to supplier/asset references
    }
  }

  const products: HubProduct[] = rows.map((p) => {
    const generated = (p.product_assets ?? []).filter((a) => a.kind === "generated");
    const jobHero = heroJobsByProduct.get(p.id as string);
    const attrs = (p.attributes as Record<string, unknown> | null) ?? {};
    const intake = (attrs.intake as { primary?: string; photos?: string[] } | null) ?? {};
    const supplier = (attrs.supplier as { images?: string[]; images1688?: string[]; imagesAmazon?: string[] } | null) ?? {};

    const supplierHero =
      intake.primary ||
      intake.photos?.[0] ||
      primarySupplierReference({ attributes: attrs }) ||
      supplier.images?.[0] ||
      supplier.images1688?.[0] ||
      supplier.imagesAmazon?.[0] ||
      null;

    const hero =
      jobHero ??
      generated.find((a) => a.slot === "front")?.public_url ??
      generated.find((a) => a.slot === "ecommerce_front")?.public_url ??
      generated[0]?.public_url ??
      supplierHero ??
      null;
    return {
      id: p.id as string,
      sku: (p.sku as string | undefined) ?? null,
      title: (p.title as string | null) ?? null,
      hub_status: deriveHubStatus({
        hub_status: p.hub_status as string | undefined,
        shopify_product_id: (p.shopify_product_id as string | null) ?? null,
      }),
      shopify_product_id: (p.shopify_product_id as string | null) ?? null,
      shopify_handle: (p.shopify_handle as string | null) ?? null,
      hero_url: hero,
      change_summary: (p.hub_change_summary as FieldChange[] | undefined) ?? [],
      updated_at: p.updated_at as string,
    };
  });

  const filtered = q
    ? products.filter((p) => {
        const hay = `${p.sku ?? ""} ${p.title ?? ""}`.toLowerCase();
        return hay.includes(q.toLowerCase());
      })
    : products;

  return NextResponse.json({ products: filtered, migrated: hasHubCols });
}
