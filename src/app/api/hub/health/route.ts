import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Deployment health check — "can this build actually generate a product?"
 *
 * Tonight's stall was a file that exists in the repo and on every dev machine
 * but was missing from the serverless bundle, so it only failed in production,
 * nine shots into an hour-long run. Nothing catches that class of fault: it is
 * not a type error, not a build error, and retrying makes no difference.
 *
 * This asserts the things a run depends on BEFORE a run needs them, so a broken
 * deploy is visible in seconds instead of mid-batch. Read-only and cheap — it
 * loads files, checks credentials are present, and pings Airtable's metadata
 * endpoint. It never generates an image or spends provider credits.
 *
 * GET /api/hub/health            → public summary (ok / degraded / failing)
 * GET /api/hub/health?full=1     → per-check detail, requires the runner secret
 */

type Check = { name: string; ok: boolean; detail: string; critical: boolean };

async function check(
  name: string,
  critical: boolean,
  fn: () => Promise<string>,
): Promise<Check> {
  try {
    return { name, ok: true, detail: await fn(), critical };
  } catch (e) {
    return { name, ok: false, detail: (e as Error).message.slice(0, 200), critical };
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const wantsFull = url.searchParams.get("full") === "1";
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  const authorised = !!secret && req.headers.get("x-runner-secret") === secret;

  const checks = await Promise.all([
    // The exact fault that broke tonight's run.
    check("founder reference photo", true, async () => {
      const { getFounderReferenceUrl } = await import("@/lib/hub/founder");
      const u = await getFounderReferenceUrl();
      if (!u) throw new Error("sample/founder.png is not readable in this deployment");
      return "loads and is published";
    }),

    // Same tracing hazard: read with fs at request time, invisible to the bundler.
    check("prompt templates", true, async () => {
      const { loadPrompt } = await import("@/lib/prompts");
      const t = await loadPrompt("copy/copy_pdp_v1.md");
      if (!t?.body) throw new Error("copy/copy_pdp_v1.md is empty or missing");
      return "readable";
    }),

    check("shot catalog", true, async () => {
      const { SHOTS } = await import("@/lib/hub/shots");
      if (!SHOTS?.length) throw new Error("shot catalog is empty");
      return `${SHOTS.length} shots`;
    }),

    check("database", true, async () => {
      const { error, count } = await supabaseAdmin
        .from("products")
        .select("id", { count: "exact", head: true });
      if (error) throw new Error(error.message);
      return `reachable (${count ?? 0} products)`;
    }),

    // Generation cannot start without somewhere to put the output.
    check("image storage", true, async () => {
      const bucket = process.env.R2_BUCKET_NAME || "alivous";
      const { existsInR2 } = await import("@/lib/storage/r2");
      await existsInR2("health-check-probe");
      return `Cloudflare R2 bucket "${bucket}" reachable (zero egress)`;
    }),

    check("image model key", true, async () => {
      if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set");
      // A key being present said nothing: a project with blocked billing passed this check.
      const { aiPreflight } = await import("@/lib/hub/ai-preflight");
      const pf = await aiPreflight();
      if (!pf.ok) throw new Error(pf.reason);
      return process.env.GEMINI_IMAGE_MODEL || "default model";
    }),

    check("scraper key", true, async () => {
      if (!process.env.APIFY_TOKEN) throw new Error("APIFY_TOKEN is not set");
      return "present";
    }),

    // Non-critical: the pipeline still runs, the client just won't see mirrored data.
    check("airtable", false, async () => {
      const { data } = await supabaseAdmin
        .from("store_integrations")
        .select("config")
        .eq("integration_type", "airtable")
        .limit(1)
        .maybeSingle();
      const cfg = (data?.config ?? {}) as Record<string, string>;
      if (!cfg.pat || !cfg.base_id) throw new Error("no Airtable integration configured");
      const res = await fetch(`https://api.airtable.com/v0/meta/bases/${cfg.base_id}/tables`, {
        headers: { Authorization: `Bearer ${cfg.pat}` },
      });
      if (!res.ok) throw new Error(`Airtable returned ${res.status}`);
      return "base reachable";
    }),

    check("notifications", false, async () => {
      const channels: string[] = [];
      if (process.env.HUB_NTFY_TOPIC) channels.push("ntfy");
      if (process.env.RESEND_API_KEY) channels.push("email");
      const { count } = await supabaseAdmin
        .from("store_integrations")
        .select("id", { count: "exact", head: true })
        .eq("integration_type", "fcm_tokens");
      if (count) channels.push("device push");
      if (!channels.length) throw new Error("no delivery channel configured — alerts go nowhere");
      return channels.join(", ");
    }),

    check("stall recovery", false, async () => {
      if (!secret) throw new Error("RUNNER_SECRET/SESSION_SECRET unset — the sweep cannot authenticate");
      return "runner secret present";
    }),
  ]);

  const failedCritical = checks.filter((c) => !c.ok && c.critical);
  const failedOptional = checks.filter((c) => !c.ok && !c.critical);
  const status = failedCritical.length ? "failing" : failedOptional.length ? "degraded" : "ok";

  const body: Record<string, unknown> = {
    status,
    summary: `${checks.filter((c) => c.ok).length}/${checks.length} checks passing`,
    // Always name what is broken — a health check that hides the fault is no
    // better than the silent failures it exists to catch.
    problems: [...failedCritical, ...failedOptional].map((c) => `${c.name}: ${c.detail}`),
  };
  if (wantsFull && authorised) body.checks = checks;
  else if (wantsFull) body.checks = "forbidden — send x-runner-secret for per-check detail";

  return NextResponse.json(body, { status: failedCritical.length ? 503 : 200 });
}
