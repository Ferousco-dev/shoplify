import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import type { SupplierData } from "@/lib/hub/shot-prompt";

export const runtime = "nodejs";
export const maxDuration = 60;

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

/**
 * Download ONE of a product's own supplier ("source") photos as a file.
 *
 * The browser cannot fetch these itself: Amazon and Alibaba send no CORS headers, so the
 * page had no way to offer "download all source images" (the client: "there is no button").
 * The photo is fetched server-side and returned as an attachment.
 *
 * Index-based on purpose: the URL fetched is always one already stored on THIS store's
 * product, never a caller-supplied address, so this cannot be used to fetch arbitrary URLs.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const i = Number(new URL(req.url).searchParams.get("i"));
  if (!Number.isInteger(i) || i < 0) return NextResponse.json({ error: "i (image index) required" }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from("products")
    .select("sku, attributes")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const supplier = (data.attributes as { supplier?: SupplierData } | null)?.supplier;
  const images = (supplier?.images ?? []).filter(Boolean);
  const url = images[i];
  if (!url) return NextResponse.json({ error: "No such source image" }, { status: 404 });

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return NextResponse.json({ error: `source host returned HTTP ${res.status}` }, { status: 502 });
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ext = EXT[type] ?? (url.split("?")[0].split(".").pop() || "jpg").slice(0, 4).toLowerCase();
    const name = `${(data.sku as string | null) ?? "product"}_source_${String(i + 1).padStart(2, "0")}.${ext}`.replace(/[^\w.\-]/g, "_");
    return new NextResponse(Buffer.from(await res.arrayBuffer()), {
      headers: {
        "Content-Type": type || "image/jpeg",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (e) {
    return NextResponse.json({ error: `could not fetch the source image: ${(e as Error).message}` }, { status: 502 });
  }
}
