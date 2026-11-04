import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { scheduleHubRunnerKick } from "@/lib/hub/kick";

export const runtime = "nodejs";
// The scheduled runner kick waits for a multi-minute generation; give it room.
export const maxDuration = 300;

/**
 * Watchdog kick, called by the product page when a job has sat in "queued" with
 * nothing generating. A dropped runner kick used to strand a regenerate until the
 * once-a-day sweep (jobs were observed waiting 50+ minutes). This re-kicks the
 * runner only when there really is queued work and nothing in flight, so it is
 * safe to call repeatedly: the runner's atomic claim prevents double processing.
 */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as { productId?: string };

  let q = supabaseAdmin
    .from("hub_generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("store_id", auth.storeId)
    .eq("status", "queued");
  if (body.productId) q = q.eq("product_id", body.productId);
  const { count: queued } = await q;
  if (!queued) return NextResponse.json({ ok: true, kicked: false, queued: 0 });

  const { count: generating } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("store_id", auth.storeId)
    .eq("status", "generating")
    .gt("updated_at", new Date(Date.now() - 4 * 60_000).toISOString());
  // Something is actively running: its own chain will pick the queued job up.
  if (generating) return NextResponse.json({ ok: true, kicked: false, queued, generating });

  scheduleHubRunnerKick(new URL(req.url).origin, auth.storeId);
  return NextResponse.json({ ok: true, kicked: true, queued });
}
