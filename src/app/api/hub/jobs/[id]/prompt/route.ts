import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";

export const runtime = "nodejs";

/**
 * One job's prompt and script, fetched only when someone opens the edit panel.
 *
 * The jobs LIST used to include every job's full prompt (3-17 KB each, for every version of every slot), and the
 * page polls that list every 4 s while generating and every 20 s otherwise. That is tens of MB an hour per open tab
 * of database egress, which is what exhausted the Supabase quota.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;
  const { data, error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("prompt, script")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  return NextResponse.json({ prompt: data.prompt ?? "", script: data.script ?? "" });
}
