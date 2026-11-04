import { setMetafields, ensureMetafieldDefinition, shopifyGql } from "@/lib/shopify";
import { ALIVIO_SLOTS, jobSlotKey, slotFor, type SlotSpec } from "@/lib/hub/slots";
import {
  METAFIELD_NAMESPACE,
  METAFIELD_PREFIX,
  LEGACY_METAFIELD_NAMESPACE,
  mirrorLegacyNamespace,
} from "@/lib/hub/spec";

/**
 * Pin each generated image to the product-page section that should show it.
 *
 * THE PROBLEM. The gallery is ordered — slot 01 is the front, slot 13 is the
 * founder — but a product page is not a gallery. Sections want a NAMED image:
 * the founder block wants the founder shot, the "loved by spoonies" block
 * wants slot 20, and neither wants "whatever happens to be thirteenth". Until
 * now the only thing connecting the two was gallery position, so a section
 * could only be pointed at an index, and any change to the set moved it.
 *
 * TWO WAYS TO DO THIS, and we ship both because they fail differently.
 *
 *  1. FILENAME. Every image already reaches Shopify as {sku}_{NN}_{slot} —
 *     B0BG6N7W91_13_founder.jpg — because attachProductImageBytes stages the
 *     bytes rather than handing over a URL. A theme can therefore find a shot
 *     by name in Liquid, with no data beyond what is already on the store:
 *
 *       {%- for m in product.media -%}
 *         {%- if m.preview_image.src contains '_13_founder' -%} ... {%- endif -%}
 *       {%- endfor -%}
 *
 *     Costs nothing and needs no metafields. It needs theme CODE, it is a
 *     substring match, and it breaks silently the day a filename changes.
 *
 *  2. A METAFIELD PER SLOT, which is what this file adds. Each slot gets a
 *     file_reference metafield holding that image's media id, so the theme
 *     editor offers it under "Connect dynamic source" on any image setting.
 *     The merchant points a section at "Founder" by clicking it. NO THEME CODE
 *     AND NO THEME ACCESS — which matters here, because write_themes is the
 *     one permission this store has never granted.
 *
 * Verified end to end against the live store before this was written: a
 * file_reference metafield accepts a product-media id (not only a Content >
 * Files id, which is what the documentation implies), and it resolves back to
 * the image with its url, dimensions and alt text intact.
 *
 * WHY NOT COPY THE IMAGE INTO Content > Files. It would work, and it doubles
 * storage and gives every shot two ids that can drift apart. The product's own
 * media is already the right object; it just needed a name to be reached by.
 */

/** `hands-pink` → `custom.alivio_img_hands_pink`. */
export function imageSlotKey(slot: string): string {
  return `${METAFIELD_PREFIX}img_${slot.replace(/-/g, "_")}`;
}

/** Human label for the theme editor's dynamic-source list. */
function slotLabel(s: SlotSpec): string {
  const words = s.slot
    .split("-")
    // "ugc" is an initialism and reads as a typo title-cased.
    .map((w) => (w === "ugc" ? "UGC" : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
  return `Image ${String(s.nn).padStart(2, "0")}: ${words}`;
}

export type ImageSlotDefinition = {
  nn: number;
  slot: string;
  name: string;
  namespace: string;
  key: string;
};

/**
 * One definition per slot, in gallery order.
 *
 * Named "Image 13: Founder" rather than "Founder" so the theme editor's list
 * sorts the way the spec numbers them. That list is long and unsorted
 * otherwise, and picking the right one out of twenty-four look-alike names is
 * exactly where a person makes a mistake.
 */
export const IMAGE_SLOT_DEFINITIONS: ImageSlotDefinition[] = ALIVIO_SLOTS.map((s) => ({
  nn: s.nn,
  slot: s.slot,
  name: slotLabel(s),
  namespace: METAFIELD_NAMESPACE,
  key: imageSlotKey(s.slot),
}));

const LIST_DEFINITIONS = `query hubSlotDefinitions {
  metafieldDefinitions(ownerType: PRODUCT, first: 250) { nodes { namespace key } }
}`;

/**
 * Create the 24 slot definitions on a store. Idempotent, and cheap to re-run.
 *
 * Until this has run the metafields are still written and Liquid can still
 * read them, but the theme editor will not OFFER them under "Connect dynamic
 * source" — that list is built from definitions, and point-and-click binding
 * is the whole reason for the feature.
 *
 * Lists first and creates only what is missing, so the steady state is one
 * cheap query rather than 24 create calls that all come back TAKEN. That is
 * what makes it safe to call on every push: a store that has never been set up
 * gets the definitions on its first completed product, with no manual step to
 * forget.
 */
export async function ensureImageSlotDefinitions(creds: {
  shopDomain: string;
  accessToken: string;
}): Promise<{ created: string[]; existing: string[]; errors: string[] }> {
  const created: string[] = [];
  const existing: string[] = [];
  const errors: string[] = [];

  let present = new Set<string>();
  try {
    const d = await shopifyGql<{
      metafieldDefinitions: { nodes: Array<{ namespace: string; key: string }> };
    }>(creds, LIST_DEFINITIONS);
    present = new Set(d.metafieldDefinitions.nodes.map((n) => `${n.namespace}.${n.key}`));
  } catch {
    // Could not list: fall through and attempt every create. TAKEN is handled
    // as success, so the worst case is 24 wasted calls, not a wrong result.
  }

  const missing = IMAGE_SLOT_DEFINITIONS.filter((d) => !present.has(`${d.namespace}.${d.key}`));
  existing.push(
    ...IMAGE_SLOT_DEFINITIONS.filter((d) => present.has(`${d.namespace}.${d.key}`)).map((d) => d.key),
  );
  if (!missing.length) return { created, existing, errors };

  for (const d of missing) {
    const res = await ensureMetafieldDefinition(creds, {
      name: d.name,
      namespace: d.namespace,
      key: d.key,
      type: "file_reference",
      description:
        `The generated "${d.slot}" shot (gallery position ${d.nn}). ` +
        `Bind a section's image setting to this to always show that shot, whatever order the gallery is in.`,
      ownerType: "PRODUCT",
      // Images only. Without this the picker also offers videos and PDFs for a
      // setting that can only render an image.
      validations: [{ name: "file_type_options", value: JSON.stringify(["Image"]) }],
    });
    if (res.error) errors.push(`${d.key}: ${res.error}`);
    else if (res.created) created.push(d.key);
    else existing.push(d.key);
  }

  return { created, existing, errors };
}

/** A pushed job, reduced to what the slot mapping needs. */
export type PushedJob = {
  module: string | null;
  colour_variant: string | null;
  shopify_media_id: string | null;
  version?: number | null;
};

/**
 * Build the slot metafields for one product's pushed images.
 *
 * KEEPS THE LATEST VERSION PER SLOT. A regenerated shot leaves the old media
 * attached to the product (deleting it would break any section already bound
 * to it mid-edit), so both versions come back from the database and the
 * newer one has to win. Keying on jobSlotKey rather than module is what keeps
 * the three hands colours apart — they share a shot id and differ only by
 * colour variant, and keying on module alone collapses them into one.
 */
export function buildImageSlotMetafields(
  jobs: PushedJob[],
): Array<{ namespace: string; key: string; type: string; value: string }> {
  const latest = new Map<string, PushedJob>();

  for (const j of jobs) {
    if (!j.shopify_media_id) continue;
    // Only an image media id can go in a file_reference constrained to images;
    // the video slot would be rejected and fail the whole batch.
    if (!j.shopify_media_id.includes("/MediaImage/")) continue;
    if (!slotFor(j.module, j.colour_variant)) continue;

    const key = jobSlotKey(j);
    const prev = latest.get(key);
    if (!prev || (j.version ?? 1) >= (prev.version ?? 1)) latest.set(key, j);
  }

  const out: Array<{ namespace: string; key: string; type: string; value: string }> = [];
  for (const j of latest.values()) {
    const slot = slotFor(j.module, j.colour_variant);
    if (!slot) continue;
    out.push({
      namespace: METAFIELD_NAMESPACE,
      key: imageSlotKey(slot.slot),
      type: "file_reference",
      value: j.shopify_media_id as string,
    });
    // Same mirror the copy fields use, for a theme that reads the old
    // namespace in Liquid rather than binding in the editor.
    if (mirrorLegacyNamespace()) {
      out.push({
        namespace: LEGACY_METAFIELD_NAMESPACE,
        key: `img_${slot.slot.replace(/-/g, "_")}`,
        type: "file_reference",
        value: j.shopify_media_id as string,
      });
    }
  }

  return out;
}

/**
 * Write the slot metafields for a product.
 *
 * NEVER THROWS. This runs at the end of a push that has already succeeded:
 * every image is on Shopify and the gallery is correct. A failure here costs
 * the point-and-click binding, not the images, and taking the whole push down
 * over it would turn a cosmetic problem into a lost run.
 */
export async function writeImageSlotMetafields(
  creds: { shopDomain: string; accessToken: string },
  shopifyProductId: string,
  jobs: PushedJob[],
): Promise<{ written: number; errors: string[] }> {
  const metafields = buildImageSlotMetafields(jobs);
  if (!metafields.length) return { written: 0, errors: [] };
  try {
    return await setMetafields(creds, shopifyProductId, metafields);
  } catch (e) {
    return { written: 0, errors: [(e as Error).message.slice(0, 200)] };
  }
}
