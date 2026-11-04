/**
 * Pick the newest version of each slot (product + shot + colour) from lightweight rows.
 * The hub page only ever shows the newest version per slot, so it should not download the others on every poll.
 * Tie-break on created_at, matching latestByShot() in the page.
 */
export type SlimJob = { id: string; module: string; colour_variant: string | null; version: number; created_at: string };

export function latestJobIds(rows: SlimJob[]): string[] {
  const best = new Map<string, SlimJob>();
  for (const r of rows) {
    const k = `${r.module}|${r.colour_variant ?? ""}`;
    const p = best.get(k);
    if (!p || r.version > p.version || (r.version === p.version && r.created_at > p.created_at)) best.set(k, r);
  }
  return [...best.values()].map((r) => r.id);
}
