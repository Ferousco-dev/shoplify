import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  assembleHubPrompt,
  buildProductBlock,
  DEFAULT_BRAND_BLOCK,
  type ProductForBlock,
} from "@/lib/hub/blocks";
import { getShot, TEXT_COMPOSITED_SHOTS } from "@/lib/hub/shots";
import { removeStrayElements, shouldCleanStray } from "@/lib/hub/stray";
import { MARKETING_TEXT_DIRECTIVE } from "@/lib/hub/brand";
import {
  assembleShotPrompt,
  buildSupplierProductBlock,
  getSupplierData,
  primarySupplierReference,
  type SupplierData,
} from "@/lib/hub/shot-prompt";
import { compositeShot, isComposited } from "@/lib/hub/composite";
import { shouldNormalize, normalizeProductShot } from "@/lib/hub/normalize";
import { compareTexture, reconcileTexture, textureCheckApplies } from "@/lib/hub/texture";
import { getStoreKeys, runWithStoreKeys } from "@/lib/hub/key-context";
import { getFounderReferenceUrl } from "@/lib/hub/founder";
import { autoPublish } from "@/lib/hub/push";
import { pickCleanReference } from "@/lib/hub/pick-reference";
import { buyerPrompt } from "@/lib/hub/buyer-prompts";
import { brandCopy, type AlivioCopy } from "@/lib/hub/brand-copy";
import {
  generateBuyerCopy,
  fillBuyerTemplate,
  sizeScaleContext, scaleHintText, trueSizeLine,
  COMPACT_KIT_MAX, compactInclusionsFill, groundedKit,
  detailFocusContext,
} from "@/lib/hub/buyer-copy";
import {
  needsUsageContext,
  productUsageContext,
  productUsageLine,
  brandRenderContext,
  productBrief,
  brandStyleContext,
} from "@/lib/hub/product-usage";
import { generateHubImage, generateHubVideo, gradeHubImage, resolveEngine } from "@/lib/hub/engines";
import { measureScale, scaleFixLine } from "@/lib/hub/scale-check";
import { aiPreflight } from "@/lib/hub/ai-preflight";
import { getHubStorage } from "@/lib/hub/storage";
import { toJpeg } from "@/lib/hub/renditions";
import { slotFilename } from "@/lib/hub/slots";
import { notifyHub } from "@/lib/hub/notify";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import { COLOUR_VARIANTS, type HubStatus } from "@/lib/hub/constants";
import { classifyReferences, referencesForShot } from "@/lib/hub/reference-roles";
import { guessProductName, productNameSources, ANGLE_SHOT_IDS, readIntake } from "@/lib/hub/intake";
import { fastPath } from "@/lib/hub/fast-path";
import { trimUniformBorder } from "@/lib/hub/trim-border";
import { thumbFilename } from "@/lib/hub/thumb";
import { makeThumb } from "@/lib/hub/thumb-server";
import { bestOfNForShot } from "@/lib/hub/best-of";
import { correctionContext } from "@/lib/hub/correction-memory";
import { readManualVars } from "@/lib/hub/manual-vars";

const MAX_ATTEMPTS = 2;
// A rate limit or a provider blip is not the same failure as a missing file, and
// treating them alike is why a single 429 permanently killed the UGC video: it
// burned its one retry instantly and was marked failed forever. Transient
// problems get more attempts (the sweep re-kicks the queue, so later attempts
// land minutes apart — effectively a backoff); permanent ones stop immediately
// so the real cause surfaces instead of being retried into the same wall.
const MAX_TRANSIENT_ATTEMPTS = 6;

/** Provider said "not now" — worth trying again later, unchanged. */
function isTransient(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("429") ||
    m.includes("rate limit") ||
    m.includes("ratelimit") ||
    m.includes("quota") ||
    m.includes("spend-based") ||
    m.includes("overloaded") ||
    m.includes("timeout") ||
    m.includes("timed out") ||
    m.includes("econnreset") ||
    m.includes("etimedout") ||
    m.includes("socket hang up") ||
    m.includes("fetch failed") ||
    m.includes("503") ||
    m.includes("502") ||
    m.includes("504") ||
    m.includes("temporarily")
  );
}

/**
 * Google refusing image generation outright: the key has NO image quota (the
 * free-tier metric), i.e. billing is missing or has lapsed on the Google project behind the
 * key. This is not "try again in a minute": every request will be refused until billing is
 * enabled, so retrying only burns time and the real cause stays buried in JSON.
 * (19 Oct 2026: every job that day failed this way and the client saw only an old image.)
 */
export const IMAGE_QUOTA_MESSAGE =
  "Image generation is blocked: Google Gemini says this API key has no image quota (free tier, limit 0). " +
  "Enable billing on the Google project behind the Gemini key, then press Retry. Nothing is wrong with this product.";
function isImageQuotaBlocked(message: string): boolean {
  const m = message.toLowerCase();
  // The quota metric name carries "free_tier" only when the key is not billed (a paid key never
  // mentions it), which is more reliable than matching "limit: 0": one error family is long
  // enough that the stored text is cut off before that part.
  return m.includes("429") && m.includes("free_tier");
}

/** Retrying cannot help — a required input is absent or rejected. */
function isPermanent(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("reference photo is required") ||
    m.includes("could not be loaded") ||
    m.includes("no reference image") ||
    m.includes("no reference dimensions") ||
    m.includes("invalid api key") ||
    m.includes("unauthorized") ||
    m.includes("401") ||
    m.includes("403")
  );
}

// A job that has been "generating" longer than the function wall (300s) is
// orphaned — the server died mid-flight. The claim below only ever picks up
// "queued" jobs, so without this an interrupted batch freezes the product in
// Generating forever. Give a generous margin over maxDuration.
const STALE_GENERATING_MS = 6 * 60 * 1000;

type JobRow = {
  id: string;
  store_id: string;
  product_id: string;
  module: string;
  colour_variant: string | null;
  engine: string;
  scene_block_id: string | null;
  character_block_id: string | null;
  template_block_id: string | null;
  aspect_ratio: string | null;
  script: string | null;
  extra: string | null;
  prompt: string | null;
  attempt: number;
  version: number;
};

/**
 * Process the next queued Hub generation job for a store.
 *
 * Returns whether a job ran and whether more remain, so the caller can chain
 * (overnight batches complete one image per invocation, like run-next-row).
 */
export async function runNextHubJob(
  storeId: string,
): Promise<{ ran: boolean; jobId?: string; remaining: boolean; error?: string }> {
  // Load the store's OWN provider keys and expose them to the deep generation
  // calls (gemini/claude/higgsfield/veo) via async-context — the runner is
  // kicked server-to-server with no user session, so without this it would only
  // ever use the global env keys, never the store's. Empty → env fallback.
  const storeKeys = await getStoreKeys(storeId);
  return runWithStoreKeys(storeKeys, () => runNextHubJobInner(storeId));
}

/**
 * Refuse to generate a product image without real measurements.
 *
 * Applies to any shot that shows the product, which is every image shot. Text
 * and video shots are exempt: a marketing panel's copy does not depend on
 * knowing the product is 63.5 cm long, and video inherits its start frame's
 * scale from an image that already passed this check.
 *
 * Accepts a measurement from either the scraped supplier record or a manual
 * override typed in the dashboard, so a listing with unparseable specs can be
 * unblocked by a person in a few seconds rather than needing a re-scrape.
 */
async function requireDimensions(j: JobRow): Promise<void> {
  const shot = getShot(j.module);
  if (!shot || shot.kind !== "image" || shot.needsText) return;

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("title, sku, attributes")
    .eq("id", j.product_id)
    .maybeSingle();
  if (!product) return; // a missing product is a different error, raised elsewhere

  const supplier = getSupplierData(product as never);
  const d = supplier?.dimensions;
  const manual = readManualVars(product.attributes as Record<string, unknown> | null) as
    | Record<string, unknown>
    | null;

  const hasScraped =
    !!d && (!!d.summary || !!d.length_cm || !!d.width_cm || !!d.height_cm);
  const hasManual = !!manual && ["length", "width", "height", "size", "dimensions"].some(
    (k) => String(manual[k] ?? "").trim().length > 0,
  );

  if (hasScraped || hasManual) return;

  throw new Error(
    `no reference dimensions: cannot render "${product.title ?? j.product_id}" at a believable size. `
    + `The supplier listing did not yield measurements, and none were entered manually. `
    + `Add the product's real size (length, width, height) on the product page and re-run. `
    + `Generating without it produces a plausible product at the wrong scale, which is worse than no image.`,
  );
}

async function runNextHubJobInner(
  storeId: string,
): Promise<{ ran: boolean; jobId?: string; remaining: boolean; error?: string }> {
  // Self-heal interrupted batches first: requeue (or fail) any job left stuck
  // in "generating" by a crashed/killed run, so it isn't stranded forever.
  await reclaimStaleJobs(storeId);

  const JOB_COLS =
    "id, store_id, product_id, module, colour_variant, engine, scene_block_id, character_block_id, template_block_id, aspect_ratio, script, extra, prompt, attempt, version";

  // Claim order enforces the hero anchor. Every non-hero shot is generated with
  // the hero's output ALONGSIDE the supplier photograph, so the set shares one
  // lighting and colour treatment; that only holds if the hero finishes first.
  // (The photograph, not the hero, is the source of truth for what the product
  // IS — see the reference ordering in buildJobPrompt. The hero used to be the
  // only reference, which is how one lost texture became twenty.)
  // Oldest-first alone does NOT guarantee hero-first:
  // when the stall sweep kicks a SECOND runner while the hero is still
  // "generating" (a best-of-N hero can run minutes), that runner would otherwise
  // claim the next queued non-hero and anchor it to the raw supplier photos —
  // silently producing a different-looking product per shot (the exact bug).
  //
  // So: prefer any queued HERO shot in the store; only take a non-hero when its
  // product's hero is already settled (done/failed). If the hero is still
  // queued/generating elsewhere, back off and let it finish.
  const { data: heroJob } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select(JOB_COLS)
    .eq("store_id", storeId)
    .eq("status", "queued")
    .eq("module", HERO_SHOT)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let job = heroJob;
  if (!job) {
    const { data: next } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select(JOB_COLS)
      .eq("store_id", storeId)
      .eq("status", "queued")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!next) return { ran: false, remaining: false };
    // Fast path: shots do not copy the hero (one reference each), so nothing needs to wait for it.
    // Fast path: only the OTHER angles wait for the front angle, because they are generated from it (a clean,
    // product-only master). Generating them all from the supplier photo let a lifestyle photo's person and bed leak
    // into right/left (measured on a pregnancy pillow); from the clean front all four came out clean. Everything
    // else still runs at once.
    if ((next as JobRow).module !== HERO_SHOT && (!fastPath() || String((next as JobRow).module).startsWith("angle_"))) {
      // Back off ONLY while a hero is actively going to produce an anchor, i.e.
      // still queued or generating. A hero that is done/failed/rejected/absent
      // will never (re)produce an anchor, so the shot must proceed and fall back
      // to the supplier photo — otherwise a rejected or failed hero would strand
      // every other shot on "queued" forever. `.in(...).limit(1)` also tolerates
      // multiple hero rows (a regenerated hero) that `.maybeSingle()` would reject.
      const { data: activeHero } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("id")
        .eq("product_id", (next as JobRow).product_id)
        .eq("module", HERO_SHOT)
        .in("status", ["queued", "generating"])
        .limit(1)
        .maybeSingle();
      if (activeHero) {
        return { ran: false, remaining: true };
      }
    }
    job = next;
  }

  if (!job) return { ran: false, remaining: false };
  const j = job as JobRow;

  // Atomic compare-and-swap claim: only transition THIS row if it's still
  // queued. If two runners race (e.g. the sweep kicked a second chain while a
  // slow job was in flight), only one wins the claim; the loser skips and lets
  // the chain pick up the next queued job — preventing double-processing (double
  // paid-engine cost, orphaned images, attempt double-increment).
  const { data: claimed } = await supabaseAdmin
    .from("hub_generation_jobs")
    .update({ status: "generating", attempt: j.attempt + 1, updated_at: new Date().toISOString() })
    .eq("id", j.id)
    .eq("status", "queued")
    .select("id")
    .maybeSingle();
  if (!claimed) {
    return { ran: false, remaining: await hasQueued(storeId) };
  }

  try {
    // GEMINI MUST BE USABLE. It draws the image and runs every check that keeps a bad one
    // out (face match, leftover-person, size). Those fail open one at a time by design;
    // with Gemini itself down they all failed open together, in silence. Stop with the
    // real reason instead (a 403 is permanent, so the job fails visibly, not in a retry loop).
    const pf = await aiPreflight();
    if (!pf.ok) throw new Error(`Not generated: ${pf.reason}`);

    // DIMENSIONS ARE A PRECONDITION, NOT A NICE-TO-HAVE.
    //
    // Without them the model has no idea how big the thing is, and it does not
    // fail loudly — it renders something plausible at the wrong size. The
    // client caught exactly this: "the body mat is the size of a small bath
    // towel and correct in some images, but in others it's the size of a small
    // hand towel." A wrong-sized product looks fine on its own and misleads a
    // buyer about what arrives, so refusing to draw it is the safer failure.
    //
    // Permanent, not transient: retrying cannot invent a measurement. The job
    // stops and says what is missing, so someone adds the dimension instead of
    // watching it silently produce hand towels.
    await requireDimensions(j);

    const tBuild = Date.now();
    const { prompt: assembledPrompt, referenceImageUrls, referenceRoles, sku, soulId, composite, gradeReferenceUrls, scaleHint } = await buildJobPrompt(j);
    console.log(`[hub-time] ${j.module} prompt built in ${Math.round((Date.now() - tBuild) / 1000)}s`);

    // DES-108 / REQ-110: the client's remembered corrections ride on EVERY
    // image prompt for their scope - fresh assemblies, regenerations reusing a
    // stored prompt, all of them. One injection point here, prepended after
    // assembly like the other locks, so the paraphrase layer never sees it.
    let prompt = assembledPrompt;
    try {
      const corrections = await correctionContext({
        storeId: j.store_id,
        productId: j.product_id,
        shotId: j.module,
      });
      if (corrections) prompt = corrections + prompt;
    } catch {
      /* memory is an improvement, not a dependency */
    }

    const shot = getShot(j.module);

    // REFERENCES ARE A PRECONDITION TOO, the sibling of requireDimensions. A
    // product with a title but no supplier photographs passed ingest and then
    // generated its entire set from imagination: no identity anchor, nothing
    // for the grader to compare against, every shot a fabrication that LOOKS
    // like a product photo. engines.ts only guards the case where references
    // were requested and all failed to fetch - not the case where none exist.
    if (shot?.kind === "image" && referenceImageUrls.length === 0) {
      throw new Error(
        "no reference image: this product has no supplier photograph to anchor the render. "
        + "Re-scrape the listing or upload a product photo, then re-run. "
        + "Generating without one invents a product that does not exist.",
      );
    }
    const isVideo = shot ? shot.kind === "video" : j.module === "video";
    const engine = shot
      ? resolveEngine(shot.engine)
      : j.module === "ugc_images"
        ? resolveEngine("higgsfield")
        : resolveEngine(j.engine);
    // Stable per-product seed → the same cream background, lighting and product
    // treatment reproduce across every shot instead of rolling fresh each time.
    // Version-offset so Regenerate (version + 1) is a deliberately different
    // render, while a re-run of the SAME version reproduces. Without the offset a
    // fixed seed made Regenerate return the identical image ("nothing happens").
    const seed = (stableSeed(sku ?? j.product_id) + Math.max(0, (j.version ?? 1) - 1) * 7919) % 1_000_001;
    // The hero (front angle) is the one shot the ENTIRE set copies, so it alone
    // earns best-of-N (several candidates, pick the cleanest) — that cost lands on
    // exactly one shot. Every shot, hero or not, runs the inline grade-and-correct
    // loop by default (see inlineScreenEnabled): a bad shot is caught and fixed
    // before it ships, which is the quality safeguard the set relied on.
    const isHero = shot?.id === HERO_SHOT;
    // Group 4/5 template graphics: their flat brand-colour panel background is
    // intentional, so the grader must not fail them for "background differs from
    // the reference" or count the panel as an invented element.
    const isTemplateShot = shot ? TEXT_COMPOSITED_SHOTS.has(shot.id) : false;
    // Person shots are graded for IDENTITY as well as product fidelity: the grader
    // gets the founder photo and fails any other person (the grader used to check
    // only the product, so a stranger holding the right pillow scored 10/10).
    const founderGradeUrl = shot?.needsCharacter && !isVideo ? await getFounderReferenceUrl() : null;
    const tGen = Date.now();
    const img = isVideo
      ? await generateHubVideo({
          prompt,
          referenceImageUrls,
          soulId,
          aspectRatio: j.aspect_ratio ?? "9:16",
          seed,
        })
      : await generateHubImage({
          engine,
          prompt,
          referenceImageUrls,
          soulId,
          aspectRatio: shot?.aspectRatio ?? j.aspect_ratio ?? "1:1",
          seed,
          // The hero keeps its own budget. Every other shot gets a count
          // chosen for how much that shot actually varies: three candidates for
          // the ones measured swinging between 2 and 10 on identical inputs,
          // one for the ones that come out right first time.
          n: fastPath() ? 1 : isHero ? heroBestOfN() : bestOfNForShot(j.module),
          bare: fastPath(),
          shotId: shot?.id,
          referenceRoles,
          // Auto-correct EVERY shot inline (grade → fix a low-scoring shot → regrade),
          // not just the hero. This is the quality safeguard the set relied on before
          // it was traded for speed; a good shot passes the first grade and is saved
          // straight away, so only genuinely bad shots pay the correction cost. Judge
          // against the real product (gradeReferenceUrls), regenerate from the anchor.
          // Env-tunable without a deploy: HUB_INLINE_SCREEN=hero limits it back to the
          // hero, =off disables it entirely.
          inlineScreen: fastPath() ? false : inlineScreenEnabled(isHero),
          gradeReferenceImageUrls: gradeReferenceUrls,
          graphicTemplate: isTemplateShot,
          founderReferenceUrl: founderGradeUrl,
          scaleHint,
        });

    console.log(`[hub-time] ${j.module} generated in ${Math.round((Date.now() - tGen) / 1000)}s`);
    // SIZE CHECK on the fast path. The grade-and-correct loop (which carried the
    // scale check) is off here, so a person shot with the product drawn at half
    // its size used to ship unchecked. Measure it against the person; outside
    // 0.6-1.6x the real size, try once more with the measured error spelled out,
    // and keep whichever attempt is closer to the real size.
    if (fastPath() && !isVideo && shot && SCALE_CHECKED_SHOTS.has(shot.id) && scaleHint) {
      const first = await measureScale(img, scaleHint);
      if (!first) console.warn(`[hub-scale] ${j.module}: size not measurable (no person found, or the vision call failed); not checked`);
      if (first && !first.ok) {
        console.log(`[hub-scale] ${j.module}: drawn ${first.estCm.toFixed(0)} cm vs real ${first.realCm.toFixed(0)} cm, retrying once`);
        try {
          const retry = await generateHubImage({
            engine, prompt: scaleFixLine(first) + prompt, referenceImageUrls, soulId,
            aspectRatio: shot.aspectRatio ?? j.aspect_ratio ?? "1:1", seed: seed + 104729,
            n: 1, bare: true, shotId: shot.id, referenceRoles, inlineScreen: false,
            // Keep the "is this her?" re-render on the retry: a right-sized stranger is worse than a small founder.
            founderReferenceUrl: founderGradeUrl,
          });
          const second = await measureScale(retry, scaleHint);
          const err = (r: { ratio: number }) => Math.abs(Math.log(r.ratio));
          if (!second || second.ok || err(second) < err(first)) {
            img.bytes = retry.bytes;
            img.mimeType = retry.mimeType;
          }
          console.log(`[hub-scale] ${j.module}: retry ${second ? `${second.estCm.toFixed(0)} cm (${second.ok ? "ok" : "still off"})` : "not measurable"}`);
        } catch (e) {
          // The first image stands; a failed retry must not lose a finished shot.
          console.warn(`[hub-scale] ${j.module}: size retry failed: ${(e as Error).message.slice(0, 120)}`);
        }
      }
    }
    // Ecommerce angle shots: normalise framing in code so the product is
    // dead-center at a uniform size with equal margins across all four rotations
    // (the model won't hit exact placement, and each angle is generated apart).
    // Floating elements: a faint ghost smear of label text left in the empty background
    // (see stray.ts). Removed BEFORE framing, because a stray mark would otherwise skew the
    // product's bounding box and its centring.
    if (!isVideo && shot && shouldCleanStray(shot.id)) {
      const cleaned = await removeStrayElements(img.bytes, img.mimeType);
      if (cleaned.removed.length) {
        console.log(`[hub] ${shot.id}: removed ${cleaned.removed.length} floating element(s) ${JSON.stringify(cleaned.removed)}`);
        img.bytes = cleaned.bytes;
        img.mimeType = cleaned.mimeType;
      }
    }
    // Macro details are full-bleed photographs. A pale frame on the bottom/right edge was reported by the client
    // ("it should be stretched to the edge"), so trim any plain border and stretch the photo back out.
    if (!isVideo && shot && ["detail_1", "detail_2", "detail_3"].includes(shot.id)) {
      const t = await trimUniformBorder(img.bytes, img.mimeType);
      if (t.trimmed) {
        console.log(`[hub] ${shot.id}: trimmed a plain border and stretched to the edge`);
        img.bytes = t.bytes;
        img.mimeType = t.mimeType;
      }
    }
    if (!isVideo && shot && shouldNormalize(shot.id)) {
      const norm = await normalizeProductShot(img.bytes, img.mimeType);
      img.bytes = norm.bytes;
      img.mimeType = norm.mimeType;
    }

    // Group-4 graphics: overlay the real copy in code (no AI-rendered text —
    // guarantees correct spelling + zero fabricated medical claims).
    if (composite && shot && !isVideo) {
      const composited = await compositeShot(img.bytes, shot, composite.supplier, composite.brand, composite.buyer);
      img.bytes = composited.bytes;
      img.mimeType = composited.mimeType;
    }

    // Store photographs as JPEG. The normalise and composite steps emit PNG, so
    // without this the four angle shots land as PNG while every other slot is
    // JPEG: inconsistent, and several times the file size for no visible gain.
    if (!isVideo) {
      const enc = await toJpeg(img.bytes, img.mimeType);
      img.bytes = enc.bytes;
      img.mimeType = enc.mimeType;
    }

    const storage = await getHubStorage(storeId);
    const ext = isVideo ? "mp4" : extFor(img.mimeType);
    // {sku}_{NN}_{slot}.{ext} per the spec. NN is the gallery position, taken
    // from the slot map rather than from upload order, so a re-run cannot
    // scramble the gallery. See hub/slots.ts.
    const filename = slotFilename({
      sku,
      productId: j.product_id,
      shotId: j.module,
      colourVariant: j.colour_variant,
      ext,
      version: j.version,
      jobId: j.id,
    });
    const saved = await storage.save({
      sku: sku ?? j.product_id,
      folder: "Generated",
      filename,
      bytes: img.bytes,
      mimeType: img.mimeType,
    });

    // Small copy for the grid (R2 / Supabase). Best effort: a missing thumbnail just means the grid
    // falls back to the full image for this one.
    if (!isVideo && (storage.kind === "r2" || storage.kind === "supabase")) {
      const tb = await makeThumb(img.bytes);
      if (tb) {
        try {
          await storage.save({ sku: sku ?? j.product_id, folder: "Generated", filename: thumbFilename(filename), bytes: tb, mimeType: "image/webp" });
        } catch (e) {
          console.warn(`[hub] ${j.module}: thumbnail not saved: ${(e as Error).message?.slice(0, 100)}`);
        }
      }
    }

    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({
        status: "done",
        prompt,
        image_url: saved.url,
        image_path: saved.path,
        error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", j.id);

    // Per-image device push (client asked to be notified as soon as each image
    // is generated, even off the website). Best-effort — never blocks the job.
    try {
      const { count: doneCount } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("id", { count: "exact", head: true })
        .eq("product_id", j.product_id)
        .eq("status", "done");
      const { data: prodRow } = await supabaseAdmin
        .from("products")
        .select("title")
        .eq("id", j.product_id)
        .maybeSingle();
      await notifyHub("image_generated", {
        productTitle: (prodRow?.title as string) || "Your product",
        count: doneCount ?? undefined,
        detail: getShot(j.module)?.label ?? j.module,
        storeId,
      });
    } catch {
      /* notification is never load-bearing */
    }

    // Persist the QA grader's verdict (score + problems) so the dashboard can
    // show which shots the screen keeps rejecting. Best-effort and isolated:
    // if the `qa` column isn't present yet (migration not applied), the job
    // still completes normally.
    // Grade the SAVED image now — AFTER it is already visible (row is done +
    // image_url is set above), so the verdict never delays the image appearing.
    // The client sees each shot land immediately; its score fills in a beat
    // later. Fail-open: a broken grader never blocks the shot.
    if (!isVideo) {
      // The image is already saved and the row already says done. From here on
      // a failure is a lost VERDICT, not a lost image — so it must never fall
      // through to the catch below, which re-queues the job and regenerates a
      // perfectly good image at real quota cost. Observed shape: a vision-model
      // 500 during grading.
      try {
      // Fast path: no background grading. Its scores were unreliable (a good hero scored 6, wrong shapes scored 10)
      // and the "Needs a look, 4/10" notes it attached confused the client. People approve instead.
      const grade =
        img.grade ??
        (fastPath() ? undefined : await gradeHubImage({
          bytes: img.bytes,
          mimeType: img.mimeType,
          // Grade against the real product photo (+ what it was generated from),
          // not the hero alone — so hero drift is caught rather than self-approved.
          referenceImageUrls: gradeReferenceUrls ?? referenceImageUrls,
          judgeHint: getShot(j.module)?.label,
          graphicTemplate: isTemplateShot,
          founderReferenceUrl: founderGradeUrl,
          scaleHint,
        }));
      // Deterministic second opinion, for the one defect vision models are
      // measurably bad at: a texture that is ABSENT rather than present.
      // Signal processing, no model, so it cannot be argued out of a verdict.
      // Only runs on shots framed like the reference (see textureCheckApplies).
      if (grade && textureCheckApplies(j.module as string)) {
        try {
          const refUrl = (gradeReferenceUrls ?? referenceImageUrls ?? [])[0];
          if (refUrl) {
            const refBytes = new Uint8Array(await (await fetch(refUrl)).arrayBuffer());
            const t = await compareTexture({ generated: img.bytes, reference: refBytes });
            if (t) reconcileTexture(grade, t);
          }
        } catch {
          // A second opinion that cannot be obtained changes nothing; the
          // vision grader's verdict stands.
        }
      }

      if (grade) {
        // Persist the verdict AND whether it is deliverable. `qa_pass` is the
        // column approve-all and the push path filter on: writing the verdict
        // into a JSON blob nothing queried is exactly why a 0/10 image sat under
        // a green "Approved" badge and shipped to the store.
        const { error: qaErr } = await supabaseAdmin
          .from("hub_generation_jobs")
          .update({ qa: grade, qa_pass: grade.pass, qa_score: grade.score })
          .eq("id", j.id);
        if (qaErr) {
          // Older databases may not have the new columns yet. Fall back to the
          // verdict alone rather than losing it, and say so loudly: until the
          // migration is applied, nothing is gating on the score.
          const { error: legacyErr } = await supabaseAdmin
            .from("hub_generation_jobs")
            .update({ qa: grade })
            .eq("id", j.id);
          console.warn(
            `[hub] qa_pass/qa_score not saved (apply the qa migration): ${qaErr.message}`
            + (legacyErr ? ` — and the qa blob failed too: ${legacyErr.message}` : ""),
          );
        }
      }
      } catch (e) {
        // Verdict lost, image kept. qa_pass stays NULL, and everything that
        // gates on it (approve-all, push) treats NULL as not-passed, so the
        // shot waits for a regrade or a human instead of shipping unchecked.
        console.error(`[hub] grading failed after save for ${j.module}: ${(e as Error).message.slice(0, 200)}`);
      }
    }
  } catch (e) {
    const rawMsg = (e as Error).message;
    const quotaBlocked = isImageQuotaBlocked(rawMsg);
    // Show a plain instruction, not 500 characters of Google JSON.
    const msg = quotaBlocked ? IMAGE_QUOTA_MESSAGE : rawMsg.slice(0, 500);
    const attempts = j.attempt + 1;
    const limit = isTransient(msg) ? MAX_TRANSIENT_ATTEMPTS : MAX_ATTEMPTS;
    // A permanent fault never improves on retry — stop now so it is visible.
    const failed = quotaBlocked || isPermanent(msg) || attempts >= limit;
    if (!failed && isTransient(msg)) {
      console.warn(
        `[hub] ${j.module}: transient failure, attempt ${attempts}/${limit} — will retry: ${msg.slice(0, 140)}`,
      );
    }
    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({
        status: failed ? "failed" : "queued", // re-queue for one retry
        error: msg,
        updated_at: new Date().toISOString(),
      })
      .eq("id", j.id);
    await rollUpProduct(storeId, j.product_id);
    return { ran: true, jobId: j.id, remaining: await hasQueued(storeId), error: msg };
  }

  await rollUpProduct(storeId, j.product_id);
  return { ran: true, jobId: j.id, remaining: await hasQueued(storeId) };
}

/**
 * Requeue jobs orphaned in "generating" by an interrupted run. A job past the
 * function wall with no result is dead; give it another attempt, or mark it
 * failed if it has exhausted MAX_ATTEMPTS (its attempt was already incremented
 * when it was first claimed). Idempotent — fresh in-flight jobs are untouched.
 */
async function reclaimStaleJobs(storeId: string): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_GENERATING_MS).toISOString();
  const { data: stale } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, attempt, error")
    .eq("store_id", storeId)
    .eq("status", "generating")
    .lt("updated_at", cutoff);

  for (const s of stale ?? []) {
    const prevError = (s.error as string | null) ?? "";
    const reclaimLimit = isTransient(prevError) ? MAX_TRANSIENT_ATTEMPTS : MAX_ATTEMPTS;
    const outOfAttempts = ((s.attempt as number) ?? 0) >= reclaimLimit;
    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({
        status: outOfAttempts ? "failed" : "queued",
        error: outOfAttempts ? "generation interrupted (out of attempts)" : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", s.id as string)
      // Still-generating guard: if another runner already reclaimed/completed
      // this row, don't stomp it back to queued.
      .eq("status", "generating");
  }
}

async function hasQueued(storeId: string): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("store_id", storeId)
    .eq("status", "queued");
  return (count ?? 0) > 0;
}

/**
 * Roll a product's Hub Status forward once its jobs settle. When no jobs are
 * still queued/generating, move Generating → Image Review (any images done),
 * and record the generation outcome.
 */
async function rollUpProduct(storeId: string, productId: string): Promise<void> {
  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("status")
    .eq("store_id", storeId)
    .eq("product_id", productId);

  const rows = jobs ?? [];
  const active = rows.filter((r) => r.status === "queued" || r.status === "generating").length;
  const done = rows.filter((r) => r.status === "done").length;
  const failed = rows.filter((r) => r.status === "failed").length;

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (active > 0) {
    update.hub_generation_status = "running";
    update.hub_status = "generating" as HubStatus;
  } else {
    update.hub_generation_status = failed > 0 ? "failed" : "complete";
    // Any successful image opens the review. If everything failed, keep the
    // product Live so the operator can retry.
    update.hub_status = (done > 0 ? "image_review" : "live") as HubStatus;
  }

  const { data: prev } = await supabaseAdmin
    .from("products")
    .select("hub_status, title")
    .eq("id", productId)
    .maybeSingle();

  await supabaseAdmin.from("products").update(update).eq("id", productId).eq("store_id", storeId);

  // Notify once, on the transition into Image Review.
  if (update.hub_status === "image_review" && prev?.hub_status !== "image_review") {
    await notifyHub("images_ready", { productTitle: (prev?.title as string) || "Your product", storeId });

    // If this product came from a CSV import, release the queue so the next
    // row starts now. Review/approval happens whenever she gets to it and must
    // never hold up an overnight batch.
    try {
      const { onProductGenerated } = await import("@/lib/hub/csv-import");
      await onProductGenerated(storeId, productId);
    } catch (e) {
      console.error("[hub-import] advance after generate failed:", (e as Error).message);
    }
    // "When images are ready" store setting: auto-push to Shopify (draft or live)
    // so paste-link → Start → live listing is fully hands-off. Default: review first.
    const { data: hs } = await supabaseAdmin
      .from("hub_settings")
      .select("config")
      .eq("store_id", storeId)
      .maybeSingle();
    const autoPub = (hs?.config as { auto_publish?: string } | null)?.auto_publish;
    if (autoPub === "draft" || autoPub === "live") {
      await autoPublish(storeId, productId, autoPub);
    }
  }

  // Generation settled with nothing usable. The product stays Live for a retry,
  // but a CSV import must not stall on it — mark the row failed and move on.
  if (active === 0 && done === 0 && failed > 0) {
    try {
      const { onProductFailed } = await import("@/lib/hub/csv-import");
      await onProductFailed(storeId, productId, `${failed} shot(s) failed to generate`);
    } catch (e) {
      console.error("[hub-import] advance after failure failed:", (e as Error).message);
    }
  }

  // Mirror to Airtable once the batch settles (avoids a write per job).
  if (active === 0) await syncProductToAirtable(storeId, productId);
}

type JobPrompt = {
  prompt: string;
  referenceImageUrls: string[];
  /** Parallel to referenceImageUrls: what each reference is FOR. */
  referenceRoles?: string[];
  sku: string | null;
  soulId: string | null;
  composite?: { shotId: string; supplier: SupplierData; brand?: AlivioCopy; buyer?: Record<string, string> };
  // What the QA grader compares the output against. Non-hero shots GENERATE from
  // the hero output, so referenceImageUrls holds the hero — but grading fidelity
  // against the hero alone can't catch the hero itself drifting from the true
  // product (or being at the wrong scale). This always includes the real supplier
  // photo so the grader measures fidelity to the actual product. Falls back to
  // referenceImageUrls when unset.
  gradeReferenceUrls?: string[];
  /** Real product size, for the grader's SCALE check. Empty when unknown. */
  scaleHint?: string;
};

// The canonical product shot every other shot anchors to. It is SHOTS[0], so it
// is created first and generated first; its output becomes the reference for the
// rest of the set.
const HERO_SHOT = "angle_front";

// How many candidates to generate for the hero. It is worth spending here — the
// whole set copies this one image — even while every other shot runs at N=1.
function heroBestOfN(): number {
  const n = Number(process.env.HUB_HERO_BEST_OF_N);
  return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.floor(n)) : 4;
}

// Which shots run the inline grade-and-correct loop. Default "all": every shot
// self-corrects (the pre-speed-trade quality behaviour). "hero": only the hero,
// the fast/quota-light mode. "off": no inline correction (grade in background
// only). Tunable from Vercel env without a code change.
function inlineScreenEnabled(isHero: boolean): boolean {
  const mode = (process.env.HUB_INLINE_SCREEN || "all").toLowerCase();
  if (mode === "off") return false;
  if (mode === "hero") return isHero;
  return true; // "all" (default)
}

/**
 * Short, product-agnostic guards for the fast path. The bare sheet prompt drops the long locks, so the few
 * failures those locks used to catch are covered by one line each: no Chinese text copied from the supplier
 * photos, and exactly ONE copy of the product (a smaller ghost copy appeared behind the real one on the
 * statement card, and the headline ran into it).
 */
const PRODUCT_LOCK =
  "[PRODUCT LOCK: reproduce the product EXACTLY as in the reference image: same shape, same openings and finger or cut-out design, same colour and markings. Add no stripes, rings, straps, logos or parts that the reference does not show, and do not change how many fingers, holes or sections it has.]\n\n";
/** Shots with a body in frame to measure the product against (the grids are panels, so excluded). */
const SCALE_CHECKED_SHOTS = new Set(["human_hands", "human_founder", "human_founder_blue", "life_ugc1", "life_ugc2", "life_ugc3"]);
const PERSON_SHOTS_FAST = new Set(["human_founder", "human_founder_blue", "life_ugc1", "life_ugc2", "life_ugc3", "life_4block", "life_3block", "human_hands"]);
const MULTI_ITEM_SHOTS = new Set(["detail_inclusions", "human_flatlay", "life_4block", "life_3block"]);
/**
 * The client's angle prompts talk about the OTHER angle shots ("keep the SAME scale as the other three angle
 * shots", "do NOT reproduce the same view as the other angle shots", "identical to shots 1 and 2"). Each image is
 * generated alone, so the model draws "the other shots" inside this one: a faded second product, or a 2x2 sheet
 * of views. Measured on the same pillow: 1 in 3 came back as a four-view collage with the original wording, 0 in 3
 * once these sentences were removed. Remove the cross-shot wording and say it is one image of one product.
 */
export function soloAngle(text: string): string {
  return text
    .replace(/Keep the SAME flat cream[^.]*\.[^.]*\./i, "Flat cream background and soft even studio lighting.")
    .replace(/This shot is a DISTINCT camera viewpoint[^.]*\./i, "This is ONE single image of ONE product.")
    .replace(/identical to shots? [0-9]+(?: and [0-9]+)?/gi, "soft and even")
    .replace(/keep this exact position and scale identical across all four angle shots[^)]*\)?/i, "")
    .replace(/,? ?so (?:that )?all four read as one cohesive catalogue set\.?/i, ".")
    .replace(/so this shot NEVER duplicates the straight-on front/i, "so it is clearly a different viewpoint")
    .replace(/,? ?product size(?: or position)? inconsistent with (?:the )?other rotation shots/i, "")
    .replace(/Either way it must read as a clearly different view from the other three angles\./i, "Either way it is one image of one product.")
    .replace(/\s{2,}/g, " ");
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

/** What to call the product in the prompt (see guessProductName); "product" when nothing English exists. */
export function productNoun(product: { title?: string | null; attributes?: Record<string, unknown> | null }): string {
  return guessProductName(productNameSources(product)) || "product";
}

/**
 * Tell the model what to TAKE from a supplier photo, before anything else.
 *
 * Gemini treats an attached photo as the picture to edit. When the only photo of a
 * pregnancy pillow had a woman lying in it, every shot built from it kept her
 * legs, arms and the bed (28 Oct test); shots built from a clean render did not.
 * "Do not copy the person" names the thing and does not say what to make instead,
 * so this follows Google's editing guidance: name the object, say the new image is
 * that object alone, describe positively.
 */
export function isolationLine(noun: string, sceneHasPeople = false): string {
  // Hands and person shots have people of their own; "on its own" would fight them.
  const place = sceneHasPeople
    ? `and place it in the scene described below. Any hands or people in the new image are the ones that scene describes, never the person from the attached photo`
    : `and make a brand-new photograph of that object on its own in the scene described below`;
  return (
    `[THE PRODUCT ONLY: the attached photo is a supplier photo. It may show the ${noun} in use, with a person, ` +
    `a bed, furniture, other pillows or cushions, packaging or text around it. Take ONLY the ${noun} itself from it, ` +
    `as one complete object with its exact shape, colour and surface, ${place}. The new image shows the ${noun} and ` +
    `the scene described below, nothing else from the attached photo.]\n\n`
  );
}

/**
 * Usage for the fast path. Person and lifestyle shots get the full usage block (the
 * person's own rule wins, else the brand copy's real how-to steps); every other shot
 * gets the person's own rule only, as before.
 */
async function fastUsage(shotId: string, product: Parameters<typeof productUsageLine>[0]): Promise<string> {
  if (needsUsageContext(shotId)) {
    const activeUse = /^life_/.test(shotId);
    return productUsageLine(product, { activeUse });
  }
  const own = readManualVars(product.attributes ?? null).lifestyle_usage_rules;
  return own ? `[HOW IT IS USED: ${own}]\n\n` : "";
}

export function fastGuards(shotId: string, worn?: boolean): string {
  const parts = [
    "Text in the reference photos belongs to the supplier and is not part of the product: never reproduce Chinese or other non-English characters. Any text you draw must be English and exactly what this prompt supplies.",
  ];
  if (!PERSON_SHOTS_FAST.has(shotId)) parts.push("If a reference photo shows a person, a hand, packaging or a scene, copy ONLY the product itself. Do not copy the person, their limbs or clothing, the background, the scene or any text from it.");
  if (!MULTI_ITEM_SHOTS.has(shotId)) parts.push("Show exactly ONE item as sold: no duplicate, no smaller copy behind it, no ghost or repeated copy. Suppliers often photograph the same item twice (stacked or side by side) for marketing; if the reference does that, draw only ONE. A product sold as a pair stays a pair.");
  if (worn === true && ["human_founder", "human_founder_blue", "life_ugc1", "life_ugc2", "life_ugc3"].includes(shotId)) parts.push("The product is WORN: show it on her body as intended (for example gloves on her hands) and let her show it to the camera by raising or turning that part. She does NOT also hold a second copy of it.");
  if (["human_founder", "human_founder_blue", "life_ugc1", "life_ugc2", "life_ugc3"].includes(shotId)) parts.push("Show the product once only: one unit, or one pair if it is sold as a pair. Do not add a spare extra copy.");
  if (shotId === "human_reviews") parts.push("Place the product in the bottom 40% of the frame. The top 55% stays empty background, because text cards are drawn over it. Background: a soft smooth pastel gradient of cloud blue, blush pink and lavender, nothing else.");
  if (shotId === "human_flatlay") parts.push("Background: a flat, solid lavender (#E5D2EE) surface, no gradient, no texture.");
  if (["detail_1", "detail_2", "detail_3"].includes(shotId)) parts.push("The photograph is FULL-BLEED: it fills the whole canvas edge to edge. No border, frame, margin, vignette, white strip or empty band on any side, including the bottom and right edges.");
  if (shotId.startsWith("angle_") || shotId === "hero_float") parts.push("No arm, hand, wrist, fingers or any body part appears in the frame. The product floats or stands alone.");
  parts.push("Reproduce every opening and cut-out of the product exactly as the reference shows. If the product leaves fingers, toes or any body part bare (for example fingerless gloves), those parts stay bare and uncovered, and nothing is added over them.");
  if (shotId === "life_3block" || shotId === "life_4block") parts.push("In every panel the product is clearly visible and large enough to see its design (about the size of a hand or larger). Never draw it tiny or distant.");
  if (shotId === "feat_statement") parts.push("The product starts below the last line of text and never touches or overlaps it.");
  return `[${parts.join(" ")}]\n\n`;
}

/** The generated hero image (front angle) for a product, or null if not ready. */
async function getHeroImage(productId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("image_url")
    .eq("product_id", productId)
    .eq("module", HERO_SHOT)
    .eq("status", "done")
    .not("image_url", "is", null)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.image_url as string | null) ?? null;
}

/** Assemble the prompt for a job at generate-time (one Claude call). */
export async function buildJobPrompt(j: JobRow): Promise<JobPrompt> {
  // What each reference is FOR, filled in by the reference classifier below.
  // Left empty for legacy Shopify-sourced products, which is the old anonymous
  // behaviour and a fine fallback.
  let resolvedRoles: string[] = [];

  const { data: product, error: prodErr } = await supabaseAdmin
    .from("products")
    .select("id, title, sku, description_raw, category, attributes")
    .eq("id", j.product_id)
    .maybeSingle();
  if (prodErr) {
    console.error(`[hub-queue] product query failed for job ${j.id} (productId ${j.product_id}):`, prodErr.message);
    throw new Error(`product query failed: ${prodErr.message}`);
  }
  if (!product) throw new Error("product not found for job");

  const sku = (product.sku as string | null) ?? null;

  // Standard-set path: the job's `module` is a shot id, and the product carries
  // merged 1688 + Amazon data under attributes.supplier.
  const shot = getShot(j.module);
  const supplier = getSupplierData(product);
  const intake = readIntake(product.attributes as Record<string, unknown> | null);
  if (supplier && intake?.photos?.length) {
    // The person chose which photos define this product (and may have uploaded their own). Only those
    // are used as sources, so a wrong or misleading supplier photo can no longer steer the model.
    const keep = new Set(intake.photos);
    supplier.images = intake.photos;
    if (supplier.imagesAmazon) supplier.imagesAmazon = supplier.imagesAmazon.filter((u) => keep.has(u));
    if (supplier.images1688) supplier.images1688 = supplier.images1688.filter((u) => keep.has(u));
  }
  if (shot && supplier) {
    // HERO-ANCHOR: the front angle is generated FIRST (it is SHOTS[0], so the
    // oldest job), from the supplier photos, and becomes the ONE canonical
    // rendering of the product — the "hero". Every OTHER shot then references the
    // hero itself, not the supplier's messy marketing collages, so all 21 shots
    // copy a single clean product instead of each re-imagining it from photos
    // that show the item in different states. The recipe's own wording ("rotate
    // to the side", "on a person") supplies the viewpoint/scene; the hero
    // supplies the identity. Falls back to the clean supplier reference when the
    // hero is not available yet (e.g. the hero itself, or if it failed).
    const heroUrl = shot.id !== HERO_SHOT ? await getHeroImage(j.product_id) : null;
async function saveIntakePrimary(productId: string, url: string): Promise<void> {
  try {
    const { updateAttrs } = await import("@/lib/hub/product-attrs");
    await updateAttrs(productId, (attrs) => {
      const cur = readIntake(attrs);
      if (!cur || cur.primary === url) return null;
      return { ...attrs, intake: { ...cur, primary: url } };
    });
  } catch {
    /* best effort */
  }
}

    // The real product photo — the fidelity source of truth. Used as the GENERATE
    // anchor when there is no hero yet, and always as (part of) the GRADE anchor.
    const savedPrimary = intake?.primary && (supplier.images ?? []).includes(intake.primary) ? intake.primary : null;
    const supplierAnchor =
      savedPrimary ??
      (await pickCleanReference(sku ?? j.product_id, supplier.images ?? [])) ??
      primarySupplierReference(product);
    if (!savedPrimary && intake && supplierAnchor && (supplier.images ?? []).includes(supplierAnchor)) {
      void saveIntakePrimary(j.product_id, supplierAnchor);
    }
    // IDENTITY FIRST, CONTINUITY SECOND.
    //
    // This used to be `heroUrl ?? supplierAnchor` — for every non-hero shot the
    // hero RENDER was the only reference, and the photograph was not passed at
    // all. So the back view was a model imagining the back of a mat from a
    // model's rendering of the front: invention built on invention. Any texture
    // the hero lost was lost in all twenty shots after it, and the grader could
    // not object because it was comparing against the hero too.
    //
    // The photograph now leads and is never dropped. The hero stays, demoted to
    // what it was actually good for: matching lighting and colour across the
    // set. The prompt says which is which (see assembleShotPrompt).
    const primaryRef = supplierAnchor ?? heroUrl;
    // Pairing the photograph with the hero gave two references competing over
    // the same thing — what the product looks like — and the model resolved the
    // conflict by tiling BOTH into a four-panel collage. Observed on angle_back
    // and angle_left immediately after the pairing was introduced.
    //
    // A plain studio angle gains nothing from the hero anyway: same lighting,
    // same background, same framing, all specified in the recipe. So the angles
    // get the photograph alone, and the hero is kept for the shots where
    // matching an established look actually matters.
    // A PURE PRODUCT SHOT GETS ONE REFERENCE.
    //
    // Not by group name: `hero_float` and `human_flatlay` are filed under
    // "humans" and have no person in them, so a group test missed exactly the
    // two shots the client reported as having a "weird glow" — a blurred second
    // copy of the pillow hanging above the product.
    //
    // These shots have nothing in frame but the product on cream, so every
    // extra reference is another image competing to define the same thing, and
    // the model settles that by drawing it more than once or by tiling views
    // into a collage. Both were observed here.
    const pureProductShot =
      !shot.needsCharacter && !shot.needsText && shot.kind === "image";
    let refs: string[] = pureProductShot
      ? ([primaryRef].filter(Boolean) as string[])
      : ([supplierAnchor, heroUrl].filter(Boolean) as string[]);
    // What each reference is FOR, parallel to `refs`. Empty unless the
    // classifier below has something better to say.
    let refRoles: string[] = [];

    // USE THE PHOTOGRAPHS WE ALREADY HAVE.
    //
    // This listing carries six photographs and the pipeline used one. Among the
    // five it ignored were a macro of a single acupressure disc showing its
    // exact geometry, and a shot of the mat beside a person. Every fidelity
    // failure of the day — pattern rendered plain, then black on black, then as
    // flat printed circles, and the mat coming out hand-towel sized — was a
    // question those photographs already answered.
    //
    // Classified once and cached, then each shot takes only what it needs, with
    // a label saying what each one is for. The labels matter: unlabelled extra
    // references compete to define the product and the model resolves that by
    // drawing it twice or tiling a collage.
    // True once the product comes from one of OUR clean renders (approved angles, the front master)
    // rather than a supplier photo, which may have a person or a scene in it.
    let anchoredOnRender = false;
    let classified: Awaited<ReturnType<typeof classifyReferences>> = [];
    if (shot.kind === "image") {
      try {
        classified = await classifyReferences({
          productId: j.product_id,
          imageUrls: [...(supplier.imagesAmazon ?? []), ...(supplier.images1688 ?? []), ...(supplier.images ?? [])],
        });
        const picked = referencesForShot({
          classified,
          shotId: shot.id,
          needsCharacter: shot.needsCharacter,
          needsText: shot.needsText,
        });
        if (picked.length) {
          // The photo the PERSON chose as the product in Setup outranks the
          // classifier's guess. It used to be replaced here without a word.
          if (savedPrimary && picked[0].url !== savedPrimary) {
            picked.splice(0, 1, { url: savedPrimary, role: picked[0].role });
          }
          const unique = picked.filter((p, i) => i === 0 || p.url !== picked[0].url);
          refs = unique.map((r) => r.url);
          refRoles = unique.map((r) => r.role);
          resolvedRoles = refRoles;
        }
      } catch {
        // Classification is an improvement, not a dependency. If it fails the
        // shot still generates from the anchor chosen above.
      }
    }
    // APPROVED ANGLES ONLY. Once the person has approved the product's angles (intake stage "ready"),
    // every other image is built from exactly those, so the whole set copies one product the person has
    // looked at instead of re-reading messy supplier photos for each shot.
    if (shot.kind === "image" && intake?.stage === "ready" && !shot.id.startsWith("angle_")) {
      const { data: approvedAngles } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("module, image_url, version")
        .eq("product_id", j.product_id)
        .eq("approved", true)
        .eq("status", "done")
        .in("module", [...ANGLE_SHOT_IDS])
        .order("version", { ascending: false });
      const seen = new Set<string>();
      const urls: string[] = [];
      const ordered = [...((approvedAngles ?? []) as Array<{ module: string; image_url: string | null }>)]
        .sort((a, b) => Number(b.module === "angle_front") - Number(a.module === "angle_front"));
      for (const a of ordered) {
        if (a.image_url && !seen.has(a.module)) { seen.add(a.module); urls.push(a.image_url); }
      }
      if (urls.length) {
        refs = urls.slice(0, 4);
        anchoredOnRender = true;
        refRoles = refs.map(() =>
          "THE REAL PRODUCT, an approved studio angle. This defines the product's exact shape, proportions, colour, materials and details. Reproduce THIS product exactly. Do NOT copy the white background or the framing.");
        resolvedRoles = refRoles;
      }
    }
    // Fast path, other angles: the finished front angle is the reference (see the back-off in runNextHubJobInner).
    if (fastPath() && shot.kind === "image" && shot.id.startsWith("angle_") && shot.id !== HERO_SHOT && heroUrl) {
      refs = [heroUrl];
      anchoredOnRender = true;
      refRoles = [];
      resolvedRoles = [];
    }
    // Fast path: ONE reference. A second reference made the model invent a different product in the
    // 21 Oct A/B. Person shots keep their identity references via the override below.
    if (fastPath() && shot.kind === "image" && !shot.needsCharacter && refs.length > 1) {
      refs = [refs[0]];
      refRoles = [];
      resolvedRoles = [];
    }
    let characterRef = false;
    // The hero has no hero to copy — it IS the source of truth — so give it the
    // most information: the cleanest supplier photo first, then the rest, so the
    // model can triangulate the true product (shape, colour, real details) from
    // every angle the listing shows, and synthesise one accurate front view.
    if (shot.id === HERO_SHOT) {
      // Fast path: ONE photo, the identity pick (the person's choice, else the
      // classifier's). Adding "the rest" of the listing ran AFTER the fast path's
      // one-reference rule and undid it: the master got up to four unlabelled
      // supplier photos, lifestyle shots included, so a person or a bed leaked into
      // the front, and every angle chained from the front copied the ghost.
      refs = fastPath()
        ? ([savedPrimary ?? refs[0] ?? primaryRef].filter(Boolean) as string[])
        : [...new Set([...(primaryRef ? [primaryRef] : []), ...(supplier.images ?? [])])]
            .filter(Boolean)
            .slice(0, 4);
      refRoles = [];
      resolvedRoles = [];
    }
    // Inclusions / "what's in the box" shots must SEE the whole kit. The
    // single-product picker (which now rejects kit flat-lays) would otherwise
    // make them render just the one unit — so give them several supplier photos
    // (the clean product first, then the rest, which include the kit layout).
    if (shot.id === "human_flatlay") {
      // Capped at TWO, not four. Supplier listings carry several shots of the
      // same pillow in different states, and handing the model four of them is
      // the documented recipe for it drawing the pillow twice — which is the
      // ghosted second copy the client saw on this exact shot. Two is enough to
      // establish "one product, plus its kit"; four is an invitation.
      // The product: the approved front angle once there is one (refs[0] after the
      // approved-angles block), else the identity photo. The second image is the
      // classifier's KIT LAYOUT only. It used to be "the next supplier photo",
      // whatever that was, and on lifestyle-heavy listings that was a person, and
      // it also threw away the approved angles this shot should copy.
      const productRef = intake?.stage === "ready" ? refs[0] ?? primaryRef : primaryRef ?? refs[0];
      const kitLayout = classified.find((c) => c.role === "kit_layout")?.url;
      const kit = [...new Set([productRef, kitLayout].filter(Boolean) as string[])].slice(0, 2);
      if (kit.length) {
        refs = kit;
        // These are not the classifier's picks any more, and a stale roles
        // array would label them as something they are not (parallel arrays).
        refRoles = [];
        resolvedRoles = [];
      }
    }
    // Details + lifestyle: also attach already-generated ecommerce angle shots
    // as references (reference spec: close-ups/lifestyle attach the E-angle
    // outputs so lighting and colour match the main set exactly). Supplier ref
    // stays first as the fidelity source of truth; 4-ref cap respected.
    if (shot.group === "details" || shot.group === "lifestyle") {
      const { data: angleJobs } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("module, image_url")
        .eq("product_id", j.product_id)
        .in("module", ["angle_front", "angle_right", "angle_left"])
        .eq("status", "done")
        .not("image_url", "is", null);
      const angleUrls = (angleJobs ?? [])
        .sort((a, b) => (a.module === "angle_front" ? -1 : b.module === "angle_front" ? 1 : 0))
        .map((a) => a.image_url as string);
      if (angleUrls.length) {
        const merged = [...new Set([...refs, ...angleUrls])].slice(0, 4);
        // Labels are parallel to refs by index. The appended angle renders have
        // no classified role, so pad with a continuity label rather than let
        // the array fall out of step and mislabel everything after it.
        const padded = merged.map((u, i) =>
          i < refs.length && refRoles[i]
            ? refRoles[i]
            : "A PREVIOUSLY GENERATED SHOT OF THE SAME PRODUCT. Use it ONLY to match lighting and colour treatment.",
        );
        refs = merged;
        if (refRoles.length) { refRoles = padded; resolvedRoles = padded; }
      }
    }
    // Person shots (Founders / UGC): the founder photo is MANDATORY and always
    // reference #1 — Higgsfield must keep her exact face, and reference #2 is the
    // real product she is holding. Never generate a person shot without her face,
    // so fail loudly rather than invent a stranger.
    if (shot.needsCharacter && shot.kind !== "video") {
      const founderUrl = await getFounderReferenceUrl();
      if (!founderUrl) {
        throw new Error(
          "Founder reference photo is required for this shot but could not be loaded (sample/founder.png).",
        );
      }
      // Her face first, the product second — but KEEP the classifier's surface
      // macro. This override used to rebuild refs as [founder, product] and
      // throw the macro away, which quietly undid the person-shots-need-the-
      // macro fix for exactly the five shots it was made for (founder + UGC).
      const macroIdx = refRoles.findIndex((r) => r.startsWith("SURFACE DETAIL"));
      const macro = macroIdx >= 0 ? refs[macroIdx] : null;
      // Every product-IDENTITY reference the classifier picked survives (the real product, or the
      // worn views of a worn product). Only her face is added in front. This used to keep a single
      // product photo, so a worn product's person shot got one bad anchor and drew the wrong thing.
      const identityRefs = refs
        .map((u, i) => ({ u, role: refRoles[i] ?? "" }))
        .filter((x) => /^(THE REAL PRODUCT|THE SAME PRODUCT)/.test(x.role));
      const productRefs = identityRefs.length
        ? identityRefs.slice(0, 2)
        : primaryRef
          ? [{ u: primaryRef, role: "THE REAL PRODUCT. This defines its shape, proportions, colour, materials and surface pattern exactly. Reproduce this product." }]
          : [];
      refs = [founderUrl, ...productRefs.map((x) => x.u), ...(macro ? [macro] : [])];
      refRoles = [
        shot.id === "life_3block"
          ? "THE FOUNDER. This person's exact face, hair and build. Use her ONLY for panel 3 (the wide bottom panel). Panels 1 and 2 must not show her face."
          : "THE FOUNDER. This person's exact face, hair and build. The person in the shot must be her.",
        ...productRefs.map((x) => x.role),
        ...(macro ? ["SURFACE DETAIL, a close-up of the product's repeating pattern. Use it ONLY to get that pattern's shape, relief, colour and contrast right. Do NOT copy this framing or draw a close-up."] : []),
      ];
      resolvedRoles = refRoles;
      characterRef = true;
    }
    // Video is image-to-video: animate a person-with-product start frame. Prefer
    // an already-generated UGC/founder image; else fall back to the founder photo
    // plus the single product reference.
    if (shot.kind === "video") {
      const { data: ugc } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("image_url")
        .eq("product_id", j.product_id)
        .in("module", ["life_ugc1", "life_ugc2", "human_founder"])
        .eq("status", "done")
        .not("image_url", "is", null)
        .limit(1)
        .maybeSingle();
      if (ugc?.image_url) {
        refs = [ugc.image_url as string];
        refRoles = [];
        resolvedRoles = [];
      } else {
        // Same rule as the still person shots: her face is non-negotiable.
        // This used to `.filter(Boolean)` a null founder away and animate
        // whatever the model invented — producing a video of a STRANGER
        // presented as the founder. Fail instead.
        const founderUrl = await getFounderReferenceUrl();
        if (shot.needsCharacter && !founderUrl) {
          throw new Error(
            "Founder reference photo is required for this shot but could not be loaded (sample/founder.png).",
          );
        }
        refs = [founderUrl, primaryRef].filter(Boolean) as string[];
        refRoles = [];
        resolvedRoles = [];
      }
    }
    const soulId = j.character_block_id ? await loadSoulId(j.character_block_id) : null;
    // A product-only shot drawn straight from a supplier photo: say what to take from it.
    const isolation = shot.kind === "image" && !shot.needsCharacter && !anchoredOnRender && refs.length > 0
      ? isolationLine(productNoun(product as never), PERSON_SHOTS_FAST.has(shot.id))
      : "";
    // The colour the person chose in Setup. A listing photographs every colour option, and whichever photo
    // led used to decide the colour, so one batch could come out grey in one shot and pink in the next.
    const colourLock = shot.kind === "image" && intake?.colour
      ? `[PRODUCT COLOUR: the ${productNoun(product as never)} is ${intake.colour}. Draw it in exactly this colour in every view, even where a reference photo shows a different colour option.]\n\n`
      : "";
    const composite = isComposited(shot)
      ? {
          shotId: shot.id, supplier,
          // Fast path: the grounded buyer copy drives these cards; brand copy is skipped (an extra AI call, and wrong for thin listings).
          brand: fastPath() ? undefined : await brandCopy(product),
          buyer: await generateBuyerCopy(product),
        }
      : undefined;
    // Grade against the REAL product (supplierAnchor) first, then whatever the shot
    // was generated from — so a hero that itself drifted from the true product is
    // caught, not rubber-stamped by comparing the drift to itself.
    const gradeReferenceUrls = [...new Set([supplierAnchor, ...refs].filter(Boolean))].slice(0, 4) as string[];
    // Real size for the grader's SCALE check; computed before the stored-prompt
    // early return so a regenerate is graded for scale as well.
    // Does this shot print AI-written copy? Only then is the (slow) copy generation needed. Every other
    // shot needs just the measurements, which come straight from the listing.
    const bpForCopy = buyerPrompt(shot.id) ?? "";
    // Details need it too: the three DIFFERENT parts to photograph are picked there (copy.detail_N_focus).
    const needsAiCopy = !fastPath() || !!shot.needsText || bpForCopy.includes("{{copy.") || shot.id === "detail_inclusions" || /^detail_[123]$/.test(shot.id);
    const copyOpts = needsAiCopy ? undefined : { specsOnly: true };
    // The fast path needs it too: it is what the size check after generation measures against.
    // Measurements only there, so no AI copy call.
    const scaleHint = shot.kind === "image"
      ? scaleHintText(await generateBuyerCopy(product, fastPath() ? { specsOnly: true } : undefined))
      : "";
    if (j.prompt && j.prompt.trim()) {
      return { prompt: j.prompt, referenceImageUrls: refs, referenceRoles: resolvedRoles, sku, soulId, composite, gradeReferenceUrls, scaleHint };
    }
    // The buyer's validated, staging-locked prompt goes to Higgsfield VERBATIM —
    // the reference image defines the product, so no Claude rewrite (which is
    // what diluted the fidelity/consistency his prompts guarantee). His prompt
    // renders the whole image, so we drop any code-composite overlay. Text
    // shots (Group 4/5) only switch to his text-rendering prompt once a
    // text-capable model (Nano Banana) is configured — else soul/standard would
    // garble the text, so keep the reliable code composite.
    // Usage shots (person/lifestyle/video) get grounded in HOW the product is
    // actually used — derived from the scraped features — so the model depicts
    // correct usage instead of guessing.
    // Product-info layer (buyer request): push use case + benefits into every
    // shot so batch generation keeps the size/use context a one-off prompt has.
    // Person shots get the strong active-use directive; the rest get a compact
    // what-it-is / how-used / benefits brief. Sizing is added by sizeScaleContext.
    // Fast path + a client sheet prompt: the usage brief is not part of the prompt (the person's own usage
    // answer is), and building it is an AI call that took ~80s on its first use. Skip it.
    const usageCtx = fastPath() && buyerPrompt(shot.id)
      ? ""
      : needsUsageContext(shot.id)
        ? await productUsageContext(product)
        : await productBrief(product);
    // Person/lifestyle/UGC shots also carry the Alivio "Soft Hours at Home" brand
    // style + spoonie/family audience so they read on-brand (warm, not clinical).
    const brandStyle = brandStyleContext(shot.id);
    // Palette + typography + margin locks (client 75%→100% feedback), authoritative → first.
    const brandRender = brandRenderContext(shot);
    // Person shots must show exactly ONE unit — the founder shot rendered one
    // device in each hand (a duplicate) despite KIT_UNITS=1. Inclusions/kit shots
    // are deliberately excluded (they show multiple items on purpose).
    // Multi-panel grids show the product in more than one panel by design, so the rule does not apply.
    const singleUnit = shot.needsCharacter && shot.id !== "life_4block" && shot.id !== "life_3block"
      ? "[SINGLE UNIT — the person holds or uses EXACTLY ONE unit of the product; never one unit in each hand, and never two or more copies of the product anywhere in the frame.]\n\n"
      : "";

    // Lifestyle scenario variation (reference L1): each UGC/lifestyle shot is
    // built around a DIFFERENT real use case from the PDP copy, so the set
    // shows varied genuine scenarios instead of repeating one scene.
    //
    // Sits ABOVE the buyer-prompt branch deliberately: life_ugc3 has no entry in
    // buyer-prompts.json, so inside that branch it would never be reached and
    // slot 24 would render from the generic recipe alone — the opposite of the
    // "THIRD distinct setting" its recipe asks for.
    let scenarioCtx = "";
    const ucIndex: Record<string, number> = { life_ugc1: 0, life_ugc2: 1, life_ugc3: 2 };
    if (shot.id in ucIndex) {
      const bc = await brandCopy(product);
      const uc = (bc["use_cases"] ?? [])[ucIndex[shot.id]];
      if (uc) {
        scenarioCtx = `[SCENE SCENARIO — build this shot around this real use case (keep the locked style base; vary only scene, activity, and body placement): ${uc}]\n\n`;
      }
    }

    // Size + kit context for EVERY image shot, buyer prompt or not. These were
    // only computed inside the buyer-prompt branch below, and the five shots
    // with no buyer prompt - including human_flatlay, the one shot the kit
    // list was written for - never received them.
    let sizeCtx = "";
    let sizeLine = ""; // compact true-size sentence for the fast path (see trueSizeLine)
    let inclusionsCtx = "";
    // The real kit for the "what's included" shot (items only, caveat lines removed).
    let inclusionKit: string[] = [];
    if (shot.kind === "image") {
      const copyMapForCtx = await generateBuyerCopy(product, copyOpts);
      sizeCtx = sizeScaleContext(copyMapForCtx);
      sizeLine = trueSizeLine(copyMapForCtx, shot.id);
      if (shot.id === "human_flatlay" || shot.id === "detail_inclusions") {
        const bcKit = await brandCopy(product);
        // "Note:" lines are caveats ("the foam core is not included separately"), not items.
        // The list is AI-written and unstable, so keep only items grounded in the listing text.
        const supplierText = JSON.stringify({ t: product.title, c: supplier.copy, a: supplier.attributes });
        const kit = groundedKit((bcKit["whats_included"] ?? []).filter((k) => Boolean(k) && !/^\s*note\b/i.test(k)), supplierText);
        const notes = (bcKit["whats_included"] ?? []).filter((k) => /^\s*note\b/i.test(k));
        if (shot.id === "detail_inclusions") inclusionKit = kit;
        // A small kit uses the compact one-object template, which carries its own rules.
        const compactKit = shot.id === "detail_inclusions" && kit.length <= COMPACT_KIT_MAX;
        if (kit.length && !compactKit) {
          inclusionsCtx = `[KIT COMPONENTS to include in the arrangement (only items also visible in the reference images): ${kit.join(", ")}]\n\n`;
          if (shot.id === "detail_inclusions") {
            // The inclusions template has four callout slots, and a model with a
            // smaller kit fills the spare slots by INVENTING objects (a loose foam
            // core, a rolled strip) the buyer would not receive. Fixed count, no extras.
            inclusionsCtx +=
              `[INCLUSIONS ARE EXACTLY THESE ${kit.length} ITEM(S): ${kit.join("; ")}. Draw ONLY these items, each exactly once, ` +
              `as they appear in the reference photos. Use exactly ${kit.length} callout(s), one per item; leave the other callout ` +
              `positions empty and do NOT invent extra items, separate inner parts, loose inserts, packaging or accessories ` +
              `to fill them. ${notes.join(" ")}]\n\n`;
          }
        }
      }
    }

    // Small kits (one product, or product + a pre-fitted cover) cannot honestly fill the four
    // callout slots of the full kit layout, whose own text tells the model to draw a fanned,
    // a draped and a COILED item (it drew a strap and a loose cover). They get a one-object
    // layout with one label per real item instead.
    const compactInclusions = shot.id === "detail_inclusions" && inclusionKit.length <= COMPACT_KIT_MAX;
    const bp = buyerPrompt(compactInclusions ? "detail_inclusions_compact" : shot.id);
    const rendersOwnText = !!composite;
    // Text-heavy shots (Group 4/5) render their copy in CODE via compositeShot —
    // guaranteed spelling (Nano Banana misspells longer text like "Ergonomic").
    // Only non-text shots use the buyer prompt (which renders no copy).
    if (bp && !rendersOwnText) {
      // ALWAYS fill the template: every buyer prompt carries a PRODUCT SPECS block
      // with {{Airtable.*}} dimension slots (person/lifestyle prompts add an accent
      // slot; Group-4/5 add {{copy.*}} text). Leaving them unfilled leaked raw
      // "{{Airtable.weight}}" into the prompt and dropped the manufacturer sizing
      // that scales the product — the buyer flagged both. Copy + real dimensions
      // are Claude-written from the scrape (cached per SKU).
      const copyMap = await generateBuyerCopy(product, copyOpts); // cached; same map as the hoist
      // THE JOB'S COLOUR WINS. The hands prompt used to hardcode one background
      // hex, so all three hand slots came out the same colour however the job
      // was tagged, which is why hands-pink, hands-blue and hands-lilac were
      // indistinguishable. The prompt now carries an accent placeholder, and
      // this fills it from the variant on the job so slot 09, 10 and 11 differ
      // as the client intended: pink bedroom and rest, blue office and
      // everyday, lilac bathroom and self care.
      const jobColour = COLOUR_VARIANTS.find((c) => c.key === j.colour_variant);
      const compactFill = compactInclusions
        ? compactInclusionsFill(
            inclusionKit.length ? inclusionKit : [String(product.title ?? "the product")],
          )
        : {};
      const filledRaw = fillBuyerTemplate(
        bp,
        {
          ...(jobColour ? { ...copyMap, "Airtable.accent_colour": jobColour.hex } : copyMap),
          ...compactFill,
        },
      );
      // Row 20's panel 1 is written for heat pads ("on the skin, lower back or shoulder"). For a
      // product that is worn, show it worn instead of lying on bare skin.
      const wornProduct = resolvedRoles.some((r) => /^THE REAL PRODUCT, SHOWN WORN/.test(r));
      const filled = wornProduct && shot.id === "life_3block"
        ? filledRaw
            .replace(/close-up of a person's lower back or shoulder, soft warm skin, relaxed posture\. The reference product is positioned on the skin,/,
              "close-up of a person lying back, relaxed, WEARING the reference product exactly as the worn photos show, face partly visible. The reference product is worn as in those photos,")
        : filledRaw;
      const detailCtx = detailFocusContext(shot.id, copyMap);
      // Written appearance description (reference: image accuracy depends on
      // this riding alongside the attached reference photo).
      const visual = copyMap["copy.product_visual_description"];
      // OFF BY DEFAULT. This line is written by a text model from the listing copy, never
      // from the photographs, and it was WRONG for the lumbar pillow ("a rectangular lumbar
      // pillow... gray textured 4D mesh"): the real product is a bean-shaped pillow with large
      // visible perforations. Given that sentence the model obeyed it over the reference
      // photos and drew a fine-mesh half-moon (the client: "the other two look like different
      // products"). A/B on the same shot: with the line = wrong product, without it = the
      // bean-shaped big-hole pillow. The reference images define the product. Re-enable with
      // HUB_APPEARANCE_TEXT=1 only if the text is ever generated from the photographs.
      const visualCtx = visual && process.env.HUB_APPEARANCE_TEXT === "1"
        ? `[PRODUCT APPEARANCE: ${visual}]\n\n`
        : "";
      // On this path the MODEL draws the copy (code-composite is skipped for
      // text-capable engines). Attach the hard pixel-level rules — no em dashes,
      // flat brand background, no invented arrows/overlays — the three defects the
      // grader keeps failing on these shots. Only for shots that carry rendered
      // text; plain product/lifestyle shots don't need it.
      const marketingCtx = TEXT_COMPOSITED_SHOTS.has(shot.id)
        ? MARKETING_TEXT_DIRECTIVE + "\n\n"
        : "";
      if (fastPath()) {
        // The client's own sheet prompt, filled with this product's copy and sizing, plus the person's
        // own usage answer. None of the extra locks: they made the brief long and self-contradictory.
        // ...but the product knowledge the sheet prompts themselves depend on goes back in: the UGC prompts
        // say "follow the PRODUCT USAGE block above", details #2 and #3 say "distinct from the previous detail"
        // (each is generated alone and cannot see the others), and the kit shot needs the real item list.
        return {
          prompt: isolation + colourLock + fastGuards(shot.id, intake?.wornOnBody) + sizeLine + (await fastUsage(shot.id, product)) +
            scenarioCtx + inclusionsCtx + detailCtx + (shot.id.startsWith("angle_") ? soloAngle(filled) : filled),
          referenceImageUrls: refs,
          referenceRoles: resolvedRoles,
          sku,
          soulId,
          gradeReferenceUrls,
          scaleHint,
        };
      }
      return {
        prompt: isolation + colourLock + marketingCtx + brandRender + brandStyle + usageCtx + singleUnit + visualCtx + inclusionsCtx + scenarioCtx + sizeCtx + detailCtx + filled,
        referenceImageUrls: refs,
        referenceRoles: resolvedRoles,
        sku,
        soulId,
        gradeReferenceUrls,
        scaleHint,
      };
    }
    const brandBlock = await loadBrandBlock(j.store_id);
    const prompt = await assembleShotPrompt({
      shot,
      productBlock: buildSupplierProductBlock(product),
      brandBlock,
      colourVariantKey: j.colour_variant,
      extra: j.extra,
      script: j.script,
      characterRef,
    });
    // Worn-product shots: the only shape evidence is photos of the product on a person, so say
    // outright that openings are copied from them, never added (a cap with one nose notch came out
    // with two side holes) and that the product is open where the body goes.
    const isWorn = resolvedRoles.some((r) => /^THE REAL PRODUCT, SHOWN WORN/.test(r));
    const wornShape = isWorn && (!shot.needsCharacter || shot.id === "life_3block")
      ? "[WORN-PRODUCT SHAPE LOCK: wherever the product is shown, it has the SAME outline as in the worn photos. " +
        "Copy only the openings and cut-outs those photos show, in the same place and the same size. Do NOT add " +
        "extra holes, ear openings, straps or seams. The product is open where the head or body goes in; do not " +
        "close it into a ring or a mask shape. When it is held in a hand or shown unworn, turn it so its cut-out faces the camera, as in the worn photos, and show its open bottom edge.]\n\n"
      : "";
    if (fastPath()) {
      // Shots with no client sheet prompt (title card background, UGC 3): the recipe plus a hard product lock.
      // The long locks are dropped like everywhere else on the fast path. Without a lock the title card drew
      // full-finger gloves with invented copper rings for a fingerless glove.
      return {
        prompt: isolation + colourLock + fastGuards(shot.id, intake?.wornOnBody) + sizeLine + PRODUCT_LOCK + (await fastUsage(shot.id, product)) + scenarioCtx + prompt,
        referenceImageUrls: refs, referenceRoles: resolvedRoles, sku, soulId, composite, gradeReferenceUrls, scaleHint,
      };
    }
    return { prompt: isolation + colourLock + brandRender + brandStyle + usageCtx + singleUnit + sizeCtx + inclusionsCtx + scenarioCtx + wornShape + prompt, referenceImageUrls: refs, referenceRoles: resolvedRoles, sku, soulId, composite, gradeReferenceUrls, scaleHint };
  }

  const attrs = (product.attributes ?? {}) as Record<string, unknown>;
  const shopify = (attrs.shopify ?? {}) as Record<string, unknown>;
  const referenceImageUrls = ((shopify.images as string[] | undefined) ?? []).slice(0, 4);

  // Load scene/character/template blocks (need character meta for the Soul ID,
  // which applies even when a preset prompt is reused on regenerate).
  const blockIds = [j.scene_block_id, j.character_block_id, j.template_block_id].filter(Boolean) as string[];
  const blockMap = new Map<string, { prompt: string; meta: Record<string, unknown> }>();
  if (blockIds.length) {
    const { data: blocks } = await supabaseAdmin
      .from("hub_blocks")
      .select("id, prompt, meta")
      .eq("store_id", j.store_id)
      .in("id", blockIds);
    for (const b of blocks ?? []) {
      blockMap.set(b.id as string, { prompt: b.prompt as string, meta: (b.meta as Record<string, unknown>) ?? {} });
    }
  }
  const soulId = j.character_block_id
    ? ((blockMap.get(j.character_block_id)?.meta.soul_id as string | undefined) ?? null)
    : null;

  // If a prompt was already assembled (e.g. a regenerate with an edited
  // prompt), reuse it — but still apply the Soul ID.
  if (j.prompt && j.prompt.trim()) {
    // A re-used prompt keeps whatever references were resolved above; roles are
    // recomputed with them, so they never drift out of step.
    return { prompt: j.prompt, referenceImageUrls, referenceRoles: resolvedRoles, sku, soulId };
  }

  const { data: settings } = await supabaseAdmin
    .from("hub_settings")
    .select("brand_block")
    .eq("store_id", j.store_id)
    .maybeSingle();
  const brandBlock = (settings?.brand_block as string | undefined)?.trim() || DEFAULT_BRAND_BLOCK;

  const prompt = await assembleHubPrompt({
    brandBlock,
    productBlock: buildProductBlock(product as ProductForBlock),
    sceneBlock: j.scene_block_id ? blockMap.get(j.scene_block_id)?.prompt : null,
    characterBlock: j.character_block_id ? blockMap.get(j.character_block_id)?.prompt : null,
    templateBlock: j.template_block_id ? blockMap.get(j.template_block_id)?.prompt : null,
    colourVariantKey: j.colour_variant,
    module: j.module,
    script: j.script,
    extra: j.extra,
  });
  return { prompt, referenceImageUrls, referenceRoles: resolvedRoles, sku, soulId };
}

async function loadBrandBlock(storeId: string): Promise<string> {
  const { data: settings } = await supabaseAdmin
    .from("hub_settings")
    .select("brand_block")
    .eq("store_id", storeId)
    .maybeSingle();
  return (settings?.brand_block as string | undefined)?.trim() || DEFAULT_BRAND_BLOCK;
}

async function loadSoulId(blockId: string): Promise<string | null> {
  const { data: b } = await supabaseAdmin
    .from("hub_blocks")
    .select("meta")
    .eq("id", blockId)
    .maybeSingle();
  return ((b?.meta as Record<string, unknown> | undefined)?.soul_id as string | undefined) ?? null;
}

/** Deterministic seed from a stable key (SKU) so a product's whole set renders
 *  with a consistent look, and re-runs reproduce it. Higgsfield caps seed at
 *  1,000,000, so keep it within [0, 1000000]. */
function stableSeed(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 1_000_001;
}

function extFor(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "jpg";
}
