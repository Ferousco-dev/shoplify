import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { MANUAL_VAR_KEYS, readManualVars, type ManualVars } from "@/lib/hub/manual-vars";

export const runtime = "nodejs";

/** Read this product's manual per-product variables (lifestyle rules, micro-focus). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("attributes")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  return NextResponse.json({ manualVars: readManualVars(product.attributes as Record<string, unknown>) });
}

/** Save manual per-product variables (merged into products.attributes.manual_vars). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const body = (await req.json().catch(() => ({}))) as Partial<Record<keyof ManualVars, unknown>>;
  const next: ManualVars = {};
  for (const k of MANUAL_VAR_KEYS) {
    const v = body[k];
    if (typeof v === "string" && v.trim()) next[k] = v.trim();
  }

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("attributes")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const attrs = (product.attributes as Record<string, unknown>) ?? {};
  const { error } = await supabaseAdmin
    .from("products")
    .update({
      attributes: { ...attrs, manual_vars: next },
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, manualVars: next });
}
