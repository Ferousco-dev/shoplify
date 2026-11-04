/**
 * Apify-backed HTML fetcher.
 *
 * Many supplier sites (1688, AliExpress, parts of Alibaba) are JS-rendered or
 * aggressively anti-bot — a plain `fetch()` returns either an empty shell or
 * a captcha page. Apify's website-content-crawler actor uses headless Chrome
 * and proxies, so it gets us the real rendered HTML.
 *
 * We use the synchronous run endpoint so the call returns within the request
 * lifetime (≈30-90s for product pages). The caller still passes the result
 * through the existing cheerio parser in `scrape.ts` to extract structured
 * data — Apify gives us better HTML, not a better parse.
 */

const APIFY_BASE = "https://api.apify.com/v2";
const ACTOR = process.env.APIFY_ACTOR || "apify~website-content-crawler";
// Product pages behind anti-bot (Amazon) or heavy JS (1688) need a real
// browser + residential proxy + a few seconds for dynamic content. Give the
// actor room; Vercel Pro routes have 300s headroom so we never starve here.
const TIMEOUT_MS = Number(process.env.APIFY_TIMEOUT_MS) || 150_000;
// Apify proxy group for the generic crawler (now used only to render the 1688
// dimension table — Amazon has its own actor). RESIDENTIAL renders 1688's full
// spec table reliably; datacenter often drops it. Override with APIFY_PROXY_GROUP.
const PROXY_GROUP = process.env.APIFY_PROXY_GROUP ?? "RESIDENTIAL";

type CrawlerItem = {
  url?: string;
  loadedUrl?: string;
  html?: string;
  text?: string;
  markdown?: string;
  metadata?: {
    title?: string;
    description?: string;
    canonicalUrl?: string;
    languageCode?: string;
    [k: string]: unknown;
  };
};

export type ApifyFetchResult = {
  url: string;
  finalUrl: string;
  html: string;
  text?: string;
  markdown?: string;
  metadata?: CrawlerItem["metadata"];
};

export function apifyEnabled(): boolean {
  return !!process.env.APIFY_TOKEN;
}

/** Retry a flaky actor call (empty dataset / transient error) a few times. */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 3, label = "actor"): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      console.warn(`[apify] ${label} attempt ${i + 1}/${attempts} failed: ${(e as Error).message}`);
      // brief backoff between tries
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${label} failed`);
}

// Amazon actively walls generic crawlers (returns a "continue shopping" shell),
// so Amazon copy is pulled with a dedicated product actor that returns clean
// structured fields. Overridable via APIFY_AMAZON_ACTOR.
const AMAZON_ACTOR = process.env.APIFY_AMAZON_ACTOR || "junglee~Amazon-crawler";

export type AmazonProduct = {
  asin?: string;
  title?: string;
  brand?: string;
  price?: string;
  description?: string;
  features: string[];
  attributes: Array<{ key: string; value: string }>;
  images: string[];
  // Customer-voice signals (reference: Amazon is the primary source for use
  // cases, customer language, FAQ patterns, review themes). Captured
  // defensively — present only when the actor returns them.
  rating?: number;
  reviewsCount?: number;
  reviews?: string[];
};

// 1688 is JS-heavy and its gallery images never reach a generic crawler. A
// dedicated actor returns authoritative product images, spec pairs, colour
// variants, and (when present) a product video. Overridable via APIFY_1688_ACTOR.
const ALIBABA_ACTOR = process.env.APIFY_1688_ACTOR || "zen-studio~1688-wholesale-scraper";

export type Alibaba1688Product = {
  offerId?: string;
  title?: string;
  images: string[]; // main gallery (clean product shots)
  descriptionImages: string[]; // marketing/detail images (may carry text)
  videoUrl?: string;
  specs: Array<{ name: string; value: string }>;
  colours: string[];
  price?: string;
};

/** Fetch a 1688 offer by id via the dedicated wholesale actor. */
export async function fetch1688ViaApify(offerId: string): Promise<Alibaba1688Product> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN not set");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(
      `${APIFY_BASE}/acts/${ALIBABA_ACTOR}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ offerIds: [offerId], maxResults: 1, includeSkuDetails: true }),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Apify 1688 HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const items = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(items) || items.length === 0) throw new Error("1688 actor returned empty dataset");
    const it = items[0];
    const priceObj = it.price as { min?: number; max?: number; currency?: string } | undefined;
    const price = priceObj
      ? `${priceObj.currency ?? ""} ${priceObj.min ?? ""}${priceObj.max && priceObj.max !== priceObj.min ? `-${priceObj.max}` : ""}`.trim()
      : undefined;
    const skuDetails = it.skuDetails as { properties?: Array<{ name?: string; values?: Array<{ name?: string }> }> } | undefined;
    const colourProp = skuDetails?.properties?.find((p) => /颜色|color|colour/i.test(p.name ?? ""));
    const colours = (colourProp?.values ?? []).map((v) => v.name ?? "").filter(Boolean);
    return {
      offerId: (it.offerId as string) ?? offerId,
      title: it.title as string | undefined,
      images: ((it.images as string[] | undefined) ?? []).filter((x) => typeof x === "string"),
      descriptionImages: ((it.descriptionImages as string[] | undefined) ?? []).filter((x) => typeof x === "string"),
      videoUrl: (it.videoUrl as string) || undefined,
      specs: Array.isArray(it.specs)
        ? (it.specs as Array<{ name: string; value: string }>).filter((s) => s && s.name)
        : [],
      colours,
      price,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a single Amazon product via the dedicated Amazon actor. Returns clean
 * structured copy (title, brand, bullet features, spec attributes, images).
 * Throws on failure so the caller can surface it.
 */
export async function fetchAmazonViaApify(url: string): Promise<AmazonProduct> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN not set");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(
      `${APIFY_BASE}/acts/${AMAZON_ACTOR}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          categoryOrProductUrls: [{ url }],
          maxItemsPerStartUrl: 1,
          scrapeProductDetails: true,
          proxyConfiguration: { useApifyProxy: true },
        }),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Apify Amazon HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const items = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Amazon actor returned empty dataset");
    }
    const it = items[0];
    const priceObj = it.price as { value?: number; currency?: string } | string | undefined;
    const price =
      priceObj && typeof priceObj === "object"
        ? `${priceObj.currency ?? ""}${priceObj.value ?? ""}`.trim()
        : priceObj
          ? String(priceObj)
          : undefined;
    const imgSrc =
      (it.highResolutionImages as string[] | undefined) ??
      (it.galleryThumbnails as string[] | undefined) ??
      (it.thumbnailImage ? [it.thumbnailImage as string] : []);
    return {
      asin: it.asin as string | undefined,
      title: it.title as string | undefined,
      brand: it.brand as string | undefined,
      price,
      description: (it.description as string | undefined) || "",
      features: Array.isArray(it.features)
        ? (it.features as unknown[]).filter((x): x is string => typeof x === "string")
        : [],
      attributes: Array.isArray(it.attributes)
        ? (it.attributes as Array<{ key: string; value: string }>).filter((a) => a && a.key)
        : [],
      images: (imgSrc ?? []).filter((x): x is string => typeof x === "string"),
      rating:
        typeof it.stars === "number"
          ? (it.stars as number)
          : typeof it.rating === "number"
            ? (it.rating as number)
            : undefined,
      reviewsCount:
        typeof it.reviewsCount === "number"
          ? (it.reviewsCount as number)
          : typeof it.countReview === "number"
            ? (it.countReview as number)
            : undefined,
      reviews: Array.isArray(it.reviews)
        ? (it.reviews as unknown[])
            .map((r) =>
              typeof r === "string"
                ? r
                : r && typeof r === "object"
                  ? String((r as { text?: string; reviewDescription?: string }).text ?? (r as { reviewDescription?: string }).reviewDescription ?? "")
                  : "",
            )
            .filter(Boolean)
            .slice(0, 10)
        : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a single URL via the Apify website-content-crawler actor. Returns the
 * rendered HTML plus extracted text/markdown. Throws on any failure — the
 * caller is expected to fall back to a direct cheerio scrape.
 */
export async function fetchViaApify(url: string): Promise<ApifyFetchResult> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN not set");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(
      `${APIFY_BASE}/acts/${ACTOR}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          startUrls: [{ url }],
          maxCrawlPages: 1,
          maxCrawlDepth: 0,
          // Use Playwright Chrome so JS-rendered supplier pages load fully.
          // (Actor accepts "playwright:chrome" / "playwright:firefox" /
          // "playwright:adaptive" / "cheerio" / "jsdom".)
          crawlerType: "playwright:chrome",
          saveHtml: true,
          saveMarkdown: true,
          maxResults: 1,
          requestTimeoutSecs: 120,
          // Wait for lazy-loaded galleries / spec tables to render.
          dynamicContentWaitSecs: 12,
          maxRequestRetries: 2,
          // Residential proxy gets past Amazon/1688 anti-bot walls.
          ...(PROXY_GROUP
            ? { proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: [PROXY_GROUP] } }
            : { proxyConfiguration: { useApifyProxy: true } }),
        }),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Apify HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    const items = (await res.json()) as CrawlerItem[];
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Apify returned empty dataset");
    }
    const item = items[0];
    if (!item.html) throw new Error("Apify returned no HTML");
    return {
      url,
      finalUrl: item.loadedUrl || item.url || url,
      html: item.html,
      text: item.text,
      markdown: item.markdown,
      metadata: item.metadata,
    };
  } finally {
    clearTimeout(timer);
  }
}
