import { supabaseAdmin } from "@/lib/supabase-admin";
import { scrapeUrl, type ScrapedProduct } from "@/lib/scrape";
import {
  fetchAmazonViaApify,
  fetch1688ViaApify,
  withRetry,
  type AmazonProduct,
  type Alibaba1688Product,
} from "@/lib/apify";
import { claudeJson } from "@/lib/claude";
import {
  parse1688Specs,
  amazonDimensions,
  mapSpecPairs,
  dimensionsFromText,
  summariseDimensions,
  type SupplierDimensions,
} from "@/lib/hub/supplier-parse";
import type { HubStatus } from "@/lib/hub/constants";

/**
 * Supplier-URL ingest for the Product.
 *
 * Product data comes from two suppliers:
 *   - 1688  → product images, dimensions, and SKU (authoritative for these)
 *   - Amazon → customer-facing copy (title, bullets, features, brand, specs),
 *              pulled with a dedicated Amazon actor and cleaned by Claude.
 *
 * The operator pastes a 1688 URL + an Amazon URL. We scrape both, merge into a
 * single `products` row keyed by the 1688 SKU, and store everything under
 * `attributes.supplier`.
 */

export type SupplierIngestInput = {
  storeId: string;
  url1688?: string;
  urlAmazon?: string;
  /**
   * Any OTHER supplier product URL — AliExpress, Alibaba, a non-China supplier,
   * or a custom store. Scraped with the general headless crawler (title,
   * description, images, price, JSON-LD attributes). Used as a fallback/extra
   * source when the product doesn't come from 1688 or Amazon.
   */
  urlSupplier?: string;
};

export type CleanCopy = {
  title: string;
  brand?: string;
  benefits: string[];
  features: string[];
  description: string;
  specifications: string;
};

export type IngestPreview = {
  sku: string;
  title: string | null;
  images: string[];
  imagesSource: "1688" | "amazon" | "1688+amazon" | "general" | "none";
  videoUrl: string | null;
  colours: string[];
  dimensions: SupplierDimensions;
  dimensionsSource: "1688" | "amazon" | "general" | "none";
  copy: CleanCopy | null;
  attributes: Record<string, string>;
  sources: {
    alibaba1688?: { url: string; imageCount: number; error?: string };
    amazon?: { url: string; featureCount: number; error?: string };
    general?: { url: string; imageCount: number; error?: string };
  };
  /** Per-source availability: ok | unavailable (off the shelf/sold out) | empty | failed. */
  availability?: Record<string, "ok" | "unavailable" | "empty" | "failed">;
};

export type SupplierIngestResult = {
  productId: string;
  preview: IngestPreview;
};

/** 1688 offer id from the URL → the SKU. */
function offerIdFrom1688(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/offer\/(\d{6,})\.html/) || url.match(/\/(\d{9,})\.html/);
  return m ? m[1] : null;
}
function asinFromAmazon(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
  return m ? m[1].toUpperCase() : null;
}
function slugSku(title?: string | null): string {
  const base = (title ?? "product")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${base || "product"}-${Date.now().toString(36)}`;
}

type SupplierRecord = {
  sku?: string;
  article_no?: string | null;
  images?: string[];
  images1688?: string[];
  imagesAmazon?: string[];
  imagesSource?: string;
  videoUrl?: string | null;
  colours?: string[];
  dimensions?: SupplierDimensions;
  dimensionsSource?: string;
  attributes?: Record<string, string>;
  copy?: CleanCopy | null;
  alibaba1688?: unknown;
  amazon?: unknown;
};

/**
 * Merge a fresh scrape over the previously stored one, preferring the stronger
 * value per field. Scraping 1688/Amazon is flaky, so a re-ingest that comes
 * back thin must never wipe good prior images / 1688 dimensions.
 */
function mergeSupplier(
  oldS: SupplierRecord | undefined,
  newS: SupplierRecord
): SupplierRecord {
  if (!oldS) return newS;
  const newHasImgs = (newS.images?.length ?? 0) > 0;
  const keepOldDims =
    newS.dimensionsSource !== "1688" && oldS.dimensionsSource === "1688";
  return {
    sku: newS.sku || oldS.sku,
    article_no: newS.article_no ?? oldS.article_no ?? null,
    images: newHasImgs ? newS.images : oldS.images,
    images1688: newS.images1688?.length ? newS.images1688 : oldS.images1688,
    imagesAmazon: newS.imagesAmazon?.length
      ? newS.imagesAmazon
      : oldS.imagesAmazon,
    imagesSource: newHasImgs ? newS.imagesSource : oldS.imagesSource,
    videoUrl: newS.videoUrl || oldS.videoUrl || null,
    colours: newS.colours?.length ? newS.colours : oldS.colours,
    dimensions: keepOldDims ? oldS.dimensions : newS.dimensions,
    dimensionsSource: keepOldDims
      ? oldS.dimensionsSource
      : newS.dimensionsSource,
    attributes: { ...(oldS.attributes ?? {}), ...(newS.attributes ?? {}) },
    copy: newS.copy ?? oldS.copy ?? null,
    alibaba1688: newS.alibaba1688 ?? oldS.alibaba1688,
    amazon: newS.amazon ?? oldS.amazon,
  };
}

/**
 * Scrape a generic URL (1688 dimension table / other supplier) with a generous
 * timeout; never throws. `retries` wraps the crawl in withRetry — the Apify
 * crawler intermittently returns an empty dataset for 1688 (the spec table
 * doesn't render in time), and a fresh run usually succeeds, so the
 * spec-critical 1688 crawl retries where a one-off supplier crawl doesn't.
 */
async function safeScrape(
  url?: string,
  opts: { retries?: number; label?: string; timeoutMs?: number } = {}
): Promise<ScrapedProduct | { error: string } | null> {
  if (!url) return null;
  if (!/^https?:\/\//.test(url)) return { error: "Not a valid http(s) URL" };
  const timeoutMs = opts.timeoutMs ?? 170_000;
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await scrapeUrl(url, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return opts.retries && opts.retries > 1
      ? await withRetry(attempt, opts.retries, opts.label ?? "scrape")
      : await attempt();
  } catch (e) {
    return { error: (e as Error).message };
  }
}

async function safeAmazon(
  url?: string
): Promise<AmazonProduct | { error: string } | null> {
  if (!url) return null;
  if (!/^https?:\/\//.test(url)) return { error: "Not a valid http(s) URL" };
  try {
    return await withRetry(() => fetchAmazonViaApify(url), 3, "amazon");
  } catch (e) {
    return { error: (e as Error).message };
  }
}

async function safe1688(
  offerId?: string | null
): Promise<Alibaba1688Product | { error: string } | null> {
  if (!offerId) return null;
  try {
    // The 1688 actor intermittently returns an empty dataset — retry.
    return await withRetry(() => fetch1688ViaApify(offerId), 3, "1688");
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Clean the raw Amazon fields into concise, brand-safe structured copy. */
async function cleanAmazonCopy(a: AmazonProduct): Promise<CleanCopy | null> {
  if (!a.title && a.features.length === 0) return null;
  const specs = a.attributes.map((x) => `${x.key}: ${x.value}`).join("\n");
  try {
    const out = await claudeJson<CleanCopy>({
      system:
        "You clean raw marketplace product data into concise, professional e-commerce copy. " +
        "Return STRICT JSON only. Keep facts accurate; do not invent specs. Remove SEO keyword-stuffing " +
        "and ALL-CAPS hype. benefits = short customer-outcome phrases; features = concrete product features.",
      prompt:
        `Clean this Amazon product into JSON with keys: title (concise, <=90 chars), brand, ` +
        `benefits (string[], 3-5), features (string[], 3-6), description (2-3 sentences), ` +
        `specifications (one per line "Label: value").\n\n` +
        `TITLE: ${a.title ?? ""}\nBRAND: ${a.brand ?? ""}\n` +
        `BULLETS:\n${a.features.map((f) => `- ${f}`).join("\n")}\n\n` +
        `SPECS:\n${specs}\n\nDESCRIPTION:\n${a.description ?? ""}`,
      maxTokens: 1500,
    });
    return {
      title: out.title || a.title || "",
      brand: out.brand || a.brand,
      benefits: Array.isArray(out.benefits) ? out.benefits : [],
      features: Array.isArray(out.features) ? out.features : [],
      description: out.description || "",
      specifications: out.specifications || specs,
    };
  } catch {
    // Claude failed — fall back to the raw Amazon fields.
    return {
      title: a.title || "",
      brand: a.brand,
      benefits: [],
      features: a.features.slice(0, 6),
      description: a.description || "",
      specifications: specs,
    };
  }
}

export async function ingestSupplierProduct(
  input: SupplierIngestInput
): Promise<SupplierIngestResult> {
  const { storeId, url1688, urlAmazon, urlSupplier } = input;
  if (!url1688 && !urlAmazon && !urlSupplier)
    throw new Error("Provide at least a 1688, Amazon, or supplier URL");

  const offerId = offerIdFrom1688(url1688);

  // Parallel sources: 1688 actor (images/variants/video), 1688 content crawl
  // (dimension table), Amazon actor (copy), and a GENERAL crawl of any other
  // supplier URL (AliExpress / Alibaba / custom) via the same headless crawler.
  const [rCrawl, r1688, rAmazon, rGeneral] = await Promise.all([
    // 1688 dimension crawl is spec-critical and flaky → retry (bounded timeout
    // per attempt so two tries stay inside the route's 300s budget).
    safeScrape(url1688, { retries: 2, label: "1688-crawl", timeoutMs: 120_000 }),
    safe1688(offerId),
    safeAmazon(urlAmazon),
    safeScrape(urlSupplier),
  ]);

  let crawl =
    rCrawl && !("error" in rCrawl) ? (rCrawl as ScrapedProduct) : null;
  let alibaba =
    r1688 && !("error" in r1688) ? (r1688 as Alibaba1688Product) : null;
  let amazon =
    rAmazon && !("error" in rAmazon) ? (rAmazon as AmazonProduct) : null;
  const general =
    rGeneral && !("error" in rGeneral) ? (rGeneral as ScrapedProduct) : null;

  // OFF-THE-SHELF detection (client rule): a listing that is removed / sold out
  // must NOT poison the merge — treat it as unavailable and FALL BACK to the
  // other marketplace links (1688 → Amazon → AliExpress/Alibaba/custom).
  const offShelf = (txt: string) =>
    /(下架|已下架|失效|商品不存在|off\s*the\s*shelf|no longer available|currently unavailable|sold\s*out|page not found|does not exist|listing.*(removed|ended))/i.test(txt);
  const availability: Record<string, "ok" | "unavailable" | "empty" | "failed"> = {};
  if (url1688) {
    const text1688 = `${alibaba?.title ?? ""} ${crawl?.title ?? ""} ${crawl?.rawText?.slice(0, 2000) ?? ""}`;
    if (alibaba && (alibaba.images.length === 0 || offShelf(text1688))) {
      availability["1688"] = "unavailable";
      alibaba = null; // fall back to the other sources
      if (crawl && offShelf(text1688)) crawl = null;
    } else availability["1688"] = alibaba ? "ok" : "failed";
  }
  if (urlAmazon) {
    const textAmz = `${amazon?.title ?? ""} ${amazon?.description ?? ""}`;
    if (amazon && (offShelf(textAmz) || (!amazon.title && amazon.images.length === 0))) {
      availability["amazon"] = "unavailable";
      amazon = null;
    } else availability["amazon"] = amazon ? "ok" : "failed";
  }
  if (urlSupplier) availability["general"] = general ? (general.images.length || general.title ? "ok" : "empty") : "failed";

  // 1688 dimension parse (from the crawl markdown — the actor omits it).
  const { attributes: crawlAttrs, dimensions: dims1688 } = parse1688Specs(
    crawl?.rawMarkdown
  );
  const hasLwh =
    dims1688.length_cm != null &&
    dims1688.width_cm != null &&
    dims1688.height_cm != null;

  // Dimensions: 1688 authoritative; Amazon structured fallback. Except that a
  // 1688 shipping-box size loses to a real product size from Amazon.
  const amazonDims = amazon ? amazonDimensions(amazon.attributes) : {};
  const amazonHasProductSize = amazonDims.basis === "product" && amazonDims.length_cm != null;
  const use1688 = hasLwh && !(dims1688.basis === "package" && amazonHasProductSize);
  const dimensions: SupplierDimensions = use1688 ? dims1688 : amazonDims;
  let dimensionsSource: IngestPreview["dimensionsSource"] = use1688
    ? "1688"
    : dimensions.summary
    ? "amazon"
    : "none";

  // 1688 attributes: actor specs (structured) first, crawl parse as backup.
  const attributes: Record<string, string> = {
    ...(general?.attributes ?? {}),
    ...crawlAttrs,
    ...(alibaba ? mapSpecPairs(alibaba.specs) : {}),
  };

  // Amazon copy → cleaned by Claude.
  const copy = amazon ? await cleanAmazonCopy(amazon) : null;

  // Text fallback: many listings put the size/weight only in the specifications
  // or description prose, which the structured tables above miss. Fill any gap.
  // Include the raw 1688 crawl text too — parse1688Specs only reads structured
  // tables, so inline prose like "63.5×12×8 cm" in the product description
  // was previously skipped even though Apify returned it.
  if (dimensions.length_cm == null || dimensions.weight_g == null) {
    const prose = [
      Array.isArray(copy?.specifications) ? copy!.specifications.join("\n") : copy?.specifications ?? "",
      copy?.description ?? "",
      ...(copy?.features ?? []),
      ...(amazon?.features ?? []),
      crawl?.rawMarkdown ?? "",
      crawl?.rawText ?? "",
      crawl?.description ?? "",
      general?.description ?? "",
      general?.rawMarkdown ?? "",
    ].join("\n");
    const textDims = dimensionsFromText(prose);
    if (dimensions.length_cm == null && textDims.length_cm != null) {
      dimensions.length_cm = textDims.length_cm;
      dimensions.width_cm = textDims.width_cm;
      dimensions.height_cm = textDims.height_cm;
    }
    if (dimensions.weight_g == null && textDims.weight_g != null) {
      dimensions.weight_g = textDims.weight_g;
    }
    dimensions.summary = summariseDimensions(dimensions);
    if (dimensionsSource === "none" && dimensions.summary) dimensionsSource = "amazon";
  }

  // Reference images from BOTH suppliers (client requirement): keep each
  // source's set, and interleave 1688 gallery + Amazon so the engine references
  // (the first few of the merged list) always include images from both.
  const gallery1688 = [...new Set(alibaba?.images ?? [])];
  const desc1688 = [...new Set(alibaba?.descriptionImages ?? [])];
  const images1688 = [...new Set([...gallery1688, ...desc1688])];
  const imagesAmazon = [...new Set(amazon?.images ?? [])];
  const imagesGeneral = [...new Set(general?.images ?? [])];

  const interleaved: string[] = [];
  const maxLen = Math.max(gallery1688.length, imagesAmazon.length);
  for (let i = 0; i < maxLen; i++) {
    if (gallery1688[i]) interleaved.push(gallery1688[i]);
    if (imagesAmazon[i]) interleaved.push(imagesAmazon[i]);
  }
  // Include general-supplier images (used when 1688/Amazon absent, or as extra
  // reference material alongside them).
  const images = [...new Set([...interleaved, ...desc1688, ...imagesGeneral])].slice(0, 24);
  const imagesSource: IngestPreview["imagesSource"] =
    images1688.length && imagesAmazon.length
      ? "1688+amazon"
      : images1688.length
      ? "1688"
      : imagesAmazon.length
      ? "amazon"
      : imagesGeneral.length
      ? "general"
      : "none";
  const videoUrl = alibaba?.videoUrl || null;
  const colours = alibaba?.colours ?? [];

  const sku =
    offerId ||
    asinFromAmazon(urlAmazon) ||
    slugSku(copy?.title || amazon?.title || alibaba?.title || general?.title);
  const title =
    copy?.title || amazon?.title || alibaba?.title || general?.title || null;
  const description =
    copy?.description || amazon?.description || crawl?.description || general?.description || null;

  // Hard stop on an empty scrape. The Apify actors intermittently return nothing
  // (a transient block / rate-limit / timeout on their side — a re-run usually
  // succeeds). If we let that through, we create a null-title product with zero
  // reference images and then auto-enqueue 21 generation jobs against an empty
  // shell — the "no scrape from apify but it's generating garbage" failure. Fail
  // loudly instead so the operator sees "scrape failed, try again" and no ghost
  // product or wasted engine calls are created.
  if (!title && images.length === 0) {
    const detail = Object.entries(availability)
      .map(([src, state]) => `${src}: ${state}`)
      .join(", ");
    const dead = Object.entries(availability).filter(([, state]) => state === "unavailable").map(([src]) => src);
    if (dead.length && !Object.values(availability).some((state) => state === "failed" || state === "empty")) {
      // The marketplace itself says the listing is gone. Retrying will not help, so say so.
      throw new Error(
        `The ${dead.join(" / ")} listing is no longer available (removed, sold out or restricted by the marketplace). ` +
          `Retrying will not fix this. Paste a different link, add an Amazon link, or use \"Add it by hand\" below to enter the name and size and upload the photos yourself.`,
      );
    }
    throw new Error(
      `Scrape returned no product data${detail ? ` (${detail})` : ""}. ` +
        `The supplier likely blocked or rate-limited the request — try again in a moment.`,
    );
  }

  const oneError =
    r1688 && "error" in r1688
      ? r1688.error
      : rCrawl && "error" in rCrawl
      ? rCrawl.error
      : undefined;

  const preview: IngestPreview = {
    sku,
    title,
    images,
    imagesSource,
    videoUrl,
    colours,
    dimensions,
    dimensionsSource,
    copy,
    attributes,
    sources: {
      alibaba1688: url1688
        ? {
            url: url1688,
            imageCount: alibaba?.images?.length ?? 0,
            error: oneError,
          }
        : undefined,
      amazon: urlAmazon
        ? {
            url: urlAmazon,
            featureCount: amazon?.features.length ?? 0,
            error: rAmazon && "error" in rAmazon ? rAmazon.error : undefined,
          }
        : undefined,
      general: urlSupplier
        ? {
            url: urlSupplier,
            imageCount: general?.images.length ?? 0,
            error: rGeneral && "error" in rGeneral ? rGeneral.error : undefined,
          }
        : undefined,
    },
    availability,
  };

  const now = new Date().toISOString();
  const supplierAttrs = {
    supplier: {
      sku,
      article_no: attributes.article_no ?? null,
      images,
      images1688,
      imagesAmazon,
      imagesSource,
      videoUrl,
      colours,
      dimensions,
      dimensionsSource,
      attributes,
      copy, // cleaned Amazon copy — the source of truth for the product block
      alibaba1688: alibaba
        ? {
            url: url1688,
            title: alibaba.title,
            // Raw crawl text so PDP copy sees the full 1688 description prose.
            description: crawl?.description || null,
            images: alibaba.images,
            descriptionImages: alibaba.descriptionImages,
            videoUrl: alibaba.videoUrl,
            colours: alibaba.colours,
            price: alibaba.price,
            specs: alibaba.specs,
            // Named reference fields (1688 = primary physical-facts source),
            // assembled from the normalized attribute map.
            materials: attributes.material ?? null,
            whats_included: attributes.whats_included ?? null,
            power_or_battery:
              attributes.power_or_battery ?? attributes.power_source ?? attributes.power ?? attributes.battery ?? attributes.battery_capacity ?? null,
            care_instructions: attributes.care_instructions ?? null,
            warnings: attributes.warnings ?? null,
          }
        : null,
      amazon: amazon
        ? {
            url: urlAmazon,
            title: amazon.title,
            brand: amazon.brand,
            price: amazon.price,
            // Customer-voice material (Amazon = primary source for use cases,
            // customer language, FAQ patterns, review themes).
            description: amazon.description || null,
            rating: amazon.rating ?? null,
            reviews_count: amazon.reviewsCount ?? null,
            reviews: amazon.reviews ?? null,
            features: amazon.features,
            attributes: amazon.attributes,
            images: amazon.images,
          }
        : null,
      general: general
        ? {
            url: urlSupplier,
            title: general.title ?? null,
            description: general.description ?? null,
            price: general.price ?? null,
            images: general.images,
            attributes: general.attributes,
          }
        : null,
    },
  };

  const sourceUrl = (url1688 || urlAmazon || urlSupplier)!;
  const sourceSupplier = url1688 ? "1688" : urlAmazon ? "amazon" : "general";
  let { data: existing } = await supabaseAdmin
    .from("products")
    .select("id, attributes, title, description_raw, hub_status")
    .eq("store_id", storeId)
    .eq("source_url", sourceUrl)
    .maybeSingle();
  if (!existing) {
    // Same product, different link pasted first (Amazon this time, 1688 last
    // time): the URL misses but the SKU is the same stable offer id / ASIN.
    // Without this second look the store collected duplicate rows of one
    // physical product, each generating its own paid 24-shot set.
    const { data: bySku } = await supabaseAdmin
      .from("products")
      .select("id, attributes, title, description_raw, hub_status")
      .eq("store_id", storeId)
      .eq("sku", sku)
      .order("created_at", { ascending: true })
      .limit(1);
    existing = bySku?.[0] ?? null;
  }

  const baseFields = {
    store_id: storeId,
    sku,
    source_supplier: sourceSupplier,
    source_url: sourceUrl,
    hub_status: "live" as HubStatus,
    hub_generation_status: "not_started",
    hub_last_scraped: now,
    status: "hub_live",
    updated_at: now,
  };

  let productId: string;
  if (existing?.id) {
    productId = existing.id as string;
    const existingAttrs =
      (existing.attributes as Record<string, unknown> | null) ?? {};
    // Scraping is flaky: never let a weaker re-scrape wipe good prior data.
    const mergedSupplier = mergeSupplier(
      existingAttrs.supplier as SupplierRecord | undefined,
      supplierAttrs.supplier as SupplierRecord
    );
    const merged = { ...existingAttrs, supplier: mergedSupplier };
    // A re-scrape refreshes DATA; it must not rewind a product's LIFECYCLE.
    // Resetting to "live" here knocked a completed product back, and the CSV
    // path (whose skipIfActive list does not skip "live") then wiped and
    // regenerated the finished set from a duplicate row.
    const prevStatus = existing.hub_status as HubStatus | null;
    const keepStatus =
      prevStatus && ["generating", "image_review", "approved", "completed", "change_detected"].includes(prevStatus);
    const { error } = await supabaseAdmin
      .from("products")
      .update({
        ...baseFields,
        ...(keepStatus ? { hub_status: prevStatus, hub_generation_status: undefined } : {}),
        title: title ?? (existing.title as string | null),
        description_raw:
          description ?? (existing.description_raw as string | null),
        attributes: merged,
      })
      .eq("id", productId);
    if (error) throw new Error(`supplier ingest update: ${error.message}`);
  } else {
    const { data: inserted, error } = await supabaseAdmin
      .from("products")
      .insert({
        ...baseFields,
        title,
        description_raw: description,
        attributes: supplierAttrs,
      })
      .select("id")
      .single();
    if (error) throw new Error(`supplier ingest insert: ${error.message}`);
    productId = inserted.id as string;
  }

  return { productId, preview };
}
