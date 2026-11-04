import { NextResponse } from "next/server";
import { scheduleHubRunnerKick } from "@/lib/hub/kick";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { COLOUR_VARIANTS } from "@/lib/hub/constants";
import { pullCopyFromAirtable } from "@/lib/hub/airtable-sync";

export const runtime = "nodejs";
// The runner kick waits for a multi-minute generation; give it room.
export const maxDuration = 300;

/**
 * Enqueue generation jobs for a product.
 *
 * One job per colour variant (each = a separate image). Prompts are NOT
 * assembled here — the runner assembles at generate-time (one Claude call per
 * job), so this route stays fast. Kicks the runner via after().
 */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as {
    productId?: string;
    module?: string;
    engine?: string;
    colourVariants?: string[];
    sceneBlockId?: string;
    characterBlockId?: string;
    templateBlockId?: string;
    aspectRatio?: string;
    script?: string;
    extra?: string;
  };
  if (!body.productId) {
    return NextResponse.json({ error: "productId required" }, { status: 400 });
  }

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, sku")
    .eq("id", body.productId)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  // Pull the latest client-edited copy from Airtable (source of truth) into the
  // cache so the assembled prompts use it.
  await pullCopyFromAirtable(auth.storeId, body.productId);

  const validKeys = new Set(COLOUR_VARIANTS.map((c) => c.key));
  const variants = (body.colourVariants ?? []).filter((v) => validKeys.has(v));
  // No colour selected → a single base job with no colour injection.
  const colourList: (string | null)[] = variants.length ? variants : [null];

  const engine = body.engine === "nanobanana" ? "nanobanana" : "higgsfield";
  const module = body.module || "product_photos";
  const isVideo = module === "video";

  type GenRow = {
    store_id: string;
    product_id: string;
    module: string;
    engine: string;
    scene_block_id: string | null;
    character_block_id: string | null;
    template_block_id: string | null;
    extra: string | null;
    status: string;
    colour_variant: string | null;
    aspect_ratio: string | null;
    script: string | null;
  };
  const common = {
    store_id: auth.storeId,
    product_id: body.productId,
    module,
    engine,
    scene_block_id: body.sceneBlockId || null,
    character_block_id: body.characterBlockId || null,
    template_block_id: body.templateBlockId || null,
    extra: body.extra || null,
    status: "queued",
  };

  // Video → a single job carrying aspect ratio + script (colour variants N/A).
  // Images → one job per selected colour variant.
  const rows: GenRow[] = isVideo
    ? [{ ...common, colour_variant: null, aspect_ratio: body.aspectRatio || "9:16", script: body.script || null }]
    : colourList.map((colour) => ({ ...common, colour_variant: colour, aspect_ratio: null, script: null }));

  const { data: inserted, error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .insert(rows)
    .select("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await supabaseAdmin
    .from("products")
    .update({
      hub_status: "generating",
      hub_generation_status: "running",
      updated_at: new Date().toISOString(),
    })
    .eq("id", body.productId)
    .eq("store_id", auth.storeId);

  scheduleHubRunnerKick(new URL(req.url).origin, auth.storeId);

  return NextResponse.json({ ok: true, queued: inserted?.length ?? 0 });
}
