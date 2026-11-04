import { NextResponse } from "next/server";
import { scheduleHubRunnerKick } from "@/lib/hub/kick";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";

export const runtime = "nodejs";
// The runner kick scheduled below waits for a multi-minute generation; give it room.
export const maxDuration = 300;

/**
 * Regenerate an image with an edited prompt. Creates a NEW job (next version)
 * alongside the original so the client can compare and approve either. The
 * original is untouched.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const body = (await req.json().catch(() => ({}))) as { prompt?: string };

  const { data: parent } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select(
      "id, product_id, module, colour_variant, engine, scene_block_id, character_block_id, template_block_id, aspect_ratio, script, extra, prompt, version, parent_job_id",
    )
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!parent) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const editedPrompt = body.prompt?.trim() || (parent.prompt as string | null);

  const { data: inserted, error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .insert({
      store_id: auth.storeId,
      product_id: parent.product_id,
      module: parent.module,
      colour_variant: parent.colour_variant,
      engine: parent.engine,
      scene_block_id: parent.scene_block_id,
      character_block_id: parent.character_block_id,
      template_block_id: parent.template_block_id,
      aspect_ratio: parent.aspect_ratio,
      script: parent.script,
      extra: parent.extra,
      // Reuse the edited prompt verbatim — the worker skips re-assembly when a
      // prompt is already present, so inline edits are honoured exactly.
      prompt: editedPrompt,
      version: (parent.version as number) + 1,
      parent_job_id: parent.parent_job_id || parent.id,
      status: "queued",
    })
    .select("id")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await supabaseAdmin
    .from("products")
    .update({ hub_status: "generating", updated_at: new Date().toISOString() })
    .eq("id", parent.product_id)
    .eq("store_id", auth.storeId);

  scheduleHubRunnerKick(new URL(req.url).origin, auth.storeId);

  return NextResponse.json({ ok: true, jobId: inserted.id, version: (parent.version as number) + 1 });
}
