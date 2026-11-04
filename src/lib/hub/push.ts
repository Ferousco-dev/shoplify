import { supabaseAdmin } from "@/lib/supabase-admin";
import { getShopifyToken } from "@/lib/shopify-token";
import {
  attachProductImageBytes,
  attachProductVideo,
  updateProductMediaAlt,
  productCreate,
  productUpdateStatus,
  reorderProductMedia,
  setProductWeight,
} from "@/lib/shopify";
import { generateAltText } from "@/lib/hub/alttext";
import { exportRenditions } from "@/lib/hub/renditions";
import { getHubStorage } from "@/lib/hub/storage";
import { notifyHub } from "@/lib/hub/notify";
import { syncProductToAirtable } from "@/lib/hub/airtable-sync";
import { brandCopy, hasBrandCopy } from "@/lib/hub/brand-copy";
import { buildDraftInput } from "@/lib/hub/draft";
import { assertPushable, screenCopy, screenOptionsFor } from "@/lib/hub/claims";
import { jobSlotKey, slotBaseName, slotFor } from "@/lib/hub/slots";
import { getShot } from "@/lib/hub/shots";
import { ensureImageSlotDefinitions, writeImageSlotMetafields } from "@/lib/hub/image-slots";
import { getTemplateCopy, isComposited, renderedTextFor } from "@/lib/hub/composite";
import { getSupplierData } from "@/lib/hub/shot-prompt";
import { getStoreKeys, runWithStoreKeys } from "@/lib/hub/key-context";
import { AD_RENDITION_SLOTS, type HubStatus } from "@/lib/hub/constants";

/**
 * Push one approved image to Shopify, then chain.
 *
 * Per approved image: generate alt text → attach to the live Shopify product
 * (by URL) → save an Approved copy → export Meta/Shopify renditions. When no
 * approved images remain unpushed, the product moves to Completed.
 */

/**
 * Alt text for one generated image.
 *
 * For a text-composited shot the spec's rule is that the alt text IS the words
 * drawn in the image, verbatim — they are invisible to a screen reader and to
 * Google otherwise. Those words are recomputed here from the same cached
 * template copy that drew them, so the alt text and the pixels always agree.
 */
async function altTextFor(
  product: { title?: unknown; category?: unknown; attributes?: unknown } | null,
  job: { module: unknown; colour_variant: unknown },
): Promise<string> {
  let renderedText: string[] | null = null;
  try {
    const supplier = getSupplierData(product as never);
    const shot = getShot(job.module as string);
    // Only when the CODE composite drew the words. With a text-capable image
    // model the composite is skipped and the model renders its own copy from
    // the buyer template - a different source - so claiming the template
    // copy "verbatim" in alt text described words that are not in the pixels.
    if (supplier && shot && isComposited(shot)) {
      const tc = await getTemplateCopy(supplier, await brandCopy(product as never));
      const words = renderedTextFor(job.module as string, tc);
      if (words.length) renderedText = words;
    }
  } catch {
    // A missing template copy must never block a push; the writer path covers it.
  }
  return generateAltText({
    title: (product?.title as string) ?? null,
    category: (product?.category as string) ?? null,
    colourVariant: job.colour_variant as string | null,
    module: job.module as string,
    renderedText,
  });
}

/**
 * Sort key for a job: its slot number, 1 to 24.
 *
 * Shopify appends media in the order it is given, so this is what makes the
 * spec's NN actually set the gallery position. Anything with no slot (an extra
 * shot, the video) sorts last rather than displacing a numbered image.
 */
/**
 * A video job, by the shot's KIND rather than by a literal module string.
 * The video shot's id is "video_ugc", so the old `module === "video"` check
 * matched nothing: an (unpaused) video would have gone down the image path and
 * been staged as JPEG bytes. Falls back to the literal for any legacy row.
 */
function isVideoModule(module: string | null): boolean {
  if (!module) return false;
  if (module === "video") return true;
  return getShot(module)?.kind === "video";
}

/** True when this slot is one that actually runs as an ad. */
function isAdSlot(module: string | null, colourVariant: string | null): boolean {
  if (!AD_RENDITION_SLOTS.length) return true; // empty list means "all", per the env override
  const slot = slotFor(module, colourVariant)?.slot;
  return !!slot && AD_RENDITION_SLOTS.includes(slot);
}

function slotOrder(job: { module: string | null; colour_variant: string | null }): number {
  return slotFor(job.module, job.colour_variant)?.nn ?? 99;
}

export async function pushNextApproved(
  storeId: string,
  productId: string,
): Promise<{ ran: boolean; remaining: boolean; error?: string }> {
  // Alt-text is a Claude call and the push runner has no session — use the
  // store's own keys (env fallback) via async-context.
  return runWithStoreKeys(await getStoreKeys(storeId), () => pushNextApprovedInner(storeId, productId));
}

/**
 * Retire superseded versions before a push. Regenerate/edit create a new
 * version+1 row per shot and leave the parent approved+done, so a shot the client
 * edited has BOTH v1 and v2 approved and unpushed. The preview, Airtable sync and
 * batch-enqueue all keep only the latest version per module — but push did not, so
 * Shopify silently received both (a duplicate shot). Un-approve every non-latest
 * unpushed version per module so only the latest reaches Shopify. Idempotent.
 */
async function retireSupersededApproved(storeId: string, productId: string): Promise<void> {
  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, colour_variant, version")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .eq("status", "done")
    .eq("approved", true)
    .is("pushed_at", null);
  if (!jobs?.length) return;
  const maxBySlot = new Map<string, number>();
  for (const j of jobs) {
    const v = (j.version as number | null) ?? 1;
    const k = jobSlotKey(j as never);
    if (v > (maxBySlot.get(k) ?? -1)) maxBySlot.set(k, v);
  }
  const superseded = jobs
    .filter((j) => ((j.version as number | null) ?? 1) < (maxBySlot.get(jobSlotKey(j as never)) ?? 0))
    .map((j) => j.id as string);
  if (superseded.length) {
    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({ approved: false, updated_at: new Date().toISOString() })
      .in("id", superseded);
  }
}

// Marker left in a job's `error` when a transient push failure released it for
// ONE retry. Seeing it again means the retry also failed → give up (stamp
// pushed_at) so a persistently-failing shot can't loop the batch forever.
const PUSH_RETRY_MARKER = "push-retry:";
function isTransientPush(msg: string): boolean {
  return /\b(429|500|502|503|504|timeout|timed out|econnreset|etimedout|socket hang up|fetch failed|network|temporarily|rate.?limit|database)\b/i.test(
    msg,
  );
}

async function pushNextApprovedInner(
  storeId: string,
  productId: string,
): Promise<{ ran: boolean; remaining: boolean; error?: string }> {
  // Only the latest version of each shot should reach Shopify.
  await retireSupersededApproved(storeId, productId);
  // A scraped product has no live Shopify product to attach to. Create a DRAFT
  // product (copy + metafields + all approved images) in one shot, then finalize.
  const { data: head } = await supabaseAdmin
    .from("products")
    .select("shopify_product_id")
    .eq("id", productId)
    .maybeSingle();
  if (!head?.shopify_product_id) {
    return createDraftFromApproved(storeId, productId);
  }

  // Pushed in SLOT order (01 to 24), not in the order the jobs were queued.
  // Shopify appends media in the order it receives it, so queue order would set
  // the gallery, and the spec's NN would mean nothing.
  const { data: pending } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, colour_variant, image_url, version, error")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .eq("status", "done")
    .eq("approved", true)
    // The QA gate again, at the last possible moment. approve-all already
    // filters on it, but a job can be approved individually from the board, and
    // the store is the one place a bad image cannot be taken back from quietly.
    .eq("qa_pass", true)
    .is("pushed_at", null)
    .order("created_at", { ascending: true });
  const job = [...(pending ?? [])].sort(
    (a, b) => slotOrder(a as never) - slotOrder(b as never),
  )[0] ?? null;

  if (!job) {
    await finalizeProduct(storeId, productId);
    return { ran: false, remaining: false };
  }

  // Atomic claim: set pushed_at now, but only if it's still null. Two concurrent
  // push runners (quick multi-shot approvals fire multiple kicks) would otherwise
  // both select this job and attach the SAME image to Shopify twice. Whoever wins
  // the compare-and-swap owns it; the loser moves on to the next unpushed image.
  const { data: claimed } = await supabaseAdmin
    .from("hub_generation_jobs")
    .update({ pushed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", job.id)
    .is("pushed_at", null)
    .select("id")
    .maybeSingle();
  if (!claimed) {
    return { ran: false, remaining: await hasUnpushedApproved(storeId, productId) };
  }

  try {
    const { data: product } = await supabaseAdmin
      .from("products")
      .select("title, sku, category, shopify_product_id")
      .eq("id", productId)
      .maybeSingle();
    if (!product?.shopify_product_id) {
      throw new Error("product has no shopify_product_id — cannot push");
    }

    const store = await getStoreCreds(storeId);
    const isVideo = isVideoModule(job.module as string | null);
    const altText = await altTextFor(product as never, job as never);

    const bytes = await fetchBytes(job.image_url as string);
    const sku = (product.sku as string | null) ?? productId;
    // {sku}_{NN}_{slot} per the spec — NN is the gallery position from the slot
    // map, not the upload order, so a re-push cannot reshuffle the gallery.
    const baseName = slotBaseName({
      sku,
      productId,
      shotId: job.module as string,
      colourVariant: job.colour_variant as string | null,
      version: job.version as number | null,
      jobId: job.id as string,
    });
    const storage = await getHubStorage(storeId);

    let mediaId: string | null = null;
    let renditions: Awaited<ReturnType<typeof exportRenditions>>["renditions"] = [];

    if (isVideo) {
      // Video must be staged (Shopify hosts + transcodes it). No renditions.
      const attached = await attachProductVideo(store, product.shopify_product_id as string, {
        bytes,
        mimeType: "video/mp4",
        filename: `${baseName}.mp4`,
        alt: altText,
      });
      mediaId = attached.mediaId;
      try {
        await storage.save({ sku, folder: "Approved", filename: `${baseName}.mp4`, bytes, mimeType: "video/mp4" });
      } catch (e) {
        console.error(`[hub-push] ${baseName}: video is on Shopify but the archive failed: ${(e as Error).message.slice(0, 200)}`);
      }
    } else {
      // Upload the BYTES rather than handing Shopify the URL, so the store
      // receives {sku}_{NN}_{slot} as the filename. A Drive URL carries no
      // name, and without the NN the gallery position falls back to upload
      // order, which is exactly what the spec's numbering exists to prevent.
      const attached = await attachProductImageBytes(store, product.shopify_product_id as string, {
        bytes,
        mimeType: "image/jpeg",
        filename: `${baseName}.jpg`,
        alt: altText,
      });
      mediaId = attached.mediaId;
      // Past this point the image IS on Shopify. The archive and the renditions
      // are recoverable, so they must not be able to throw into the transient
      // handler below, which releases the claim and causes a re-attach: that is
      // how the same picture ends up on a product twice.
      try {
        await storage.save({ sku, folder: "Approved", filename: `${baseName}.jpg`, bytes, mimeType: "image/jpeg" });
        if (isAdSlot(job.module as string, job.colour_variant as string | null)) {
          const r = await exportRenditions({ storeId, sku, baseName, bytes });
          renditions = r.renditions;
          if (r.skipped) console.warn("[hub-push] renditions skipped — install sharp for Meta exports");
        }
      } catch (e) {
        console.error(
          `[hub-push] ${baseName}: image is on Shopify but the archive/renditions failed: ${(e as Error).message.slice(0, 200)}`,
        );
      }
    }

    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({
        pushed_at: new Date().toISOString(),
        alt_text: altText,
        shopify_media_id: mediaId,
        renditions,
        error: null, // clear any prior push-retry marker on success
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    const alreadyRetried =
      typeof job.error === "string" && job.error.startsWith(PUSH_RETRY_MARKER);
    if (isTransientPush(msg) && !alreadyRetried) {
      // Transient (network / 5xx / rate-limit): RELEASE the claim (pushed_at back
      // to null) so the next kick retries THIS shot. Stamping pushed_at here would
      // drop the shot from Shopify permanently while still marking the product
      // Completed — silent data loss. Bounded to one retry via the marker.
      await supabaseAdmin
        .from("hub_generation_jobs")
        .update({ pushed_at: null, error: `${PUSH_RETRY_MARKER} ${msg}`, updated_at: new Date().toISOString() })
        .eq("id", job.id);
      return { ran: true, remaining: true, error: msg };
    }
    // Permanent, or the retry already failed → give up (stamp pushed_at) so the
    // batch can finish instead of looping forever. Error stays visible on the job.
    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({ pushed_at: new Date().toISOString(), error: `push failed: ${msg}`, updated_at: new Date().toISOString() })
      .eq("id", job.id);
    const remaining = await hasUnpushedApproved(storeId, productId);
    if (!remaining) await finalizeProduct(storeId, productId);
    return { ran: true, remaining, error: msg };
  }

  // If this was the last approved image, finalize now (→ Completed) so we don't
  // rely on one more empty-queue invocation to move the product forward.
  const remaining = await hasUnpushedApproved(storeId, productId);
  if (!remaining) await finalizeProduct(storeId, productId);
  return { ran: true, remaining };
}

/**
 * Create a NEW draft product in Shopify for a scraped item (no shopify_product_id
 * yet): assemble the Alivio brand copy → draft (description + metafields), attach
 * every approved image at create time, then attach any approved video and
 * finalize. Leaves the product in DRAFT status for the merchant to review/publish.
 */
async function createDraftFromApproved(
  storeId: string,
  productId: string,
): Promise<{ ran: boolean; remaining: boolean; error?: string }> {
  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, colour_variant, image_url, version")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .eq("status", "done")
    .eq("approved", true)
    .eq("qa_pass", true) // see the note on the pending query above
    .is("pushed_at", null)
    .order("created_at", { ascending: true });

  if (!jobs?.length) {
    await finalizeProduct(storeId, productId);
    return { ran: false, remaining: false };
  }

  // Serialize draft creation. Quick multi-shot approvals fire several concurrent
  // push kicks; each would see shopify_product_id=null and call productCreate,
  // making DUPLICATE Shopify draft products. Atomically claim a 'pushing' sentinel
  // (only while no Shopify product exists yet); only the winner proceeds. Once
  // shopify_product_id is written, the IS NULL guard blocks any later runner too.
  // A lock older than this is assumed abandoned. Draft creation uploads 24
  // images, so it can legitimately run for minutes; well past that it is dead.
  const LOCK_STALE_MS = 20 * 60 * 1000;
  const staleBefore = new Date(Date.now() - LOCK_STALE_MS).toISOString();

  const { data: lock } = await supabaseAdmin
    .from("products")
    .update({ hub_generation_status: "pushing", updated_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("store_id", storeId)
    .is("shopify_product_id", null)
    // Free when unset, when not held, OR WHEN STALE. The release in the catch
    // below can itself fail (it did: the same database instability that caused
    // the failure also lost the release), and without a stale window that
    // leaves the product permanently unpushable, silently, with no way back
    // except editing the row by hand.
    .or(
      `hub_generation_status.is.null,hub_generation_status.neq.pushing,updated_at.lt.${staleBefore}`,
    )
    .select("id")
    .maybeSingle();
  if (!lock) {
    // Say so. Returning a bare false here meant a held lock looked identical to
    // "nothing to do", and a stuck product reported success while doing nothing.
    const { data: cur } = await supabaseAdmin
      .from("products")
      .select("hub_generation_status, updated_at")
      .eq("id", productId)
      .maybeSingle();
    const msg =
      `another push holds the draft-creation lock for this product ` +
      `(status ${cur?.hub_generation_status ?? "unknown"}, since ${cur?.updated_at ?? "unknown"}). ` +
      `It clears automatically after ${LOCK_STALE_MS / 60000} minutes.`;
    console.warn(`[hub-push] ${productId}: ${msg}`);
    return { ran: false, remaining: false, error: msg };
  }

  try {
    const { data: product } = await supabaseAdmin
      .from("products")
      .select("title, sku, category, attributes")
      .eq("id", productId)
      .maybeSingle();

    const copy = await brandCopy({
      title: (product?.title as string) ?? null,
      sku: (product?.sku as string) ?? null,
      category: (product?.category as string) ?? null,
      attributes: (product?.attributes as Record<string, unknown>) ?? null,
    });
    // A failed copy generation returns {} rather than throwing (deliberately,
    // so IMAGE generation isn't blocked by a copy blip) - but the DRAFT is the
    // one place that empty object must not pass: it shipped a product with
    // "Product details coming soon.", zero metafields, and a green Completed.
    // Observed live in the second-product test when Claude failed mid-run.
    // Throw with a transient-shaped message so the catch below releases the
    // draft-creation lock and the next kick retries with copy present.
    if (!hasBrandCopy(copy)) {
      throw new Error(
        "brand copy generation failed (temporarily) - refusing to create a copyless draft; will retry on the next push kick",
      );
    }
    // Apply the client's inline edits from the preview page (attributes.copy_overrides)
    // so what they saw/edited is exactly what pushes to Shopify.
    const overrides = ((product?.attributes as { copy_overrides?: Record<string, string> } | null)
      ?.copy_overrides) ?? {};
    for (const [k, v] of Object.entries(overrides)) {
      if (k !== "title" && typeof v === "string" && v.trim()) {
        (copy as Record<string, unknown>)[k] = v.trim();
      }
    }

    // Re-screen HERE, after the overrides are merged, rather than trusting the
    // result recorded at generation. The inline editor is a free-text box: a
    // human fixing a sentence can reintroduce exactly the therapeutic claim the
    // generator was made to avoid, and the generation-time screen never saw it.
    // This is the last point before the copy becomes a Shopify product.
    copy.claim_violations = screenCopy(copy as Record<string, unknown>, screenOptionsFor({
      title: (product?.title as string) ?? null,
      category: (product?.category as string) ?? null,
      attributes: (product?.attributes as Record<string, unknown>) ?? null,
    })).violations;
    assertPushable(copy, `product ${productId}`);

    const input = buildDraftInput(
      { title: (product?.title as string) ?? null, category: (product?.category as string) ?? null },
      copy,
    );

    // Slot order, for the same reason: Shopify keeps the order it is given.
    const imageJobs = jobs
      .filter((j) => !isVideoModule(j.module as string | null))
      .sort((a, b) => slotOrder(a as never) - slotOrder(b as never));
    const videoJobs = jobs.filter((j) => isVideoModule(j.module as string | null));
    const sku = (product?.sku as string | null) ?? productId;

    // Create the DRAFT with copy first (no media); attach each image separately
    // below via attachProductImage so we capture each Shopify media id — needed
    // for later "update copy only" alt-text re-push, which filters on
    // shopify_media_id. (Passing media to productCreate returns no media ids.)
    const store = await getStoreCreds(storeId);
    let created: { id: string; handle: string; title: string; status: string };
    try {
      created = await productCreate(store, input, []);
    } catch (e) {
      const msg = (e as Error).message;
      if (/Handle .* already in use/i.test(msg)) {
        const base = (input.title || "alivio-product").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
        created = await productCreate(store, { ...input, handle: `${base}-${(product?.sku as string | null)?.slice(-4) ?? "x"}${jobs.length}` }, []);
      } else {
        throw e;
      }
    }

    const shopifyId = created.id.split("/").pop() ?? null;

    // Set weight on the variant's inventory item. Weight is not part of
    // ProductInput — it lives on the InventoryItem and requires a separate call.
    // Best-effort: a blip here must not block the push.
    const attrs = (product?.attributes as Record<string, unknown>) ?? {};
    const shopifyAttrs = (attrs.shopify ?? {}) as { weight?: number | null };
    const supplierAttrs = (attrs.supplier ?? {}) as { dimensions?: { weight_g?: number } };
    const weightKg =
      shopifyAttrs.weight != null
        ? shopifyAttrs.weight
        : supplierAttrs.dimensions?.weight_g != null
        ? supplierAttrs.dimensions.weight_g / 1000
        : null;
    if (weightKg != null && shopifyId) {
      setProductWeight(store, shopifyId, weightKg).catch((e) =>
        console.warn(`[hub-push] weight update failed for ${shopifyId}: ${(e as Error).message}`),
      );
    }

    await supabaseAdmin
      .from("products")
      .update({
        shopify_product_id: shopifyId,
        shopify_handle: created.handle,
        // What we actually sent, so change detection measures the merchant's
        // edits against OUR OUTPUT rather than against the supplier scrape -
        // without this, the first webhook after every push flagged a phantom
        // "Description changed" (scrape vs generated copy, guaranteed unequal).
        attributes: {
          ...((product?.attributes as Record<string, unknown>) ?? {}),
          pushed_snapshot: {
            description_html: input.descriptionHtml,
            pushed_at: new Date().toISOString(),
          },
        },
        hub_generation_status: null, // release the draft-creation lock
        updated_at: new Date().toISOString(),
      })
      .eq("id", productId)
      .eq("store_id", storeId);

    // Attach each image to the new draft (capturing its media id), archive an
    // Approved copy, and export renditions.
    const storage = await getHubStorage(storeId);
    for (const j of imageJobs) {
      try {
        const alt = await altTextFor(product as never, j as never);
        const bytes = await fetchBytes(j.image_url as string);
        const baseName = slotBaseName({
          sku,
          productId,
          shotId: j.module as string,
          colourVariant: j.colour_variant as string | null,
          version: j.version as number | null,
          jobId: j.id as string,
        });
        // Same reason as above: stage the bytes so the filename reaches Shopify.
        const attached = await attachProductImageBytes(store, shopifyId as string, {
          bytes,
          mimeType: "image/jpeg",
          filename: `${baseName}.jpg`,
          alt,
        });
        // RECORD THE ATTACH IMMEDIATELY, before the archive and the renditions.
        //
        // Attaching to Shopify is the only step here that cannot be undone. It
        // used to be stamped after storage.save and exportRenditions, so a
        // transient failure in either of those left pushed_at null, the shot was
        // retried, and the image was attached to the product a SECOND time. That
        // is how a 24-slot product came back with 25 images, two of them the
        // same picture.
        await supabaseAdmin
          .from("hub_generation_jobs")
          .update({
            pushed_at: new Date().toISOString(),
            shopify_media_id: attached.mediaId,
            alt_text: alt,
            error: null, // a retry that succeeded must not keep wearing its failure
            updated_at: new Date().toISOString(),
          })
          .eq("id", j.id);

        // Archiving and renditions are recoverable and must not cause a re-attach.
        try {
          await storage.save({ sku, folder: "Approved", filename: `${baseName}.jpg`, bytes, mimeType: "image/jpeg" });
          if (isAdSlot(j.module as string, j.colour_variant as string | null)) {
            const r = await exportRenditions({ storeId, sku, baseName, bytes });
            await supabaseAdmin
              .from("hub_generation_jobs")
              .update({ renditions: r.renditions, updated_at: new Date().toISOString() })
              .eq("id", j.id);
          }
        } catch (e) {
          console.error(
            `[hub-push] ${baseName}: image is on Shopify but the archive/renditions failed: ${(e as Error).message.slice(0, 200)}`,
          );
        }
      } catch (e) {
        const msg = (e as Error).message.slice(0, 300);
        // Transient: leave pushed_at NULL so this shot is retried via the
        // existing-product path on the next kick (the draft now has a
        // shopify_product_id), instead of being permanently dropped. Permanent:
        // stamp pushed_at and move on. Bounded to one retry by the marker.
        const patch = isTransientPush(msg)
          ? { pushed_at: null, error: `${PUSH_RETRY_MARKER} ${msg}` }
          : { pushed_at: new Date().toISOString(), error: `draft image push: ${msg}` };
        await supabaseAdmin
          .from("hub_generation_jobs")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", j.id);
      }
    }

    // Attach approved videos to the freshly created product (Shopify stages them).
    for (const v of videoJobs) {
      try {
        const bytes = await fetchBytes(v.image_url as string);
        const alt = await altTextFor(product as never, v as never);
        const baseName = slotBaseName({
          sku,
          productId,
          shotId: v.module as string,
          colourVariant: v.colour_variant as string | null,
          version: v.version as number | null,
          jobId: v.id as string,
        });
        const attached = await attachProductVideo(store, shopifyId as string, {
          bytes,
          mimeType: "video/mp4",
          filename: `${baseName}.mp4`,
          alt,
        });
        await storage.save({ sku, folder: "Approved", filename: `${baseName}.mp4`, bytes, mimeType: "video/mp4" });
        await supabaseAdmin
          .from("hub_generation_jobs")
          .update({ pushed_at: new Date().toISOString(), shopify_media_id: attached.mediaId, alt_text: alt, updated_at: new Date().toISOString() })
          .eq("id", v.id);
      } catch (e) {
        await supabaseAdmin
          .from("hub_generation_jobs")
          .update({ pushed_at: new Date().toISOString(), error: `draft video push: ${(e as Error).message.slice(0, 300)}`, updated_at: new Date().toISOString() })
          .eq("id", v.id);
      }
    }

    await finalizeProduct(storeId, productId);
    // A transient per-image failure above leaves that job's pushed_at NULL for
    // a retry through the existing-product path. Report it, so the caller's
    // chain kicks again instead of reading a hardcoded "all done" and leaving
    // the shot stranded until someone pushes by hand.
    return { ran: true, remaining: await hasUnpushedApproved(storeId, productId) };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    console.error(`[hub-push] draft creation failed for ${productId}:`, msg);
    // Release the draft-creation lock (only while no product was created) so a
    // later push retries instead of being blocked forever on the 'pushing' sentinel.
    await supabaseAdmin
      .from("products")
      .update({ hub_generation_status: null, updated_at: new Date().toISOString() })
      .eq("id", productId)
      .eq("store_id", storeId)
      .is("shopify_product_id", null);
    return { ran: true, remaining: false, error: msg };
  }
}

/**
 * "Update copy only" — regenerate alt text from the refreshed product data and
 * update it on the already-pushed Shopify media, without creating new media.
 */
export async function repushAltText(
  storeId: string,
  productId: string,
): Promise<{ updated: number }> {
  return runWithStoreKeys(await getStoreKeys(storeId), () => repushAltTextInner(storeId, productId));
}

async function repushAltTextInner(
  storeId: string,
  productId: string,
): Promise<{ updated: number }> {
  const { data: product } = await supabaseAdmin
    .from("products")
    .select("title, category, shopify_product_id")
    .eq("id", productId)
    .eq("store_id", storeId)
    .maybeSingle();
  if (!product?.shopify_product_id) return { updated: 0 };

  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, module, colour_variant, shopify_media_id")
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .eq("approved", true)
    .not("shopify_media_id", "is", null);

  const store = await getStoreCreds(storeId);
  let updated = 0;
  for (const j of jobs ?? []) {
    try {
      const alt = await altTextFor(product as never, j as never);
      await updateProductMediaAlt(store, product.shopify_product_id as string, j.shopify_media_id as string, alt);
      await supabaseAdmin
        .from("hub_generation_jobs")
        .update({ alt_text: alt, updated_at: new Date().toISOString() })
        .eq("id", j.id);
      updated++;
    } catch (e) {
      console.error(`[hub-repush] alt update failed for job ${j.id}:`, (e as Error).message);
    }
  }
  return { updated };
}

/**
 * Auto-publish on completion (the store's "when images are ready" setting):
 * approve every generated shot, push them to Shopify, and for "live" flip the
 * product to ACTIVE. Best-effort — errors are logged, never thrown.
 */
export async function autoPublish(
  storeId: string,
  productId: string,
  mode: "draft" | "live",
): Promise<void> {
  try {
    await supabaseAdmin
      .from("hub_generation_jobs")
      .update({ approved: true, updated_at: new Date().toISOString() })
      .eq("store_id", storeId)
      .eq("product_id", productId)
      .eq("status", "done");
    await supabaseAdmin
      .from("products")
      .update({ hub_status: "approved", updated_at: new Date().toISOString() })
      .eq("id", productId)
      .eq("store_id", storeId);

    for (let i = 0; i < 30; i++) {
      const r = await pushNextApproved(storeId, productId);
      if (!r.remaining) break;
    }

    if (mode === "live") {
      const { data: p } = await supabaseAdmin
        .from("products")
        .select("shopify_product_id")
        .eq("id", productId)
        .maybeSingle();
      const shopifyId = p?.shopify_product_id as string | null;
      if (shopifyId) {
        const store = await getStoreCreds(storeId);
        await productUpdateStatus(store, shopifyId, "ACTIVE");
      }
    }
  } catch (e) {
    console.error(`[auto-publish] ${productId} (${mode}) failed:`, (e as Error).message);
  }
}

async function hasUnpushedApproved(storeId: string, productId: string): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("store_id", storeId)
    .eq("product_id", productId)
    .eq("status", "done")
    .eq("approved", true)
    .is("pushed_at", null);
  return (count ?? 0) > 0;
}

/**
 * Point each slot metafield at the image that fills it.
 *
 * Best effort by design. Every image is already on Shopify by the time this
 * runs, so a failure here costs the theme editor's point-and-click binding for
 * this product and nothing else — the gallery, the filenames and the copy are
 * all already correct. Logged, never thrown.
 */
async function pinImageSlots(
  storeId: string,
  productId: string,
  shopifyProductId: string,
): Promise<void> {
  try {
    const { data: jobs } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("module, colour_variant, shopify_media_id, version")
      .eq("store_id", storeId)
      .eq("product_id", productId)
      .not("shopify_media_id", "is", null);

    if (!jobs?.length) return;
    const creds = await getStoreCreds(storeId);

    // ENFORCE the gallery order before pinning. Shopify orders media by attach
    // order, so a shot that failed transiently mid-draft and was re-attached
    // by the retry sits at the END of the gallery whatever its slot number
    // says. Keep the latest version per slot, sort by slot, video last.
    try {
      const latest = new Map<string, { media: string; nn: number; version: number }>();
      for (const j of jobs) {
        if (!j.shopify_media_id || !String(j.shopify_media_id).includes("/MediaImage/")) continue;
        const key = jobSlotKey(j as never);
        const nn = slotFor(j.module as string, j.colour_variant as string | null)?.nn ?? 99;
        const prev = latest.get(key);
        if (!prev || ((j.version as number) ?? 1) >= prev.version) {
          latest.set(key, { media: j.shopify_media_id as string, nn, version: (j.version as number) ?? 1 });
        }
      }
      const ordered = [...latest.values()].sort((a, b) => a.nn - b.nn).map((x) => x.media);
      const r = await reorderProductMedia(creds, shopifyProductId, ordered);
      for (const e of r.errors) console.warn(`[hub-push] ${productId}: reorder: ${e}`);
    } catch (e) {
      console.warn(`[hub-push] ${productId}: reorder failed: ${(e as Error).message.slice(0, 160)}`);
    }

    // Cheap when they already exist (one list query), and it means a store that
    // has never been set up by hand still gets point-and-click binding on its
    // first completed product rather than silently losing the feature.
    const defs = await ensureImageSlotDefinitions(creds);
    if (defs.created.length) {
      console.log(`[hub-push] ${creds.shopDomain}: created ${defs.created.length} image-slot definitions`);
    }
    for (const e of defs.errors) console.warn(`[hub-push] image-slot definition: ${e}`);

    const res = await writeImageSlotMetafields(creds, shopifyProductId, jobs as never);
    if (res.errors.length) {
      console.warn(`[hub-push] ${productId}: image slots: ${res.errors.join("; ").slice(0, 300)}`);
    } else {
      console.log(`[hub-push] ${productId}: pinned ${res.written} image slots`);
    }
  } catch (e) {
    console.warn(`[hub-push] ${productId}: image slots failed: ${(e as Error).message.slice(0, 200)}`);
  }
}

/** Move the product to Completed once every approved image has been pushed. */
async function finalizeProduct(storeId: string, productId: string): Promise<void> {
  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("status, approved, qa_pass, pushed_at")
    .eq("store_id", storeId)
    .eq("product_id", productId);

  const rows = jobs ?? [];
  const active = rows.filter((r) => r.status === "queued" || r.status === "generating").length;
  if (active > 0) return;

  // PUSHABLE, not merely approved.
  //
  // The push query requires qa_pass, so a job that is approved but failed the
  // QA gate can never be pushed — and this used to wait for pushed.length to
  // reach approved.length, which then never happened. The product sat at
  // image_review forever, was never marked completed, and pinImageSlots below
  // never ran, so the theme lost its point-and-click binding for EVERY slot
  // because ONE shot had bad geometry. Seen on a live run: a pill organiser
  // whose angle-right came back with the wrong number of compartments.
  //
  // A shot that cannot be pushed must not hold the product open. It is still
  // visible as a failed shot on the board and can be regenerated, which
  // re-opens the push on its own.
  const approved = rows.filter((r) => r.status === "done" && r.approved && r.qa_pass === true);
  const pushed = approved.filter((r) => r.pushed_at);

  // "Completed" must mean the product is ON Shopify. Without this a failed
  // draft creation still stamped every shot as pushed, so this saw a full set
  // and marked the product completed with no Shopify product behind it: a
  // failure that reads as a success on the dashboard.
  const { data: head } = await supabaseAdmin
    .from("products")
    .select("shopify_product_id")
    .eq("id", productId)
    .maybeSingle();
  if (!head?.shopify_product_id) {
    console.error(
      `[hub-push] ${productId}: not marking completed, no Shopify product was created. ` +
        `The push failed earlier; check the log above for the reason.`,
    );
    return;
  }

  if (approved.length > 0 && pushed.length >= approved.length) {
    // Every image is now on Shopify and has a media id, which is the earliest
    // point the slot metafields CAN be written: they hold media ids, and at
    // draft-creation time the media does not exist yet. This is what lets a
    // theme section be pointed at "the founder shot" instead of at whatever is
    // thirteenth in the gallery.
    await pinImageSlots(storeId, productId, head.shopify_product_id as string);

    const { data: prev } = await supabaseAdmin
      .from("products")
      .select("hub_status, title")
      .eq("id", productId)
      .maybeSingle();

    await supabaseAdmin
      .from("products")
      .update({ hub_status: "completed" as HubStatus, updated_at: new Date().toISOString() })
      .eq("id", productId)
      .eq("store_id", storeId);

    if (prev?.hub_status !== "completed") {
      await notifyHub("images_pushed", {
        productTitle: (prev?.title as string) || "Your product",
        count: pushed.length,
        storeId,
      });
    }
    await syncProductToAirtable(storeId, productId);
  }
}

async function getStoreCreds(storeId: string): Promise<{ shopDomain: string; accessToken: string }> {
  const { data: store, error } = await supabaseAdmin
    .from("stores")
    .select("shop_domain")
    .eq("id", storeId)
    .maybeSingle();
  // A DATABASE ERROR IS NOT A MISSING STORE. This used to ignore `error` and
  // report "store not found" for both, which is misleading on its own and
  // actively harmful downstream: "store not found" does not match
  // isTransientPush, so a momentary connection blip was treated as permanent,
  // the shot was stamped as pushed, and the whole draft was abandoned while the
  // logs claimed the store did not exist. Verified: the row resolves fine, so
  // the failure that produced this was a transient read.
  if (error) {
    throw new Error(`could not read the store (network or database): ${error.message}`);
  }
  if (!store?.shop_domain) throw new Error(`store ${storeId} not found`);
  const accessToken = await getShopifyToken(store.shop_domain as string);
  return { shopDomain: store.shop_domain as string, accessToken };
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch image ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
