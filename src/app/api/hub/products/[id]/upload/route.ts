import { NextResponse } from "next/server";
import crypto from "crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { getHubStorage } from "@/lib/hub/storage";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Manual image add (post-Completed). Saves an uploaded image to storage under
 * /[SKU]/Approved/ only — it is NOT pushed to Shopify. Appears in the Review
 * Viewer as an approved manual add.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, sku")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  let file: File | null = null;
  try {
    const form = await req.formData();
    file = form.get("file") as File | null;
  } catch {
    return NextResponse.json({ error: "Expected multipart form-data with a 'file'" }, { status: 400 });
  }
  if (!file) return NextResponse.json({ error: "file is required" }, { status: 400 });

  const mimeType = file.type || "image/jpeg";
  if (!mimeType.startsWith("image/") && !mimeType.startsWith("video/")) {
    return NextResponse.json({ error: "Only image or video files are allowed" }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = mimeType.split("/")[1]?.split("+")[0] || "jpg";
  const sku = (product.sku as string | null) ?? id;

  let saved;
  try {
    const storage = await getHubStorage(auth.storeId);
    saved = await storage.save({
      sku,
      folder: "Approved",
      filename: `manual-${crypto.randomUUID().slice(0, 8)}.${ext}`,
      bytes,
      mimeType,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  // Record it as an approved, already-delivered manual add (pushed_at set so
  // the Shopify push worker skips it; module 'manual' so the UI labels it).
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from("hub_generation_jobs").insert({
    store_id: auth.storeId,
    product_id: id,
    module: mimeType.startsWith("video/") ? "manual_video" : "manual",
    colour_variant: null,
    engine: "manual",
    status: "done",
    approved: true,
    pushed_at: now,
    image_url: saved.url,
    image_path: saved.path,
    version: 1,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, url: saved.url });
}
