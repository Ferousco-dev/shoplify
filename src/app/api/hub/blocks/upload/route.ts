import { NextResponse } from "next/server";
import crypto from "crypto";
import { requireStore } from "@/lib/session";
import { getHubStorage } from "@/lib/hub/storage";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Upload a reference image for a Block-library block (Scene / Character /
 * PeelKit). Unlike the product upload this isn't tied to a SKU — it stores under
 * a shared `_library` folder and just returns the public URL, which the UI then
 * feeds to /api/hub/analyse and saves in the block's meta.thumbnail_url.
 */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let file: File | null = null;
  try {
    const form = await req.formData();
    file = form.get("file") as File | null;
  } catch {
    return NextResponse.json({ error: "Expected multipart form-data with a 'file'" }, { status: 400 });
  }
  if (!file) return NextResponse.json({ error: "file is required" }, { status: 400 });

  const mimeType = file.type || "image/jpeg";
  if (!mimeType.startsWith("image/")) {
    return NextResponse.json({ error: "Only image files are allowed" }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = mimeType.split("/")[1]?.split("+")[0] || "jpg";

  try {
    const storage = await getHubStorage(auth.storeId);
    const saved = await storage.save({
      sku: "_library",
      folder: "Blocks",
      filename: `block-${crypto.randomUUID().slice(0, 8)}.${ext}`,
      bytes,
      mimeType,
    });
    return NextResponse.json({ ok: true, url: saved.url });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
