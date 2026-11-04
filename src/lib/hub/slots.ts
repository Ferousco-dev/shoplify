import { getShot, type ShotSpec } from "@/lib/hub/shots";

/**
 * The spec's 25 image slots, and how our generated shots map onto them.
 *
 * The spec names every image by slot, and the filename convention depends on it:
 *
 *     {sku}_{NN}_{slot}.{ext}      ALV-TEC-001_04_hands-pink.jpg
 *
 * NN sets the position in Shopify rather than the upload order, so a re-run
 * cannot scramble the gallery — which is the whole point of numbering them.
 *
 * Our generator grew its own vocabulary (angle_front, feat_stats, life_4block)
 * before the spec existed, so nothing lined up. This file is the bridge, and it
 * is deliberately the ONLY place the two vocabularies meet.
 *
 * THREE THINGS TO KNOW, all flagged for the client rather than decided here:
 *
 *  1. `human_hands` is ONE shot in our set and THREE slots in the spec
 *     (hands-pink / hands-blue / hands-lilac). It is mapped by colour variant,
 *     so the enqueue must fan it out into three jobs — see HANDS_VARIANTS.
 *  2. All 25 slots have a shot. `hero_float`, `human_founder_blue`,
 *     `life_ugc_title` and `life_ugc3` were built for the four that did not,
 *     and `detail_inclusions` came back off the retired list for whats-included.
 *  3. The slot NAMES are the contract, not the spec's example pictures. Those
 *     happen to show a TENS unit; the pipeline runs the whole catalogue, so a
 *     slot means what its name means and each recipe adapts to the product.
 *     Only `video_ugc` sits outside the 25, and it is paused.
 */

export type SlotSpec = {
  /**
   * Position in the Shopify gallery, 1-25. Zero-padded in filenames, and the
   * ONLY thing that decides carousel order — thumbnail one is nn 1. Renumbering
   * this array reorders the carousel on the next push and nothing else.
   */
  nn: number;
  /** The spec's slot name, used verbatim in the filename. */
  slot: string;
  /** Our shot id, or null when nothing generates this slot yet. */
  shotId: string | null;
  /**
   * For a shot that produces several slots, which colour variant this slot is.
   * Matches hub_generation_jobs.colour_variant.
   */
  colourVariant?: string;
  /** Anything the client needs to confirm or that is not a clean rename. */
  note?: string;
};

export const ALIVIO_SLOTS: SlotSpec[] = [
  // ── The first seven are the carousel. Order is the client's, 11 Sep. ──
  //
  // A shopper sees roughly the first five thumbnails without scrolling, so the
  // set is front-loaded: what it is (01), what it does for you (02), what you
  // actually get (03), a human holding it (04), and proof other spoonies use
  // it (05). The studio angles that used to sit at 02-04 are still there, just
  // moved down to 08-10 where a shopper who wants them will go looking.
  { nn: 1, slot: "front", shotId: "angle_front" },
  { nn: 2, slot: "benefits", shotId: "feat_benefits" },
  {
    nn: 3,
    slot: "whats-included",
    shotId: "detail_inclusions",
    note: "Restored. This shot was retired when the slot list had no home for it; the client's order puts it third, so it generates again.",
  },
  { nn: 4, slot: "hands-pink", shotId: "human_hands", colourVariant: "blush_bloom" },
  { nn: 5, slot: "loved-by-spoonies", shotId: "human_reviews" },
  { nn: 6, slot: "stats", shotId: "feat_stats" },
  { nn: 7, slot: "three-focus", shotId: "life_3block" },

  // ── Studio angles and details ──
  {
    nn: 8,
    slot: "angle-left",
    shotId: "angle_left",
    note: "Our recipe is a true side profile (rotated 90°); the spec's example is a three-quarter left. Recipe needs adjusting to match.",
  },
  { nn: 9, slot: "angle-right", shotId: "angle_right" },
  { nn: 10, slot: "back", shotId: "angle_back" },
  { nn: 11, slot: "detail-1", shotId: "detail_1" },
  { nn: 12, slot: "detail-2", shotId: "detail_2" },
  { nn: 13, slot: "detail-3", shotId: "detail_3" },
  {
    nn: 14,
    slot: "flatlay",
    shotId: "human_flatlay",
    note: "Mapped by NAME. The spec's example happens to show a TENS unit with its pads and leads, but the example is one product, not the definition — a flatlay of a one-piece product is still a flatlay. The recipe includes accessories when the product has them and shows it alone when it does not, so the slot works for the whole catalogue.",
  },

  // ── Lifestyle, remaining hands colours, and the founder/UGC tail ──
  { nn: 15, slot: "quadrants", shotId: "life_4block" },
  { nn: 16, slot: "hero-float", shotId: "hero_float" },
  { nn: 17, slot: "hands-blue", shotId: "human_hands", colourVariant: "cloud_blue" },
  { nn: 18, slot: "hands-lilac", shotId: "human_hands", colourVariant: "lavender_haze" },
  { nn: 19, slot: "headline", shotId: "feat_statement", note: "Now uses the client's sheet row 21 (flat oat/cream #FCF6E8 background, three-line headline, product bottom-anchored). It used to be a pink-to-lavender gradient recipe." },
  { nn: 20, slot: "founder", shotId: "human_founder" },
  { nn: 21, slot: "founder-blue", shotId: "human_founder_blue" },
  { nn: 22, slot: "ugc-title", shotId: "life_ugc_title" },
  { nn: 23, slot: "ugc-1", shotId: "life_ugc1" },
  { nn: 24, slot: "ugc-2", shotId: "life_ugc2" },
  { nn: 25, slot: "ugc-3", shotId: "life_ugc3" },
];

/**
 * Shots we generate that have no slot in the spec's 25.
 *
 * `feat_features` used to live here and has been retired: the spec's slots are
 * the contract, and a shot outside them is generation cost that nothing on the
 * product page consumes. `detail_inclusions` was retired the same way and has
 * been brought back, because the client's order gives it slot 03.
 */
export const UNMAPPED_SHOTS: Array<{ shotId: string; why: string }> = [
  { shotId: "video_ugc", why: "Video, not one of the 25 image slots. Currently paused at the client's request." },
];

const BY_SHOT = new Map<string, SlotSpec[]>();
for (const s of ALIVIO_SLOTS) {
  if (!s.shotId) continue;
  const list = BY_SHOT.get(s.shotId) ?? [];
  list.push(s);
  BY_SHOT.set(s.shotId, list);
}

/**
 * Resolve the slot for a generated job.
 *
 * `colourVariant` only matters for a shot that fans out to several slots
 * (human_hands → hands-pink / hands-blue / hands-lilac).
 *
 * AN UNRECOGNISED VARIANT GETS NO SLOT. This used to fall back to the first
 * slot on the theory that a wrong-but-stable position beats none. It does not:
 * when the blue variant was renamed, the old job's variant stopped resolving,
 * it silently took slot 09, and the product went to Shopify with TWO images
 * called hands-pink and only 23 real slots filled. An unslotted job is obvious
 * and harmless; one masquerading as another slot is neither.
 */
export function slotFor(
  shotId: string | null | undefined,
  colourVariant?: string | null,
): SlotSpec | undefined {
  if (!shotId) return undefined;
  const candidates = BY_SHOT.get(shotId);
  if (!candidates?.length) return undefined;
  if (candidates.length === 1) return candidates[0];
  return candidates.find((c) => c.colourVariant === colourVariant);
}

/**
 * The colour variants a shot must be generated in, one job per slot it fills.
 *
 * `human_hands` fills THREE slots (hands-pink / hands-blue / hands-lilac), so
 * enqueueing it once produces one image for three positions. Every other shot
 * fills exactly one slot and needs no variant.
 */
export function variantsForShot(shotId: string): Array<string | null> {
  const slots = BY_SHOT.get(shotId);
  if (!slots || slots.length < 2) return [null];
  return slots.map((s) => s.colourVariant ?? null);
}

/**
 * The identity of a generated image for dedupe: which SLOT it fills.
 *
 * Keying on `module` alone collapses the three hands images into one, because
 * they share a shot id and differ only by colour variant. Anything that keeps
 * "the latest image per shot" must key on this instead.
 */
export function jobSlotKey(job: { module: unknown; colour_variant?: unknown }): string {
  const shotId = String(job.module ?? "");
  const variants = variantsForShot(shotId);
  if (variants.length < 2) return shotId;
  return `${shotId}::${String(job.colour_variant ?? "")}`;
}

/** Slots with nothing generating them yet. */
export function missingSlots(): SlotSpec[] {
  return ALIVIO_SLOTS.filter((s) => !s.shotId);
}

/** Every shot in the catalogue that no slot claims. */
export function unmappedShots(shots: ShotSpec[]): ShotSpec[] {
  return shots.filter((s) => !BY_SHOT.has(s.id));
}

/** True when the shot id exists in the catalogue (guards typos in the map). */
export function slotShotExists(s: SlotSpec): boolean {
  return !s.shotId || !!getShot(s.shotId);
}

/**
 * Build the spec's image filename: {sku}_{NN}_{slot}.{ext}
 *
 *     ALV-TEC-001_04_hands-pink.jpg
 *
 * NN is what sets the gallery position in Shopify, so it must come from the
 * slot map and never from upload order — that is what stops a re-run
 * scrambling the gallery.
 *
 * Until a SKU exists the spec says to use the record id and rename on
 * assignment, so `sku` falls back to the product id. A shot with no slot (an
 * extra, or the paused video) keeps a stable descriptive name instead of being
 * given a position it does not own.
 */
export function slotBaseName(opts: {
  sku: string | null | undefined;
  productId: string;
  shotId: string | null | undefined;
  colourVariant?: string | null;
  /** Disambiguates regenerated versions of the same slot. */
  version?: number | null;
  jobId?: string | null;
}): string {
  const sku = (opts.sku || opts.productId || "no-sku").replace(/[^a-zA-Z0-9._-]/g, "_");
  const slot = slotFor(opts.shotId, opts.colourVariant);

  if (!slot) {
    // No slot in the spec's 25 — an extra shot or the paused video. Keep it out
    // of the numbered sequence rather than inventing a position for it.
    const name = (opts.shotId || "shot").replace(/[^a-zA-Z0-9._-]/g, "-");
    const suffix = opts.jobId ? `-${opts.jobId.slice(0, 8)}` : "";
    return `${sku}_xx_${name}${suffix}`;
  }

  const nn = String(slot.nn).padStart(2, "0");
  // A regenerated slot must not silently overwrite the copy already pushed, so
  // v2+ carries its version. v1 keeps the clean spec filename.
  const v = opts.version && opts.version > 1 ? `-v${opts.version}` : "";
  return `${sku}_${nn}_${slot.slot}${v}`;
}

/** slotBaseName plus an extension. */
export function slotFilename(opts: Parameters<typeof slotBaseName>[0] & { ext: string }): string {
  return `${slotBaseName(opts)}.${opts.ext.replace(/^\./, "")}`;
}
