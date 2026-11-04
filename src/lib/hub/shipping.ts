import { getSupplierData } from "@/lib/hub/shot-prompt";

/**
 * Section 6b: the facts that decide shipping rates.
 *
 * The client needs product weight, box dimensions, supplier shipping cost and
 * country of origin at product creation, because those drive rate bands. Adding
 * it now is much cheaper than backfilling across the catalogue later.
 *
 * WHAT THE SCRAPE ACTUALLY GIVES US, checked against a real product:
 *
 *   weight            YES, from the Amazon "Item Weight" attribute
 *   item dimensions   YES, from "Item Dimensions L x W x H"
 *   box dimensions    NO. Item dimensions are the product, not the carton it
 *                     ships in, and for anything compressible (a mat, a
 *                     cushion) they are wildly different.
 *   shipping cost     NO. Not present in Amazon data at all. It is a 1688
 *                     logistics field, and 1688 data is absent on
 *                     Amazon-sourced products.
 *   origin            NO. Not present in either source.
 *
 * So this module captures what exists, marks what is missing, and makes the gap
 * visible at creation rather than at pricing. It deliberately does NOT infer a
 * shipping box from item dimensions: a guessed carton size produces a wrong
 * rate band, which is worse than a blank field somebody has to fill.
 */

export type ShippingSource = "supplier" | "manual" | "missing";

export type ShippingFact<T> = {
  value: T | null;
  source: ShippingSource;
  /** Where it came from, for a human checking a suspicious number. */
  note?: string;
};

export type ShippingFacts = {
  /** Grams. */
  weight: ShippingFact<number>;
  /** The product's own size, cm. Not the carton. */
  itemDimensionsCm: ShippingFact<{ length: number; width: number; height: number }>;
  /** The carton it ships in, cm. Never inferred from the item. */
  boxDimensionsCm: ShippingFact<{ length: number; width: number; height: number }>;
  /** What the supplier charges to ship it, as written (currency included). */
  supplierShippingCost: ShippingFact<string>;
  /** Country of origin. */
  origin: ShippingFact<string>;
  /** Field names still needing a person. Empty when the product is ready to band. */
  missing: string[];
};

type ProductArg = {
  title?: string | null;
  sku?: string | null;
  attributes?: Record<string, unknown> | null;
};

/** Manual entries live here, alongside the scraped data they complete. */
function manual(product: ProductArg): Record<string, unknown> {
  const a = (product.attributes ?? {}) as { shipping?: Record<string, unknown> };
  return a.shipping ?? {};
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function dims(v: unknown): { length: number; width: number; height: number } | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  const l = num(d.length ?? d.length_cm);
  const w = num(d.width ?? d.width_cm);
  const h = num(d.height ?? d.height_cm);
  return l && w && h ? { length: l, width: w, height: h } : null;
}

/**
 * Resolve every shipping fact for a product, preferring a manual entry over the
 * scrape (a person who measured the carton beats anything inferred).
 */
export function shippingFacts(product: ProductArg): ShippingFacts {
  const supplier = getSupplierData(product);
  const m = manual(product);
  const missing: string[] = [];

  const weightManual = num(m.weight_g);
  const weightScraped = num(supplier?.dimensions?.weight_g);
  const weight: ShippingFact<number> = weightManual
    ? { value: weightManual, source: "manual" }
    : weightScraped
      ? { value: weightScraped, source: "supplier", note: "from the supplier listing's item weight" }
      : { value: null, source: "missing" };
  if (!weight.value) missing.push("weight");

  const itemManual = dims(m.item_dimensions_cm);
  const itemScraped = dims(supplier?.dimensions);
  const itemDimensionsCm: ShippingFact<{ length: number; width: number; height: number }> = itemManual
    ? { value: itemManual, source: "manual" }
    : itemScraped
      ? { value: itemScraped, source: "supplier", note: "the product's own size, not the carton" }
      : { value: null, source: "missing" };
  if (!itemDimensionsCm.value) missing.push("item dimensions");

  // NEVER inferred from the item. A mat that ships rolled, or a cushion that
  // ships compressed, has a carton nothing like its unpacked size, and a
  // guessed box produces a wrong rate band.
  const boxManual = dims(m.box_dimensions_cm);
  const boxDimensionsCm: ShippingFact<{ length: number; width: number; height: number }> = boxManual
    ? { value: boxManual, source: "manual" }
    : { value: null, source: "missing", note: "not in either supplier feed; measure the carton" };
  if (!boxDimensionsCm.value) missing.push("box dimensions");

  const costManual = typeof m.supplier_shipping_cost === "string" ? m.supplier_shipping_cost.trim() : "";
  const supplierShippingCost: ShippingFact<string> = costManual
    ? { value: costManual, source: "manual" }
    : { value: null, source: "missing", note: "a 1688 logistics field, absent on Amazon-sourced products" };
  if (!supplierShippingCost.value) missing.push("supplier shipping cost");

  const originManual = typeof m.origin === "string" ? m.origin.trim() : "";
  const originScraped = supplierAttribute(product, ["country of origin", "origin"]);
  const origin: ShippingFact<string> = originManual
    ? { value: originManual, source: "manual" }
    : originScraped
      ? { value: originScraped, source: "supplier" }
      : { value: null, source: "missing", note: "not published by either source" };
  if (!origin.value) missing.push("origin");

  return { weight, itemDimensionsCm, boxDimensionsCm, supplierShippingCost, origin, missing };
}

/** Look up a labelled attribute from the supplier listing, case-insensitively. */
function supplierAttribute(product: ProductArg, names: string[]): string | null {
  const attrs = (product.attributes ?? {}) as {
    supplier?: { amazon?: { attributes?: Array<{ key?: string; value?: string }> } };
  };
  const rows = attrs.supplier?.amazon?.attributes ?? [];
  for (const r of rows) {
    const k = (r.key ?? "").toLowerCase().trim();
    if (names.some((n) => k === n || k.includes(n))) {
      const v = (r.value ?? "").trim();
      if (v) return v;
    }
  }
  return null;
}

/** True when a product has everything needed to price and band it. */
export function canBandShipping(f: ShippingFacts): boolean {
  return f.missing.length === 0;
}

/** One line per fact, for a report or a log. */
export function formatShipping(f: ShippingFacts): string {
  const line = (label: string, fact: ShippingFact<unknown>, fmt: (v: never) => string) =>
    `  ${label.padEnd(22)} ${
      fact.value == null ? "MISSING" : fmt(fact.value as never)
    }${fact.value == null ? "" : `  (${fact.source})`}${fact.note ? `  ${fact.note}` : ""}`;
  const d = (v: { length: number; width: number; height: number }) => `${v.length} x ${v.width} x ${v.height} cm`;
  return [
    line("weight", f.weight, (v: number) => `${v} g`),
    line("item dimensions", f.itemDimensionsCm, d),
    line("box dimensions", f.boxDimensionsCm, d),
    line("supplier shipping", f.supplierShippingCost, (v: string) => v),
    line("origin", f.origin, (v: string) => v),
  ].join("\n");
}
