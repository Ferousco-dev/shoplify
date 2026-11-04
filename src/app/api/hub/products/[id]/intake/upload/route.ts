import { NextResponse } from "next/server";
import crypto from "crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { getHubStorage } from "@/lib/hub/storage";
import { readIntake } from "@/lib/hub/intake";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Setup-time photo upload. Saves the file and records its URL on intake.uploaded (and selects it).
 * Unlike /upload it creates no job row: it is a source photo, not a generated image.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, sku, attributes")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  let file: File | null = null;
  try {
    file = (await req.formData()).get("file") as File | null;
  } catch {
    return NextResponse.json({ error: "Expected multipart form-data with a 'file'" }, { status: 400 });
  }
  if (!file) return NextResponse.json({ error: "file is required" }, { status: 400 });
  const mimeType = file.type || "image/jpeg";
  if (!mimeType.startsWith("image/")) return NextResponse.json({ error: "Only image files are allowed" }, { status: 400 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = mimeType.split("/")[1]?.split("+")[0] || "jpg";
  try {
    const storage = await getHubStorage(auth.storeId);
    const saved = await storage.save({
      sku: (product.sku as string | null) ?? id,
      folder: "Approved",
      filename: `source-${crypto.randomUUID().slice(0, 8)}.${ext}`,
      bytes,
      mimeType,
    });
    const { updateAttrs } = await import("@/lib/hub/product-attrs");
    let next: ReturnType<typeof readIntake> = null;
    const ok = await updateAttrs(id, (attrs) => {
      const intake = readIntake(attrs) ?? { stage: "setup" as const };
      next = { ...intake, uploaded: [...(intake.uploaded ?? []), saved.url], photos: [...(intake.photos ?? []), saved.url] };
      return { ...attrs, intake: next };
    }, { storeId: auth.storeId });
    if (!ok) throw new Error("Could not save the uploaded photo, please try again.");
    return NextResponse.json({ ok: true, url: saved.url, intake: next });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
