import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Supabase storage garbage collection.
 *
 * Supabase is a STAGING area, not the archive. Generated images live there only
 * so the review UI has something to show; the durable copies are Google Drive
 * (when the store has connected it) and Shopify's CDN once an image is pushed.
 * When a store has Drive connected, hub images never touch Supabase at all —
 * getHubStorage returns the Drive backend and Supabase is bypassed.
 *
 * That leaves orphans: everything written before Drive was connected, plus
 * rejected best-of-N versions nothing ever pointed at. This reclaims them.
 *
 * THE SAFETY RULE, and the reason this is a reference-check rather than a
 * date-sweep: an object is only ever a candidate when NOTHING in the database
 * points at it. That single rule also protects a store WITHOUT Drive connected,
 * whose only copy of an image is the Supabase one — those objects are
 * referenced by hub_generation_jobs.image_url, so they can never be swept.
 *
 * Protected prefixes are the second rule, for objects referenced by CODE rather
 * than by a row: hub/_assets/founder.png is the founder identity reference that
 * every person shot is generated from, and it lives in storage under a fixed
 * path that no table mentions.
 */

const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "shopify-ai";

/**
 * Never swept, whatever the reference check says. These are addressed by code
 * at a fixed path, so no database row mentions them.
 */
export const PROTECTED_PREFIXES = [
  "hub/_assets/", // founder.png — the founder identity reference (hub/founder.ts)
  "hub/_library/", // shared library assets addressed by fixed path
];

export type SweepCandidate = { path: string; bytes: number; createdAt: string | null };

export type SweepResult = {
  bucket: string;
  scanned: number;
  scannedBytes: number;
  /** Skipped because a database row points at them. */
  referenced: number;
  referencedBytes: number;
  /** Skipped because of PROTECTED_PREFIXES. */
  protectedCount: number;
  protectedBytes: number;
  /** Skipped because they are newer than the age guard. */
  tooNew: number;
  tooNewBytes: number;
  candidates: SweepCandidate[];
  candidateBytes: number;
  /** Populated only when dryRun is false. */
  deleted: number;
  deletedBytes: number;
  errors: string[];
};

/**
 * Every storage path the database points at.
 *
 * Deliberately crude: it scans whole rows as JSON and pulls out anything that
 * looks like a public storage URL, rather than naming columns. A column added
 * later that happens to hold an image URL is then covered automatically — the
 * failure mode of missing one is deleting a live asset, so this errs toward
 * treating anything that looks referenced as referenced.
 */
export async function referencedPaths(): Promise<Set<string>> {
  const referenced = new Set<string>();
  // .../storage/v1/object/public/<bucket>/<path>   (also /sign/ and /authenticated/)
  const urlRe = new RegExp(
    `/storage/v1/object/(?:public|sign|authenticated)/${BUCKET}/([^"'?\\s\\\\]+)`,
    "g",
  );

  const tables = ["hub_generation_jobs", "hub_blocks", "products", "stores"];
  for (const table of tables) {
    let from = 0;
    const page = 500;
    for (;;) {
      const { data, error } = await supabaseAdmin.from(table).select("*").range(from, from + page - 1);
      if (error) {
        // Only a table that genuinely does not exist is skippable. Any OTHER
        // error (a transient network/database blip) leaves this table's
        // references unknown - and everything it referenced would look
        // unreferenced to the delete pass. Abort the sweep instead: skipping
        // a GC run is free, deleting a live image is not.
        if (/does not exist|42P01/i.test(error.message)) break;
        throw new Error(`referencedPaths: could not read ${table} (${error.message}) - aborting the sweep rather than risking live assets`);
      }
      const rows = data ?? [];
      for (const row of rows) {
        const blob = JSON.stringify(row);
        for (const m of blob.matchAll(urlRe)) {
          referenced.add(decodeURIComponent(m[1]));
        }
        // image_path / storage paths are stored bare, without the URL wrapper.
        const bare = (row as Record<string, unknown>).image_path;
        if (typeof bare === "string" && bare.trim()) referenced.add(bare.trim());
      }
      if (rows.length < page) break;
      from += page;
    }
  }
  return referenced;
}

/** Walk every object in the bucket. */
async function listAll(): Promise<Array<{ path: string; bytes: number; createdAt: string | null }>> {
  const out: Array<{ path: string; bytes: number; createdAt: string | null }> = [];

  async function walk(prefix: string, depth: number): Promise<void> {
    if (depth > 6) return;
    let offset = 0;
    for (;;) {
      const { data, error } = await supabaseAdmin.storage
        .from(BUCKET)
        .list(prefix, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
      if (error || !data?.length) return;
      for (const item of data) {
        const path = prefix ? `${prefix}/${item.name}` : item.name;
        const size = (item.metadata as { size?: number } | null | undefined)?.size;
        if (size != null) {
          out.push({ path, bytes: size, createdAt: (item.created_at as string | null) ?? null });
        } else {
          await walk(path, depth + 1);
        }
      }
      if (data.length < 100) return;
      offset += 100;
    }
  }

  await walk("", 0);
  return out;
}

/** `.../Generated/thumbs/<name>.webp` -> `.../Generated/<name>` (the stem of its original), else null. */
export function thumbStem(path: string): string | null {
  const m = path.match(/^(.*\/Generated\/)thumbs\/(.+)\.webp$/);
  return m ? m[1] + m[2] : null;
}
const stemOf = (path: string) => path.replace(/\.[a-z0-9]+$/i, "");

export function isProtected(path: string): boolean {
  return PROTECTED_PREFIXES.some((p) => path.startsWith(p));
}

/**
 * Find (and optionally delete) unreferenced Supabase storage objects.
 *
 * @param opts.dryRun         Default TRUE. Nothing is deleted unless explicitly false.
 * @param opts.olderThanDays  Age guard, default 7. An object still being written
 *                            or awaiting its first DB write is never swept.
 */
export async function sweepStorage(opts?: {
  dryRun?: boolean;
  olderThanDays?: number;
}): Promise<SweepResult> {
  const dryRun = opts?.dryRun !== false;
  const olderThanDays = opts?.olderThanDays ?? Number(process.env.HUB_STORAGE_GC_DAYS ?? 7);
  const cutoff = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;

  const result: SweepResult = {
    bucket: BUCKET,
    scanned: 0,
    scannedBytes: 0,
    referenced: 0,
    referencedBytes: 0,
    protectedCount: 0,
    protectedBytes: 0,
    tooNew: 0,
    tooNewBytes: 0,
    candidates: [],
    candidateBytes: 0,
    deleted: 0,
    deletedBytes: 0,
    errors: [],
  };

  const [refs, objects] = await Promise.all([referencedPaths(), listAll()]);
  const refStems = new Set([...refs].map(stemOf));

  for (const o of objects) {
    result.scanned++;
    result.scannedBytes += o.bytes;

    if (isProtected(o.path)) {
      result.protectedCount++;
      result.protectedBytes += o.bytes;
      continue;
    }
    // A thumbnail is not stored in any row (its URL is derived from the original's), so it counts as referenced
    // exactly when its original is. Without this the sweep would delete every thumbnail after the age guard.
    const ts = thumbStem(o.path);
    if (ts && refStems.has(ts)) {
      result.referenced++;
      result.referencedBytes += o.bytes;
      continue;
    }
    if (refs.has(o.path)) {
      result.referenced++;
      result.referencedBytes += o.bytes;
      continue;
    }
    if (o.createdAt && Date.parse(o.createdAt) > cutoff) {
      result.tooNew++;
      result.tooNewBytes += o.bytes;
      continue;
    }
    result.candidates.push(o);
    result.candidateBytes += o.bytes;
  }

  if (dryRun || !result.candidates.length) return result;

  // Delete in batches; Supabase caps how many paths one remove() accepts.
  const BATCH = 100;
  for (let i = 0; i < result.candidates.length; i += BATCH) {
    const slice = result.candidates.slice(i, i + BATCH);
    const { error } = await supabaseAdmin.storage.from(BUCKET).remove(slice.map((c) => c.path));
    if (error) {
      result.errors.push(`batch at ${i}: ${error.message}`);
      continue;
    }
    result.deleted += slice.length;
    result.deletedBytes += slice.reduce((n, c) => n + c.bytes, 0);
  }

  return result;
}


export type PruneResult = {
  dryRun: boolean;
  candidates: number;
  candidateBytesUnknown: true;
  pruned: number;
  errors: string[];
  sample: Array<{ module: string; version: number; path: string }>;
};

/**
 * Retention for regenerated images.
 *
 * Every Regenerate keeps the previous version's file forever, because its row still points at it. For a
 * single-user site that is dead weight. Rule: for each slot (product + shot + colour), keep the NEWEST finished
 * version, and keep anything approved or pushed to Shopify. Older, unapproved, unpushed versions past the age
 * guard lose their file (and their thumbnail) and their row's image fields are cleared.
 *
 * Dry-run by default, like sweepStorage: nothing is deleted unless dryRun is explicitly false.
 */
export async function pruneSupersededVersions(opts?: { dryRun?: boolean; olderThanDays?: number }): Promise<PruneResult> {
  const dryRun = opts?.dryRun !== false;
  const days = opts?.olderThanDays ?? Number(process.env.HUB_PRUNE_DAYS ?? 7);
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const result: PruneResult = { dryRun, candidates: 0, candidateBytesUnknown: true, pruned: 0, errors: [], sample: [] };

  type Row = { id: string; product_id: string; module: string; colour_variant: string | null; version: number; status: string; approved: boolean | null; pushed_at: string | null; image_path: string | null; created_at: string };
  const rows: Row[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("id, product_id, module, colour_variant, version, status, approved, pushed_at, image_path, created_at")
      .range(from, from + 499);
    if (error) throw new Error(`pruneSupersededVersions: could not read jobs (${error.message}), aborting rather than risking live images`);
    rows.push(...((data ?? []) as Row[]));
    if ((data ?? []).length < 500) break;
  }

  const newestDone = new Map<string, number>();
  const key = (r: Row) => `${r.product_id}|${r.module}|${r.colour_variant ?? ""}`;
  for (const r of rows) if (r.status === "done" && r.image_path) newestDone.set(key(r), Math.max(newestDone.get(key(r)) ?? 0, r.version));

  const doomed = rows.filter(
    (r) =>
      r.status === "done" &&
      !!r.image_path &&
      !r.approved &&
      !r.pushed_at &&
      r.version < (newestDone.get(key(r)) ?? 0) &&
      Date.parse(r.created_at) < cutoff &&
      !isProtected(r.image_path),
  );
  result.candidates = doomed.length;
  result.sample = doomed.slice(0, 8).map((r) => ({ module: r.module, version: r.version, path: r.image_path! }));
  if (dryRun || !doomed.length) return result;

  const BATCH = 100;
  for (let i = 0; i < doomed.length; i += BATCH) {
    const slice = doomed.slice(i, i + BATCH);
    const paths = slice.flatMap((r) => {
      const t = r.image_path!.replace(/^(.*\/Generated\/)(.+)\.[a-z0-9]+$/i, "$1thumbs/$2.webp");
      return t !== r.image_path ? [r.image_path!, t] : [r.image_path!];
    });
    const { error } = await supabaseAdmin.storage.from(BUCKET).remove(paths);
    if (error) { result.errors.push(`batch at ${i}: ${error.message}`); continue; }
    const { error: uerr } = await supabaseAdmin
      .from("hub_generation_jobs")
      .update({ image_url: null, image_path: null })
      .in("id", slice.map((r) => r.id));
    if (uerr) { result.errors.push(`clearing rows at ${i}: ${uerr.message}`); continue; }
    result.pruned += slice.length;
  }
  return result;
}
