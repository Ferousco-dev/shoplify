import type { MappedProduct } from "@/lib/hub/shopify-webhook";

/**
 * Change detection.
 *
 * After a product is Completed, a Shopify products/update webhook is compared
 * field-by-field against the stored record. Description + Weight come from the
 * webhook payload; Benefits / Features / Specifications / Materials / Sizing /
 * Dimensions are read from Shopify metafields (fetched on the update). Price,
 * tags, collections, and inventory are ignored per the spec.
 */

export type FieldChange = { field: string; old: string; new: string };

export type Metafield = { namespace: string; key: string; value: string; type?: string };

export type ExistingForChange = {
  description_raw: string | null;
  attributes: Record<string, unknown> | null;
};

// Spec-tracked content fields that live in metafields, matched by key substring.
const METAFIELD_FIELDS: Array<{ label: string; keys: string[] }> = [
  { label: "Benefits", keys: ["benefit"] },
  { label: "Features", keys: ["feature"] },
  { label: "Specifications", keys: ["spec"] },
  { label: "Materials", keys: ["material"] },
  { label: "Sizing", keys: ["sizing", "size"] },
  { label: "Dimensions", keys: ["dimension", "dimen"] },
];

function metafieldValue(metafields: Metafield[], keys: string[]): string {
  // ALL matching keys, joined in a stable order. benefit1..benefit4 all match
  // "benefit"; taking only the first meant an edit to benefit2-4 could never
  // be detected, and pagination order silently chose which one was "first".
  const hits = metafields
    .filter((m) => {
      const k = (m.key ?? "").toLowerCase();
      return keys.some((needle) => k.includes(needle));
    })
    .sort((a, b) => `${a.namespace}.${a.key}`.localeCompare(`${b.namespace}.${b.key}`));
  return hits.map((h) => normalizeText(h.value)).filter(Boolean).join(" | ");
}

function normalizeText(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(s: string, n = 400): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** Grams for a value+unit pair, or null when the unit is unknown. */
function grams(value: number | null | undefined, unit: string | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const u = String(unit ?? "").trim().toLowerCase();
  const factor: Record<string, number> = {
    g: 1, grams: 1, gram: 1,
    kg: 1000, kilograms: 1000, kilogram: 1000,
    oz: 28.3495, ounces: 28.3495,
    lb: 453.592, lbs: 453.592, pounds: 453.592,
  };
  return u in factor ? value * factor[u] : null;
}

export function detectChanges(
  existing: ExistingForChange,
  mapped: MappedProduct,
  newMetafields?: Metafield[],
): FieldChange[] {
  const prevShopify = ((existing.attributes ?? {}).shopify ?? {}) as Record<string, unknown>;

  // BASELINE. For a supplier-sourced product, description_raw is the Amazon/
  // 1688 scrape - the generation SOURCE - while the live Shopify page carries
  // our own generated copy. Comparing the webhook against the scrape flagged a
  // guaranteed phantom "Description changed" on the FIRST webhook after every
  // push. The push records what it actually sent (attributes.pushed_snapshot);
  // when that exists, it is the baseline the merchant's edits are measured from.
  const snapshot = ((existing.attributes ?? {}) as {
    pushed_snapshot?: { description_html?: string };
  }).pushed_snapshot;
  const baselineDescription = snapshot?.description_html ?? existing.description_raw;

  // Weight: the stored value may be in a different unit from the webhook's
  // (GraphQL enrich stores KILOGRAMS; the REST webhook sends the shop unit).
  // Compare in grams when both units are known; only fall back to raw values
  // when a unit is missing.
  const oldG = grams(prevShopify.weight as number | null, prevShopify.weight_unit as string | null);
  const newG = grams(mapped.weight, mapped.weightUnit);
  const weightCheck =
    oldG != null && newG != null
      ? { field: "Weight", old: `${Math.round(oldG)} g`, new: `${Math.round(newG)} g` }
      : {
          field: "Weight",
          old: prevShopify.weight != null ? String(prevShopify.weight) : "",
          new: mapped.weight != null ? String(mapped.weight) : "",
        };

  const checks: FieldChange[] = [
    {
      field: "Description",
      old: normalizeText(baselineDescription),
      new: normalizeText(mapped.descriptionHtml),
    },
    weightCheck,
  ];

  // Metafield-based content fields (only when a fresh fetch is supplied).
  if (newMetafields) {
    const oldMetafields = (prevShopify.metafields as Metafield[] | undefined) ?? [];
    for (const f of METAFIELD_FIELDS) {
      checks.push({
        field: f.label,
        old: metafieldValue(oldMetafields, f.keys),
        new: metafieldValue(newMetafields, f.keys),
      });
    }
  }

  return checks
    .filter((c) => c.old !== c.new && (c.old || c.new))
    .map((c) => ({ field: c.field, old: clip(c.old), new: clip(c.new) }));
}
