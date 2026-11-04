import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { latestJobIds, type SlimJob } from "@/lib/hub/latest-jobs";

export const runtime = "nodejs";

export type HubGenJob = {
  id: string;
  product_id: string;
  module: string;
  colour_variant: string | null;
  engine: string;
  status: "queued" | "generating" | "done" | "failed" | "rejected";
  image_url: string | null;
  prompt: string | null;
  version: number;
  parent_job_id: string | null;
  approved: boolean;
  pushed_at: string | null;
  alt_text: string | null;
  error: string | null;
  script: string | null;
  aspect_ratio: string | null;
  created_at: string;
  /** The screen's verdict on this image. Null before the grader has run. */
  qa: { score: number; pass: boolean; problems?: string[]; summary?: string; grader?: string } | null;
};

/** List generation jobs for a product (queue progress + Review Viewer grid). */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const productId = new URL(req.url).searchParams.get("productId");
  if (!productId) return NextResponse.json({ error: "productId required" }, { status: 400 });

  // latest=1 (the hub page poll): only the newest version of each slot. Done in two steps so the saving happens
  // in the database: first a tiny id/version listing, then the full rows for just the winners. (Filtering in
  // JavaScript after a full select would not reduce what the database sends.)
  const latestOnly = new URL(req.url).searchParams.get("latest") === "1";
  let ids: string[] | null = null;
  if (latestOnly) {
    const slim = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("id, module, colour_variant, version, created_at")
      .eq("store_id", auth.storeId)
      .eq("product_id", productId);
    if (slim.error) return NextResponse.json({ error: slim.error.message }, { status: 500 });
    ids = latestJobIds((slim.data ?? []) as SlimJob[]);
  }

  let query = supabaseAdmin
    .from("hub_generation_jobs")
    .select(
      // No prompt/script here: they are 3-17 KB per job and this list is polled every few seconds. See ./[id]/prompt.
      "id, product_id, module, colour_variant, engine, status, image_url, version, parent_job_id, approved, pushed_at, alt_text, error, aspect_ratio, created_at, qa",
    )
    .eq("store_id", auth.storeId)
    .eq("product_id", productId);
  if (ids) query = query.in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  const { data, error } = await query.order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const jobs = ((data ?? []) as Array<Omit<HubGenJob, "prompt" | "script">>).map((j) => ({ ...j, prompt: null, script: null })) as HubGenJob[];
  const summary = {
    total: jobs.length,
    queued: jobs.filter((j) => j.status === "queued").length,
    generating: jobs.filter((j) => j.status === "generating").length,
    done: jobs.filter((j) => j.status === "done").length,
    failed: jobs.filter((j) => j.status === "failed").length,
  };
  return NextResponse.json({ jobs, summary });
}
