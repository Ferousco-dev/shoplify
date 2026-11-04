import { supabaseAdmin } from "@/lib/supabase-admin";
import { variantsForShot } from "@/lib/hub/slots";
import { SHOTS, type ShotGroupKey } from "@/lib/hub/shots";
import { getAppOrigin } from "@/lib/hub/origin";
import { scheduleHubRunnerKick } from "@/lib/hub/kick";
import type { HubStatus } from "@/lib/hub/constants";

/**
 * Enqueue the standard shot set (the PDF's 20 images + 1 video) for a product.
 *
 * One `hub_generation_jobs` row per shot, keyed by shot id in the `module`
 * column. The fresh set is inserted FIRST and any superseded prior jobs are
 * retired afterwards, so a failure mid-way can never leave the product with no
 * jobs at all. Then the shared run-next runner is kicked (survives Vercel via
 * the caller's after()).
 */
export async function enqueueStandardSet(
  storeId: string,
  productId: string,
  opts?: {
    groups?: ShotGroupKey[];
    only?: string[];
    script?: string;
    aspectRatio?: string;
    /**
     * For AUTOMATIC triggers (webhooks, auto-run, bulk import). Skips the product
     * entirely if it is already generating or already has a finished set.
     *
     * Without this an automatic caller silently destroys work: the first step
     * below DELETES every unpushed job for the shots being (re)generated. The
     * Airtable path is a closed loop — finishing a product syncs it to Airtable,
     * which fires the Airtable webhook, which re-enqueued and wiped the very set
     * that just completed, forever. A human clicking "Generate all" still gets
     * the old force behaviour, because there the wipe IS the intent.
     */
    skipIfActive?: boolean;
  },
): Promise<{ queued: number; skipped?: boolean; reason?: string }> {
  if (opts?.skipIfActive) {
    const { data: product } = await supabaseAdmin
      .from("products")
      .select("hub_status")
      .eq("id", productId)
      .eq("store_id", storeId)
      .maybeSingle();

    const status = product?.hub_status as HubStatus | undefined;
    // Anything at or past review already represents real, paid-for output.
    if (status && ["generating", "image_review", "approved", "completed"].includes(status)) {
      return { queued: 0, skipped: true, reason: `product is ${status}` };
    }

    const { count } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("id", { count: "exact", head: true })
      .eq("store_id", storeId)
      .eq("product_id", productId)
      .in("status", ["queued", "generating"]);
    if ((count ?? 0) > 0) {
      return { queued: 0, skipped: true, reason: `${count} job(s) already in flight` };
    }
  }

  let shots = SHOTS;
  if (opts?.groups?.length) shots = shots.filter((s) => opts.groups!.includes(s.group));
  if (opts?.only?.length) shots = shots.filter((s) => opts.only!.includes(s.id));
  // Skip PAUSED shots (currently the UGC video — client asked to leave it for now)
  // so no job is created for them. An explicit only:["video_ugc"] still generates
  // it (manual override); reversible by clearing the shot's `paused` flag.
  const explicit = new Set(opts?.only ?? []);
  shots = shots.filter((s) => !s.paused || explicit.has(s.id));
  if (shots.length === 0) return { queued: 0 };

  // Do not queue work Gemini cannot do: say why now, not as 24 failed shots later.
  const { aiPreflight } = await import("@/lib/hub/ai-preflight");
  const pf = await aiPreflight();
  if (!pf.ok) throw new Error(pf.reason);

  // Video-only params — the script (talking points) and an aspect-ratio override
  // apply to the UGC video shot; both are read downstream (queue → engine).
  const script = opts?.script?.trim() || null;
  const aspectOverride = opts?.aspectRatio || null;

  const moduleIds = shots.map((s) => s.id);

  // Read the CURRENT rows before touching anything. Prior jobs for these shots
  // are superseded by the fresh set, but they are deleted AFTER the new rows
  // land — never before.
  //
  // This used to delete first. Anything failing between the delete and the
  // insert (a dropped connection, a timeout, a thrown error in between) left the
  // product with ZERO jobs while its status still said "generating" — an
  // unrecoverable state, because the only thing that advances the queue is a job
  // that no longer exists. That is exactly how a run died mid-way with every
  // remaining shot showing "queued" forever. Insert-first means the worst case
  // is a duplicate set, which supersedes cleanly, instead of an empty one.
  const { data: existing } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, version, pushed_at")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .in("module", moduleIds);

  // Only jobs already pushed to Shopify are real published history worth keeping;
  // the rest are replaced. Other shots are untouched either way.
  const supersededIds = (existing ?? [])
    .filter((r) => r.pushed_at == null)
    .map((r) => r.id as string);

  // The fresh jobs must outrank whatever is there so the preview's
  // latest-version-per-shot picks the new set — same convention as single-shot
  // regenerate (version = parent + 1).
  const survivors = existing;
  const nextVersion = new Map<string, number>();
  for (const s of survivors ?? []) {
    const v = ((s.version as number | null) ?? 1) + 1;
    nextVersion.set(s.module as string, Math.max(nextVersion.get(s.module as string) ?? 1, v));
  }

  // A shot that fills several slots is enqueued once PER SLOT. human_hands is
  // one recipe and three slots (hands-pink / hands-blue / hands-lilac), so
  // enqueueing it once would leave two of the 24 positions with no image of
  // their own. Every other shot yields a single [null] variant.
  const rows = shots.flatMap((s) =>
    variantsForShot(s.id).map((variant) => {
      const isVideo = s.kind === "video";
      return {
        store_id: storeId,
        product_id: productId,
        module: s.id, // shot id — resolved back to the catalog at generate time
        engine: s.engine,
        colour_variant: variant,
        // Video shot honours a per-generate aspect override; others keep the spec's.
        aspect_ratio: (isVideo && aspectOverride) || s.aspectRatio || null,
        // Script (talking points) only meaningful for the video shot.
        script: isVideo ? script : null,
        version: nextVersion.get(s.id) ?? 1,
        status: "queued",
      };
    }),
  );

  const { error } = await supabaseAdmin.from("hub_generation_jobs").insert(rows);
  if (error) throw new Error(`enqueue standard set: ${error.message}`);

  // New set is safely in place — now retire the superseded rows.
  if (supersededIds.length) {
    const { error: delError } = await supabaseAdmin
      .from("hub_generation_jobs")
      .delete()
      .in("id", supersededIds);
    if (delError) {
      // Non-fatal: the new set is live and outranks these. Duplicates are
      // cosmetic; losing the set is not.
      console.error(`[hub] could not retire superseded jobs: ${delError.message}`);
    }
  }

  await supabaseAdmin
    .from("products")
    .update({
      hub_status: "generating" as HubStatus,
      hub_generation_status: "running",
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId);

  // Scheduled via after(), NOT awaited: the runner call stays open for the whole
  // multi-minute run, and awaiting it here held the "Generate all" request open.
  scheduleHubRunnerKick(getAppOrigin(), storeId);

  return { queued: rows.length };
}

/**
 * Automatic triggers (Airtable record, CSV row): queue the product ANGLES only,
 * and leave the rest for the person's "approve" click on the product page.
 *
 * These paths used to queue the whole set with no checkpoint, so a bulk import
 * skipped the one step that keeps a supplier photo's person or bed out of the
 * set: every later shot is built from the APPROVED angles (see queue.ts), and
 * here there were none. Same stages as the Setup screen, minus the form: the
 * angles generate unattended, a person approves them, then the rest follows.
 */
export async function enqueueAnglesForReview(
  storeId: string,
  productId: string,
): Promise<Awaited<ReturnType<typeof enqueueStandardSet>>> {
  const { updateAttrs } = await import("@/lib/hub/product-attrs");
  const { readIntake, ANGLE_SHOT_IDS } = await import("@/lib/hub/intake");
  const angles = [...ANGLE_SHOT_IDS].slice(0, 3);
  let stage: string | undefined;
  await updateAttrs(
    productId,
    (attrs) => {
      const cur = readIntake(attrs);
      stage = cur?.stage;
      if (cur) return null; // a person already started Setup on this product: leave their choices alone
      return { ...attrs, intake: { stage: "angles", angles } };
    },
    { storeId },
  );
  // Already approved (a re-import of a finished product): the normal skip rules apply to the full set.
  if (stage === "ready") return enqueueStandardSet(storeId, productId, { skipIfActive: true });
  return enqueueStandardSet(storeId, productId, { only: angles, skipIfActive: true });
}
