import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { enqueueStandardSet } from "@/lib/hub/generate-standard";
import { isVideoAspectRatio } from "@/lib/hub/constants";
import type { ShotGroupKey } from "@/lib/hub/shots";

// The scheduled runner kick waits for a multi-minute generation; give it room.
export const maxDuration = 300;

/**
 * POST /api/hub/generate-standard — enqueue the standard shot set for a product.
 * Body: { productId, groups?: ShotGroupKey[], only?: string[] }.
 */
export async function POST(req: Request) {
  const store = await requireStore();
  if ("error" in store) {
    return NextResponse.json({ error: store.error }, { status: store.status });
  }
  const body = await req.json().catch(() => ({}));
  const productId = typeof body.productId === "string" ? body.productId : "";
  if (!productId) return NextResponse.json({ error: "productId is required" }, { status: 400 });

  // Guard: the product must belong to this store.
  const { data: product } = await (
    await import("@/lib/supabase-admin")
  ).supabaseAdmin
    .from("products")
    .select("id")
    .eq("id", productId)
    .eq("store_id", store.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const groups = Array.isArray(body.groups) ? (body.groups as ShotGroupKey[]) : undefined;
  const only = Array.isArray(body.only) ? (body.only as string[]) : undefined;
  const script = typeof body.script === "string" ? body.script : undefined;
  const aspectRatio =
    typeof body.aspectRatio === "string" && isVideoAspectRatio(body.aspectRatio)
      ? body.aspectRatio
      : undefined;

  try {
    const res = await enqueueStandardSet(store.storeId, productId, { groups, only, script, aspectRatio });
    return NextResponse.json({ ok: true, ...res });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
