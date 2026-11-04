import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";

const num = (v: unknown): number | undefined => {
  const m = String(v ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};

/**
 * POST /api/hub/products/manual { name, length, width, height, notes }
 *
 * Create a product with NO supplier link. For when the listing is dead ("1688: unavailable"), blocked, or the
 * product has no listing at all. The person types the name, size and a short description, then adds photos on
 * the Setup screen. Everything downstream (angles, approval, the full set) works exactly as for a scraped product.
 */
export async function POST(req: Request) {
  const store = await requireStore();
  if ("error" in store) return NextResponse.json({ error: store.error }, { status: store.status });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  if (name.length < 3) return NextResponse.json({ error: "Give the product a name (at least 3 letters)." }, { status: 400 });

  const length = num(body.length), width = num(body.width), height = num(body.height);
  if (!length && !width && !height) {
    return NextResponse.json({ error: "Add at least one measurement (for example length in cm) so the product is drawn at the right size." }, { status: 400 });
  }
  const notes = String(body.notes ?? "").trim();
  const sku = `manual-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24)}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const cm = (n?: number) => (n ? `${n} cm` : undefined);
  const dims = { length_cm: length, width_cm: width, height_cm: height, summary: [length, width, height].filter(Boolean).join("x") + " cm" };

  const { data, error } = await supabaseAdmin
    .from("products")
    .insert({
      store_id: store.storeId,
      sku,
      title: name,
      description_raw: notes || null,
      source_supplier: "manual",
      source_url: "manual",
      hub_status: "live",
      hub_generation_status: "not_started",
      hub_last_scraped: now,
      status: "hub_live",
      updated_at: now,
      attributes: {
        supplier: {
          sku, article_no: null, images: [], images1688: [], imagesAmazon: [], imagesSource: "manual", videoUrl: null,
          colours: [], dimensions: dims, dimensionsSource: "manual", attributes: {},
          copy: { title: name, description: notes || undefined },
          alibaba1688: null, amazon: null, general: null,
        },
        intake: { stage: "setup" },
        manual_vars: { length: cm(length), width: cm(width), height: cm(height), ...(notes ? { product_notes: notes } : {}) },
      },
    })
    .select("id")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, productId: data.id });
}
