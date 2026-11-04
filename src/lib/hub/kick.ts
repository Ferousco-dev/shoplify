import { after } from "next/server";

/**
 * Kick the generation runner for a store.
 *
 * The runner call stays open for the whole multi-minute run, so it must be issued
 * from after() (so the response is not held) on a route with a large maxDuration
 * (so the platform does not cut the wait short). Regenerate, retry and generate
 * all used to await it inline or from a route with the default time limit; a cut
 * kick left the job queued until the once-a-day sweep. Outside a request scope
 * (scripts) after() is unavailable, so fall back to awaiting directly.
 */
export function scheduleHubRunnerKick(origin: string, storeId: string): void {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  const run = () =>
    fetch(`${origin}/api/hub/jobs/run-next`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-runner-secret": secret },
      body: JSON.stringify({ storeId }),
    })
      .then(() => undefined)
      .catch((e) => console.error(`[hub-kick] runner kick-off failed:`, e));
  try {
    after(run);
  } catch {
    void run();
  }
}

/**
 * Fire-and-forget kick of the push runner. Use inside next/server after() so it
 * survives the serverless function returning on Vercel.
 */
export async function kickPushRunner(
  origin: string,
  storeId: string,
  productId: string,
): Promise<void> {
  const secret = process.env.RUNNER_SECRET || process.env.SESSION_SECRET || "";
  await fetch(`${origin}/api/hub/push/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-runner-secret": secret },
    body: JSON.stringify({ storeId, productId }),
  }).catch((e) => console.error(`[hub-kick] push runner kick-off failed:`, e));
}
