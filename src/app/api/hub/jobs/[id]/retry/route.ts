import { NextResponse } from "next/server";
import { scheduleHubRunnerKick } from "@/lib/hub/kick";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";

export const runtime = "nodejs";
// The runner kick waits for a multi-minute generation; give it room.
export const maxDuration = 300;

/** Retry a single failed generation job — re-queue it and kick the runner. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const { data: job } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, status")
    .eq("id", id)
    .eq("store_id", auth.storeId)
    .maybeSingle();
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  if (job.status !== "failed" && job.status !== "rejected") {
    // Retrying a done job would regenerate INTO THE SAME ROW - new bytes, same
    // version, history quietly rewritten. Regenerate exists for that and makes
    // a v+1 alongside the original instead.
    return NextResponse.json(
      { error: `Only failed jobs can be retried (this one is ${job.status}). Use Regenerate for a fresh version.` },
      { status: 409 },
    );
  }

  const { error } = await supabaseAdmin
    .from("hub_generation_jobs")
    .update({ status: "queued", attempt: 0, error: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  scheduleHubRunnerKick(new URL(req.url).origin, auth.storeId);

  return NextResponse.json({ ok: true });
}
