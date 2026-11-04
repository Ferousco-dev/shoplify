import { NextResponse, after } from "next/server";
import { runNextHubJob } from "@/lib/hub/queue";
import { fastPath } from "@/lib/hub/fast-path";

export const runtime = "nodejs";
export const maxDuration = 300;

// Drain as MANY jobs as fit in one invocation before handing off, rather than
// one-job-per-call. The old design tapped the next job via after() — code that
// runs after the response is sent, which Vercel does not reliably execute when
// it tears the function down. One dropped tap froze the whole batch on "Queued".
// Processing several jobs per call cuts a 21-shot product from ~21 fragile
// hand-offs to ~4, so a dropped tap is far rarer; the scheduled sweep recovers
// whatever still slips through.
const TIME_BUDGET_MS = 270_000; // leave headroom under the 300s wall
const PER_JOB_GUARD_MS = 90_000; // stop starting new jobs if under this remains

/**
 * Internal worker: drain queued Hub generation jobs for a store, then hand off
 * to a fresh invocation if any remain (so we never hit the 300s wall mid-job).
 */
export async function POST(req: Request) {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  if (!secret || req.headers.get("x-runner-secret") !== secret) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { storeId?: string };
  if (!body.storeId) {
    return NextResponse.json({ error: "storeId required" }, { status: 400 });
  }

  const start = Date.now();
  let processed = 0;
  let remaining = false;
  let lastError: string | undefined;
  let madeProgress = false;

  // Run several workers at once. Each claims a different job (the claim is an atomic compare-and-swap),
  // so K workers are K images in flight. This is the main speed-up: 21 shots one after another took
  // 15-20 minutes. HUB_CONCURRENCY tunes it without a deploy (Gemini's rate limit is the ceiling).
  const workers = Math.max(1, Math.min(6, Number(process.env.HUB_CONCURRENCY) || (fastPath() ? 3 : 1)));
  const worker = async (index: number) => {
    // Stagger the start: workers that begin at the same instant all see the same oldest job, and all but
    // one lose the claim race.
    await new Promise((r) => setTimeout(r, index * 700));
    let idleTries = 0;
    do {
      const result = await runNextHubJob(body.storeId!);
      if (result.ran) { processed++; madeProgress = true; idleTries = 0; }
      if (result.error) lastError = result.error;
      remaining = result.remaining;
      if (!remaining) break;
      if (!result.ran) {
        // Nothing claimed. With several workers this is usually a lost claim race and the queue still has
        // work, so look again a few times before giving up (a backed-off job still ends the loop).
        if (workers > 1 && ++idleTries <= 4) {
          await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
          continue;
        }
        break;
      }
    } while (Date.now() - start < TIME_BUDGET_MS - PER_JOB_GUARD_MS);
  };
  await Promise.all(Array.from({ length: workers }, (_, i) => worker(i)));

  // Anything left over → hand off to a fresh invocation with a full time budget.
  //
  // ONLY when this invocation actually processed something. A backoff (hero
  // still generating elsewhere, or a lost claim race) used to hand off anyway,
  // and the fresh invocation hit the same backoff and handed off again - a
  // busy-loop of serverless calls for as long as the blocking job ran. The
  // runner that owns the in-flight job continues its own chain, and the cron
  // sweep recovers a genuinely dropped one.
  if (remaining && madeProgress) {
    const origin = new URL(req.url).origin;
    after(async () => {
      await fetch(`${origin}/api/hub/jobs/run-next`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-runner-secret": secret },
        body: JSON.stringify({ storeId: body.storeId }),
      }).catch((e) => console.error(`[hub-run-next] hand-off failed:`, e));
    });
  }

  return NextResponse.json({ processed, remaining, error: lastError });
}
