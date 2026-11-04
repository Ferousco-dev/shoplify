import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  readProductMemory,
  readStoreMemory,
  deleteMemoryEntry,
  rememberCorrection,
} from "@/lib/hub/correction-memory";

export const runtime = "nodejs";

/**
 * Correction memory. DES-109 / REQ-111.
 * GET  ?productId= - the entries that apply (store scope + that product's).
 * POST { productId, rule, scope?, shotId? } - add a rule by hand.
 * DELETE { productId?, entryId } - forget one. Deletion is the client's power
 * alone; the pipeline never silently removes what she taught it.
 */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const productId = new URL(req.url).searchParams.get("productId");

  const store = await readStoreMemory(auth.storeId);
  let product: Awaited<ReturnType<typeof readProductMemory>> = [];
  if (productId) {
    const { data } = await supabaseAdmin
      .from("products").select("id").eq("id", productId).eq("store_id", auth.storeId).maybeSingle();
    if (!data) return NextResponse.json({ error: "Product not found" }, { status: 404 });
    product = await readProductMemory(productId);
  }
  return NextResponse.json({ store, product });
}

export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = (await req.json().catch(() => ({}))) as {
    productId?: string; rule?: string; scope?: string; shotId?: string;
  };
  if (!body.productId || !body.rule?.trim()) {
    return NextResponse.json({ error: "productId and rule required" }, { status: 400 });
  }
  const { data } = await supabaseAdmin
    .from("products").select("id").eq("id", body.productId).eq("store_id", auth.storeId).maybeSingle();
  if (!data) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const res = await rememberCorrection({
    storeId: auth.storeId,
    productId: body.productId,
    rule: body.rule,
    scope: body.scope === "store" ? "store" : "product",
    shotId: body.shotId ?? null,
    source: "manual",
  });
  if (res.action === "refused") {
    return NextResponse.json({ error: res.reason }, { status: 400 });
  }
  return NextResponse.json({ ok: true, ...res });
}

export async function DELETE(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = (await req.json().catch(() => ({}))) as { productId?: string; entryId?: string };
  if (!body.entryId) return NextResponse.json({ error: "entryId required" }, { status: 400 });
  if (body.productId) {
    const { data } = await supabaseAdmin
      .from("products").select("id").eq("id", body.productId).eq("store_id", auth.storeId).maybeSingle();
    if (!data) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  }
  const removed = await deleteMemoryEntry({
    storeId: auth.storeId,
    productId: body.productId ?? null,
    entryId: body.entryId,
  });
  return NextResponse.json({ ok: removed });
}
