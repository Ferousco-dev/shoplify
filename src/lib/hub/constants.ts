/**
 * Alivio Content Generation Hub — shared constants.
 *
 * Single source of truth for the Hub module. Every status label, colour
 * variant, content module, resolution spec, and new Airtable field name lives
 * here so the UI, the API routes, and the generation pipeline never drift.
 *
 * The Hub is a sibling module to the supplier-URL product pipeline. It reads
 * the same product records by SKU but drives its own status flow and its own
 * generation flow. Nothing here touches src/lib/pipeline.ts.
 */

// ─── Hub Status flow ────────────────────────────────────────────
// Draft → Live → Generating → Image Review → Approved → Completed
// (+ Change Detected, a post-Completed branch)

export const HUB_STATUSES = [
  "draft",
  "live",
  "generating",
  "image_review",
  "approved",
  "completed",
  "change_detected",
] as const;

export type HubStatus = (typeof HUB_STATUSES)[number];

export const HUB_STATUS_META: Record<
  HubStatus,
  { label: string; description: string; tone: "muted" | "running" | "review" | "success" | "warn" }
> = {
  // CLIENT LANGUAGE, not pipeline language. These labels appear on every list
  // chip, status pill, and in the Airtable status column (typecast:true means
  // Airtable adds the new options on its own). The old vocabulary read as
  // developer-speak, and "Live" was actively misleading: to a merchant it
  // means live ON THE STORE, while here it meant "scraped, generation about to
  // start". Every description now says what is happening and what, if
  // anything, is needed from the person reading it.
  draft: {
    label: "Not started",
    description: "Still a draft in Shopify. Nothing runs until it is published.",
    tone: "muted",
  },
  live: {
    label: "Ready",
    description: "We have the product's details. Image creation starts on its own in a moment.",
    tone: "running",
  },
  generating: {
    label: "Creating images",
    description: "The images are being made. A few minutes each; you can leave this page and come back.",
    tone: "running",
  },
  image_review: {
    label: "Ready for you",
    description: "The images are done. Look through them, message any shot you want changed, then approve.",
    tone: "review",
  },
  approved: {
    label: "Sending to Shopify",
    description: "Approved images are on their way to your store.",
    tone: "success",
  },
  completed: {
    label: "On Shopify",
    description: "The full set is on your store as a draft product, ready for you to publish.",
    tone: "success",
  },
  change_detected: {
    label: "Changed in Shopify",
    description: "Something changed on this product in your store. Open it and choose what to do.",
    tone: "warn",
  },
};

export function isHubStatus(value: string): value is HubStatus {
  return (HUB_STATUSES as readonly string[]).includes(value);
}

// ─── Brand colour variants (9) ──────────────────────────────────
// Multi-select in the generation UI. Each = one prompt injection.

export type ColourVariant = {
  key: string;
  name: string;
  hex: string;
  injection: string;
};

// THE SPEC'S PALETTE, exactly. The client's product copy spec (11 Aug 2026)
// lists seven background colours, and it overrides the earlier gold-reference
// tuning — it is their correction, and it is newer.
//
// Note what that reversed: Butter Light (#fde5a7) was deliberately REMOVED here
// as one of the colours producing the golden backgrounds the QA grader kept
// failing. The spec lists it as a brand colour, so it is back. If those
// backgrounds resurface, that is the spec's call and not a regression.
//
// Blush Bloom and Lavender Haze also changed hex: they were #FFB0CD and
// #E1C2EC, the spec says #ffc1d6 and #e5d2ee.
//
// RESOLVED by the client on 16 Aug 2026:
//
//   Blue stays. Cloud Blue #cbe4e8 is in the secondary palette and is the accent
//   for "office and everyday". Its absence from the spec's colour table was
//   their error. The three hand slots map to the three accents on purpose:
//   blue = office and everyday, pink = bedroom and rest, lilac = bathroom and
//   self-care.
//
//   Butter Light #fde5a7 REMAINS a brand colour but must NEVER be an image
//   background: it is what produced the golden backgrounds they rejected. It is
//   therefore absent from this list, which drives background generation, and
//   present in BRAND_PALETTE in hub/brand.ts, which is the palette of record.
export const COLOUR_VARIANTS: ColourVariant[] = [
  { key: "soft_oat", name: "Soft Oat", hex: "#fcf6e8", injection: "Warm cream background, soft and natural, minimal lifestyle feel" },
  { key: "forest_haven", name: "Forest Haven", hex: "#14413c", injection: "Deep forest green background, rich and grounded, premium wellness mood" },
  { key: "healing_teal", name: "Healing Teal", hex: "#007e66", injection: "Vibrant teal background, fresh and healing, clean product focus" },
  { key: "mint_whisper", name: "Mint Whisper", hex: "#cae8d4", injection: "Pale mint background, fresh and calming, gentle wellness aesthetic" },
  { key: "blush_bloom", name: "Blush Bloom", hex: "#ffc1d6", injection: "Soft blush pink background, warm and gentle, friendly self-care mood" },
  { key: "lavender_haze", name: "Lavender Haze", hex: "#e5d2ee", injection: "Soft lavender background, calming and feminine, self-care aesthetic" },
  // Not in the spec's colour table, but required by slot 10 (hands-blue).
  { key: "cloud_blue", name: "Cloud Blue", hex: "#cbe4e8", injection: "Pale cloud blue background, calm and clean, an office and everyday mood" },
];

// ─── Content modules ────────────────────────────────────────────

export type ContentModule = {
  key: string;
  label: string;
  generates: string;
  engine: "both" | "higgsfield";
  phase: 1 | 2 | 3;
};

export const CONTENT_MODULES: ContentModule[] = [
  { key: "product_photos", label: "Product Photos", generates: "Product images, Amazon ads, colour bg variants, white studio shots", engine: "both", phase: 1 },
  { key: "lifestyle", label: "Lifestyle", generates: "Product in real-world wellness/home settings using scene blocks", engine: "both", phase: 2 },
  { key: "ugc_images", label: "UGC Images", generates: "Founder character + product, still images, Soul ID for consistency", engine: "higgsfield", phase: 2 },
  { key: "video", label: "Video", generates: "Founder character + product, UGC video, talking-to-camera, b-roll", engine: "higgsfield", phase: 3 },
];

// ─── Block types (M3 fills these in) ────────────────────────────

export const BLOCK_TYPES = ["brand", "product", "scene", "character"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const LIBRARY_TAGS = ["scene", "character", "template"] as const;
export type LibraryTag = (typeof LIBRARY_TAGS)[number];

// ─── Resolution / export specs (M6 uses these) ──────────────────

export type ResolutionSpec = {
  key: string;
  label: string;
  width: number;
  height: number;
  format: "jpg";
  use: string;
};

export const RESOLUTION_SPECS: ResolutionSpec[] = [
  // The two Shopify sizes that used to sit here are gone. They were 2048x2048
  // each, so they produced BYTE-IDENTICAL files to one another, and both were
  // the same size as the source, which is already archived as the Approved
  // copy. That was 48 of the 120 files per product duplicating something we
  // already had. What remains is the three sizes that genuinely differ.
  { key: "meta_feed", label: "Meta Feed", width: 1080, height: 1080, format: "jpg", use: "Instagram / Facebook feed ads" },
  { key: "meta_story", label: "Meta Stories / Reels", width: 1080, height: 1920, format: "jpg", use: "Stories and Reels ads" },
  { key: "meta_landscape", label: "Meta Landscape Ad", width: 1200, height: 628, format: "jpg", use: "Facebook link ads" },
];

/**
 * The slots that actually become ad creative.
 *
 * Renditions used to be exported for all 24 slots, which is 120 files per
 * product and 84,000 across a 500-product catalogue, almost all of it for
 * images that will never run as an ad. A close-up of a battery compartment does
 * not need a Stories crop.
 *
 * These are the hero and the marketing cards. Override with
 * HUB_AD_SLOTS as a comma-separated list of slot names, or set it empty to
 * export renditions for everything again.
 */
export const AD_RENDITION_SLOTS: string[] = (
  process.env.HUB_AD_SLOTS ??
  "front,hero-float,headline,benefits,stats,loved-by-spoonies,ugc-title"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// ─── Video aspect ratios (UGC video shot) ───────────────────────

export const VIDEO_ASPECT_RATIOS = [
  { value: "9:16", label: "Vertical 9:16 — Reels / Stories / TikTok" },
  { value: "1:1", label: "Square 1:1 — Feed" },
  { value: "16:9", label: "Landscape 16:9 — YouTube / web" },
] as const;

export type VideoAspectRatio = (typeof VIDEO_ASPECT_RATIOS)[number]["value"];

export function isVideoAspectRatio(v: string): v is VideoAspectRatio {
  return VIDEO_ASPECT_RATIOS.some((a) => a.value === v);
}

// ─── Change detection field rules (M7 uses these) ───────────────

export const CHANGE_TRACKED_FIELDS = [
  "description",
  "benefits",
  "features",
  "specifications",
  "dimensions",
  "sizing",
  "weight",
  "materials",
] as const;

export const CHANGE_IGNORED_FIELDS = ["price", "tags", "collections", "inventory"] as const;

// ─── Google Drive layout ────────────────────────────────────────

export const DRIVE_ROOT = "/Alivio-Plus/Products";
export const driveGenerated = (sku: string) => `${DRIVE_ROOT}/${sku}/Generated`;
export const driveApproved = (sku: string) => `${DRIVE_ROOT}/${sku}/Approved`;
export const driveVersions = (sku: string) => `${DRIVE_ROOT}/${sku}/Generated/versions`;

// ─── New Airtable fields the Hub adds to the product record ─────
// Confirm existing field names with the client before wiring. Fields marked
// mayExist are likely already present from the Project 1 automation.

export const HUB_AIRTABLE_FIELDS: Array<{
  field: string;
  type: string;
  mayExist: boolean;
  note: string;
}> = [
  { field: "SKU", type: "text", mayExist: true, note: "Primary key — all hub lookups by SKU" },
  { field: "Shopify Product ID", type: "text", mayExist: true, note: "Required for image push-back" },
  { field: "Specifications", type: "long_text", mayExist: false, note: "Dimensions, weight, sizing, materials — critical for prompts" },
  { field: "Google Drive Folder", type: "url", mayExist: false, note: "Link to /Alivio-Plus/Products/[SKU]/" },
  { field: "Hub Status", type: "select", mayExist: false, note: HUB_STATUSES.join(" / ") },
  { field: "Change Summary", type: "long_text", mayExist: false, note: "Auto-populated on change detection: field, old, new" },
  { field: "Generation Status", type: "select", mayExist: false, note: "Not Started / Running / Complete / Failed" },
  { field: "Generated Images", type: "attachments", mayExist: false, note: "All generated images" },
  { field: "Approved Images", type: "attachments", mayExist: false, note: "Approved finals pushed to Shopify" },
  { field: "Last Scraped", type: "date", mayExist: false, note: "Timestamp of last Shopify data pull" },
  { field: "Designer Brief", type: "long_text", mayExist: false, note: "Auto-generated structured brief" },
];
