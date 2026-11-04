import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { DEFAULT_BRAND_BLOCK } from "@/lib/hub/blocks";

export const runtime = "nodejs";

export type HubSettings = {
  brandBlock: string;
  config: Record<string, unknown>;
  isDefault: boolean;
};

/** Get the store's Brand Block + Hub config, falling back to the default. */
export async function GET() {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { data, error } = await supabaseAdmin
    .from("hub_settings")
    .select("brand_block, config")
    .eq("store_id", auth.storeId)
    .maybeSingle();

  // Pre-migration or unset — return the default so the editor is usable.
  if (error && error.code !== "42P01") {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const brandBlock = (data?.brand_block as string | undefined)?.trim() || DEFAULT_BRAND_BLOCK;
  return NextResponse.json({
    brandBlock,
    config: (data?.config as Record<string, unknown>) ?? {},
    isDefault: !data?.brand_block,
  } satisfies HubSettings);
}

/** Save the Brand Block and/or Hub config (upsert per store). */
export async function PUT(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as {
    brandBlock?: string;
    config?: Record<string, unknown>;
  };

  const update: Record<string, unknown> = {
    store_id: auth.storeId,
    updated_at: new Date().toISOString(),
  };
  if (body.brandBlock !== undefined) update.brand_block = body.brandBlock;
  if (body.config !== undefined) update.config = body.config;

  const { error } = await supabaseAdmin
    .from("hub_settings")
    .upsert(update, { onConflict: "store_id" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
