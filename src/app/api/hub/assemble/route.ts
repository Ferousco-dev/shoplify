import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import {
  assembleHubPrompt,
  buildProductBlock,
  DEFAULT_BRAND_BLOCK,
  type ProductForBlock,
} from "@/lib/hub/blocks";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Assemble a final image prompt from the modular blocks. This is the
 * generate-time Claude call (one per job). The UI uses it to preview the
 * assembled prompt before generating; M4's queue calls the same lib fn.
 */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as {
    productId?: string;
    sceneBlockId?: string;
    characterBlockId?: string;
    templateBlockId?: string;
    colourVariantKey?: string;
    module?: string;
    extra?: string;
  };
  if (!body.productId) {
    return NextResponse.json({ error: "productId required" }, { status: 400 });
  }

  const { data: product, error: prodErr } = await supabaseAdmin
    .from("products")
    .select("title, sku, description_raw, category, attributes")
    .eq("id", body.productId)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (prodErr) return NextResponse.json({ error: prodErr.message }, { status: 500 });
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  // Brand block (store setting, default fallback).
  const { data: settings } = await supabaseAdmin
    .from("hub_settings")
    .select("brand_block")
    .eq("store_id", auth.storeId)
    .maybeSingle();
  const brandBlock = (settings?.brand_block as string | undefined)?.trim() || DEFAULT_BRAND_BLOCK;

  // Optional scene / character / template blocks.
  const blockIds = [body.sceneBlockId, body.characterBlockId, body.templateBlockId].filter(Boolean) as string[];
  const blockMap = new Map<string, { tag: string; prompt: string }>();
  if (blockIds.length) {
    const { data: blocks } = await supabaseAdmin
      .from("hub_blocks")
      .select("id, tag, prompt")
      .eq("store_id", auth.storeId)
      .in("id", blockIds);
    for (const b of blocks ?? []) blockMap.set(b.id as string, { tag: b.tag as string, prompt: b.prompt as string });
  }

  try {
    const prompt = await assembleHubPrompt({
      brandBlock,
      productBlock: buildProductBlock(product as ProductForBlock),
      sceneBlock: body.sceneBlockId ? blockMap.get(body.sceneBlockId)?.prompt : null,
      characterBlock: body.characterBlockId ? blockMap.get(body.characterBlockId)?.prompt : null,
      templateBlock: body.templateBlockId ? blockMap.get(body.templateBlockId)?.prompt : null,
      colourVariantKey: body.colourVariantKey ?? null,
      module: body.module || "product_photos",
      extra: body.extra ?? null,
    });
    return NextResponse.json({ prompt });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
