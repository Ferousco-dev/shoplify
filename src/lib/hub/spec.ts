/**
 * Alivio Plus — product copy spec, as code.
 *
 * Source: the client's "Alivio Plus — Product Copy Spec" (checked against the
 * live TENS 7000 product on 11 August 2026). Where this file and an older
 * convention disagree, the spec wins — it is the client's correction.
 *
 * Everything here is deliberately data, not prose: the spec's rules are the
 * kind that fail silently (a wrong namespace renders blank, an invented tag
 * breaks a smart collection a month later), so they belong somewhere the
 * pipeline reads rather than somewhere a person is meant to remember.
 */

// ─── Metafields ─────────────────────────────────────────────────
//
// THE failure mode the spec opens with: every field lives in the `custom`
// namespace with an `alivio_` prefix on the KEY. Not the `alivio` namespace.
//
//   {{ product.metafields.custom.alivio_hero_hook }}   ✅
//   {{ product.metafields.alivio.hero_hook }}          ❌ renders nothing
//
// Getting it wrong returns blank for every field and reads as a broken
// pipeline rather than a wrong namespace, which is why it is pinned here.

export const METAFIELD_NAMESPACE = "custom";
export const METAFIELD_PREFIX = "alivio_";

/**
 * The namespace the LIVE THEME still reads: {{ metafields.alivio.hero_hook }}.
 *
 * The spec moved the data to `custom` with an `alivio_` prefix, which is where
 * it now lives and where it belongs. The theme was never repointed, because
 * that needs read_themes/write_themes and the app does not have them.
 *
 * So until the theme is repointed we write BOTH: `custom.alivio_*` because the
 * spec says so, and `alivio.*` because otherwise every section on the product
 * page renders blank. Same values, written in the same pass, so they cannot
 * disagree.
 *
 * TEMPORARY. To remove it, IN THIS ORDER:
 *
 *   1. repoint the theme to `custom.alivio_*` and confirm a page still renders
 *   2. ALIVIO_MIRROR_LEGACY_NAMESPACE=false, so nothing writes the mirror again
 *   3. npm run legacy:strip              report what is still on the store
 *   4. npm run legacy:strip -- --delete  remove it
 *
 * Stripping before step 1 blanks the live product pages, which is the exact
 * failure this mirror was built to prevent.
 */
export const LEGACY_METAFIELD_NAMESPACE = "alivio";

/** Whether to write the legacy mirror. On unless explicitly turned off. */
export function mirrorLegacyNamespace(): boolean {
  return process.env.ALIVIO_MIRROR_LEGACY_NAMESPACE !== "false";
}

/** `hero_hook` → `{ namespace: "custom", key: "alivio_hero_hook" }`. */
export function metafieldId(name: string): { namespace: string; key: string } {
  const bare = name.replace(/^alivio[._]/, "");
  return { namespace: METAFIELD_NAMESPACE, key: `${METAFIELD_PREFIX}${bare}` };
}

// ─── The metafield schema ───────────────────────────────────────
//
// The spec's 35 fields, with the exact key, Shopify type, and character range.
// This table is the authority: the generator is instructed from it, the output
// is validated against it, and the Shopify payload is built from it, so the
// three can never drift from each other.
//
// Two things are deliberately NOT here, and both are used but not shipped as
// metafields:
//
//   safety_note — the spec's pre-activation checklist requires safety and
//     contraindications for any device, but gives them no metafield. They go in
//     the product Description instead, and the ARTG gate checks for them.
//   specs_table, what_it_is, how_to_use, what_spoonies_love — internal copy
//     that feeds the Description and the image graphics.

export type MetafieldType = "single" | "multi" | "rich" | "json";

export type FieldSpec = {
  /** Bare key, no prefix. `hero_hook` → custom.alivio_hero_hook */
  key: string;
  type: MetafieldType;
  /** Character range for the rendered text. JSON fields count rows instead. */
  min: number;
  max: number;
  /** A person writes this one. The automation must leave it null. */
  humanOnly?: boolean;
  /**
   * Written by a dedicated generator AFTER the main copy pass, not by the
   * single-shot PDP call, and validated against a FORMAT rather than a
   * character range. Excluded from generationBrief() and from validateFields()
   * so the generic length machinery cannot fight the format one.
   *
   * energy_cost is the only field like this: its second clause has to be read
   * out of the benefit copy, which does not exist yet during the main pass.
   * See hub/spoon-cost.ts.
   */
  ownPass?: boolean;
  /** What the field is, used to instruct the generator. */
  brief: string;
};

export const METAFIELD_SPEC: FieldSpec[] = [
  { key: "product_subtitle", type: "single", min: 30, max: 70, brief: "One line under the title: what it is, in plain words." },
  { key: "hero_hook", type: "single", min: 45, max: 90, brief: "One punchy sentence in the spoonie voice. Validation before information." },
  { key: "hero_description", type: "single", min: 120, max: 200, brief: "Two or three short sentences expanding the hook. No newlines." },
  { key: "urgency_line", type: "single", min: 25, max: 60, brief: "Why now, honestly. No countdowns, no false scarcity." },
  // The spoon cost line. 20-50 characters here was the bug: the required format
  // is a ~34-character rating sentence plus a 65-70 character benefit clause, so
  // nothing that fits the client's spec could ever fit the old range, and the
  // length repair loop actively held it out of shape. Range widened to match the
  // real output, and the field moved to its own pass. See hub/spoon-cost.ts.
  { key: "energy_cost", type: "single", min: 95, max: 110, ownPass: true, brief: "Spoon cost line. Two sentences: the {C}/10 + {S}/10 rating, then a 65-70 character benefit clause read out of the benefit copy." },
  { key: "setup_time", type: "single", min: 15, max: 45, brief: "How long from box to using it." },
  { key: "accessibility_notes", type: "single", min: 80, max: 140, brief: "Grip, reach, dexterity, vision, noise. What it needs from a body." },

  { key: "benefit1_title", type: "single", min: 12, max: 24, brief: "Benefit 1 title." },
  { key: "benefit1_body", type: "single", min: 70, max: 110, brief: "Benefit 1, one sentence." },
  { key: "benefit2_title", type: "single", min: 12, max: 24, brief: "Benefit 2 title." },
  { key: "benefit2_body", type: "single", min: 70, max: 110, brief: "Benefit 2, one sentence." },
  { key: "benefit3_title", type: "single", min: 12, max: 24, brief: "Benefit 3 title." },
  { key: "benefit3_body", type: "single", min: 70, max: 110, brief: "Benefit 3, one sentence." },
  { key: "benefit4_title", type: "single", min: 12, max: 24, brief: "Benefit 4 title." },
  { key: "benefit4_body", type: "single", min: 70, max: 110, brief: "Benefit 4, one sentence." },

  { key: "why_this_helps", type: "multi", min: 250, max: 450, brief: "Two short paragraphs. Name the moment before selling the fix." },
  { key: "how_it_works", type: "rich", min: 400, max: 1200, brief: "How it works, plainly. Physical mechanism and object only." },
  { key: "whats_included", type: "rich", min: 300, max: 900, brief: "Everything in the box, as a list." },
  { key: "use_cases", type: "rich", min: 200, max: 500, brief: "Where and when people use it, as a list." },

  { key: "why_we_chose_this", type: "multi", min: 250, max: 480, humanOnly: true, brief: "A statement about what the business actually did. A person writes this." },
  { key: "vs_generic", type: "json", min: 3, max: 5, brief: "Comparison rows: [{label, alivio, generic}], 3 to 5 of them." },
  { key: "spoonie_approved_reason", type: "single", min: 60, max: 120, humanOnly: true, brief: "Community proof. A person writes this." },
  { key: "founder_fave_michelle", type: "multi", min: 120, max: 220, humanOnly: true, brief: "Michelle's own words. A person writes this." },
  { key: "founder_fave_amanda", type: "multi", min: 120, max: 220, humanOnly: true, brief: "Amanda's own words. A person writes this." },
  { key: "founder_quote_short", type: "single", min: 50, max: 100, humanOnly: true, brief: "A founder's own words. A person writes this." },

  { key: "faq1_title", type: "single", min: 18, max: 55, brief: "FAQ 1 question." },
  { key: "faq1_body", type: "multi", min: 90, max: 260, brief: "FAQ 1 answer." },
  { key: "faq2_title", type: "single", min: 18, max: 55, brief: "FAQ 2 question." },
  { key: "faq2_body", type: "multi", min: 90, max: 260, brief: "FAQ 2 answer." },
  { key: "faq3_title", type: "single", min: 18, max: 55, brief: "FAQ 3 question." },
  { key: "faq3_body", type: "multi", min: 90, max: 260, brief: "FAQ 3 answer." },
  { key: "faq4_title", type: "single", min: 18, max: 55, brief: "FAQ 4 question." },
  { key: "faq4_body", type: "multi", min: 90, max: 260, brief: "FAQ 4 answer." },
  { key: "faq5_title", type: "single", min: 18, max: 55, brief: "FAQ 5 question." },
  { key: "faq5_body", type: "multi", min: 90, max: 260, brief: "FAQ 5 answer." },
];

/** The fields the automation writes — everything except the human-only five. */
export const GENERATED_FIELDS = METAFIELD_SPEC.filter((f) => !f.humanOnly);

/** Shopify built-ins, which have ranges too and are not metafields. */
export const BUILTIN_SPEC = {
  title: { min: 40, max: 70 },
  description: { min: 500, max: 800 },
  seoTitle: { min: 40, max: 60 },
  seoDescription: { min: 120, max: 160 },
} as const;

export const SHOPIFY_TYPE: Record<MetafieldType, string> = {
  single: "single_line_text_field",
  multi: "multi_line_text_field",
  rich: "rich_text_field",
  json: "json",
};

export function fieldSpec(key: string): FieldSpec | undefined {
  const bare = key.replace(/^alivio[._]/, "");
  return METAFIELD_SPEC.find((f) => f.key === bare);
}

// ─── Shopify rich text ──────────────────────────────────────────
//
// A rich_text_field value is NOT html and NOT a plain string: Shopify stores a
// JSON document. Writing html into one is accepted by the API and then renders
// as escaped tags on the storefront, which looks like a theme bug rather than a
// data one — so the three rich fields are serialised properly here.

type RichNode =
  | { type: "text"; value: string }
  | { type: "paragraph"; children: RichNode[] }
  | { type: "list-item"; children: RichNode[] }
  | { type: "list"; listType: "unordered" | "ordered"; children: RichNode[] };

const textNode = (s: string): RichNode => ({ type: "text", value: s });

/** Paragraphs → Shopify rich text JSON. */
export function richTextParagraphs(paragraphs: string[]): string {
  const children = paragraphs
    .map((p) => String(p ?? "").trim())
    .filter(Boolean)
    .map((p): RichNode => ({ type: "paragraph", children: [textNode(p)] }));
  return JSON.stringify({ type: "root", children });
}

/** A bulleted list → Shopify rich text JSON, optionally with a lead paragraph. */
export function richTextList(items: string[], lead?: string): string {
  const children: RichNode[] = [];
  if (lead?.trim()) children.push({ type: "paragraph", children: [textNode(lead.trim())] });
  // A list-item's children are TEXT nodes directly. Wrapping them in a
  // paragraph is rejected by Shopify with "No subschema in oneOf matched",
  // which fails the whole productCreate rather than just that field.
  const listItems = items
    .map((i) => String(i ?? "").trim())
    .filter(Boolean)
    .map((i): RichNode => ({ type: "list-item", children: [textNode(i)] }));
  if (listItems.length) children.push({ type: "list", listType: "unordered", children: listItems });
  return JSON.stringify({ type: "root", children });
}

/** The visible text of a rich-text value, for character counting. */
export function richTextLength(json: string): number {
  try {
    const walk = (n: unknown): string => {
      if (!n || typeof n !== "object") return "";
      const node = n as { type?: string; value?: string; children?: unknown[] };
      if (node.type === "text") return node.value ?? "";
      return (node.children ?? []).map(walk).join(" ");
    };
    return walk(JSON.parse(json)).replace(/\s+/g, " ").trim().length;
  } catch {
    return 0;
  }
}

/**
 * The five fields the automation must NEVER write.
 *
 * Each one is a claim about something a human did or said: a founder's words, a
 * community verdict, a buying decision the business made. Generating any of
 * them is a fabricated testimonial under Australian Consumer Law, the same as
 * an invented review. They are filled by a person or they stay empty and the
 * section hides.
 *
 * Listed by their spec key. `founder_fave` and `spoonie_approved` are the older
 * internal shapes that carried the same content, so they are stripped too.
 */
export const HUMAN_ONLY_FIELDS = [
  "founder_fave_michelle",
  "founder_fave_amanda",
  "founder_quote_short",
  "spoonie_approved_reason",
  "why_we_chose_this",
  // Legacy internal shapes carrying the same fabricated content.
  "founder_fave",
  "spoonie_approved",
] as const;

/** True when a field name is one a person must author. Prefix-insensitive. */
export function isHumanOnlyField(name: string): boolean {
  const bare = name.replace(/^alivio[._]/, "");
  return (HUMAN_ONLY_FIELDS as readonly string[]).includes(bare);
}

/**
 * Drop every human-only field from a generated copy object.
 *
 * Belt and braces: the prompt no longer asks for these, but a model that
 * invents one anyway must not reach Shopify. Enforced in code because the
 * consequence is legal, not cosmetic.
 */
export function stripHumanOnlyFields<T extends Record<string, unknown>>(
  copy: T,
): { copy: T; removed: string[] } {
  const removed: string[] = [];
  const out = { ...copy };
  for (const key of Object.keys(out)) {
    if (isHumanOnlyField(key)) {
      delete out[key];
      removed.push(key);
    }
  }
  return { copy: out as T, removed };
}

// ─── Product fields ─────────────────────────────────────────────

export const VENDOR = "Alivio Plus Co";

/**
 * The theme template. The default renders none of the metafield sections and
 * looks exactly like a metafield failure, so it is set explicitly on create.
 */
export const TEMPLATE_SUFFIX = "thumbnail-carousel";

/**
 * Shopify Standard Product Taxonomy category, never free text.
 *
 * Google Merchant Centre maps its categories from Shopify's standard taxonomy,
 * so free text means the feed guesses — and a wrong guess in a health category
 * gets the item disapproved. Most Alivio products sit under
 * Health & Beauty → Health Care; set a different node per store with
 * SHOPIFY_TAXONOMY_CATEGORY_ID when a product does not fit.
 *
 * NOTE: confirm this GID against the store's own taxonomy before the first
 * production create. A wrong node fails loudly in productCreate userErrors
 * rather than silently, but it still blocks the create.
 */
export const TAXONOMY_CATEGORY_ID =
  process.env.SHOPIFY_TAXONOMY_CATEGORY_ID || "gid://shopify/TaxonomyCategory/hb-1";

// ─── Tags: a controlled vocabulary ──────────────────────────────
//
// The automation must never invent a tag. Across 500 products free-text tags
// become unusable within a month and smart collections break silently. If a
// needed value is missing it gets flagged, not created.

export const TAG_VOCABULARY = {
  room: ["bedroom", "bathroom", "kitchen", "office", "living", "car", "out-and-about"],
  use: [
    "heat", "cold", "compression", "support", "mobility", "sensory", "sleep",
    "grip", "reach", "dressing", "eating",
  ],
  attr: [
    "one-handed", "no-setup", "machine-washable", "latex-free", "dishwasher-safe",
    "no-small-parts", "portable", "rechargeable", "battery-free", "large-print", "quiet",
  ],
  moment: ["flare-day", "low-energy", "bad-night", "travel", "work", "appointment"],
  channel: ["ndis-claimable", "gift"],
  status: ["regulated-device", "founder-pick", "community-pick"],
} as const;

export type TagNamespace = keyof typeof TAG_VOCABULARY;

/** Every legal tag, fully qualified: `attr:portable`, `moment:flare-day`, … */
export const ALL_TAGS: string[] = Object.entries(TAG_VOCABULARY).flatMap(([ns, vals]) =>
  (vals as readonly string[]).map((v) => `${ns}:${v}`),
);

export function isControlledTag(tag: string): boolean {
  return ALL_TAGS.includes(tag.trim().toLowerCase());
}

/**
 * Values whose bare name is too common to be evidence on its own.
 *
 * "Heat resistant silicone" is not a heat therapy product. "Supports up to
 * 120 kg" is not a mobility support. "Sleep number bed" is a brand. Each of
 * these matched on the bare word and produced a wrong tag, and a wrong tag
 * breaks a smart collection quietly, which is the failure the spec warns about.
 * For these, ONLY the phrases in TAG_SYNONYMS count.
 */
const NEEDS_PHRASE = new Set([
  "use:heat", "use:cold", "use:support", "use:sleep", "use:sensory", "use:grip",
  "use:reach", "attr:quiet", "attr:portable", "moment:work", "moment:travel",
  "room:living", "room:car", "room:office",
]);

/**
 * Phrases that evidence a vocabulary value in the product's own text.
 *
 * Only listed here, never derived: a tag is applied when the product text
 * actually says so. Values with no synonyms match on their own name with the
 * hyphens relaxed (`one-handed` also matches "one handed").
 */
const TAG_SYNONYMS: Record<string, string[]> = {
  "room:out-and-about": ["on the go", "on-the-go", "out and about", "outdoors"],
  "room:living": ["living room", "lounge", "couch", "sofa"],
  "room:car": ["in the car", "car seat", "driving"],
  "use:heat": ["heat therapy", "heat pack", "heated", "heating pad", "warmth", "warming", "microwavable"],
  "use:cold": ["cold therapy", "cooling", "cold pack", "ice pack", "chilled", "freezer"],
  "use:compression": ["compressive"],
  "use:sleep": ["for sleep", "help you sleep", "sleeping", "bedtime", "night time", "nighttime", "insomnia friendly"],
  "use:grip": ["gripping", "easy to hold", "wide handle", "wide handles"],
  "use:reach": ["reaching", "reacher", "long handle", "long-handled"],
  "use:dressing": ["getting dressed", "put on socks", "sock aid"],
  "use:eating": ["cutlery", "utensil", "utensils", "mealtime"],
  "attr:one-handed": ["one hand", "single hand", "single-handed"],
  "attr:no-setup": ["no setup", "no assembly", "ready to use", "out of the box"],
  "attr:machine-washable": ["machine wash", "washing machine"],
  "attr:latex-free": ["no latex", "latex free"],
  "attr:dishwasher-safe": ["dishwasher"],
  "attr:no-small-parts": ["no small parts", "no loose parts"],
  "attr:portable": ["pocket", "handbag", "fits in a bag", "lightweight", "compact", "travel-sized"],
  "attr:rechargeable": ["recharge", "usb-c", "usb charging", "charges"],
  "attr:battery-free": ["no batteries", "battery free"],
  "attr:large-print": ["large print", "big buttons", "large buttons", "easy to read"],
  "attr:quiet": ["silent", "low noise", "no noise"],
  "moment:flare-day": ["flare", "flare-up", "flare up"],
  "moment:low-energy": ["low energy", "low-energy", "no spoons", "bad day"],
  "moment:bad-night": ["bad night", "can't sleep", "cannot sleep", "restless night"],
  "moment:travel": ["travelling", "traveling", "on a trip", "flight", "holiday"],
  "moment:work": ["at work", "desk", "workplace", "office day"],
  "moment:appointment": ["appointments", "waiting room", "hospital visit"],
  "channel:ndis-claimable": ["ndis"],
  "channel:gift": ["gift", "gifting", "present for"],
};

/** Words that mark a product as a regulated device under the spec. */
const REGULATED_MARKERS = [
  "tens", "e.m.s", "ems unit", "ems machine", "electrical muscle stimulation",
  "electrotherapy", "nerve stimulation", "tens unit", "tens machine",
];

/**
 * True when the product is a regulated device: TENS and EMS units, and
 * compression marketed for a circulatory purpose. What these may claim is set
 * by their ARTG entry, not by us.
 */
export function isRegulatedDevice(text: string): boolean {
  // WHOLE WORDS ONLY. A substring test matches "tens" inside "tension", and an
  // acupressure mat's copy says "tension" constantly — which tagged it
  // status:regulated-device and put it on the strict claim tier meant for TENS
  // units. Same trap in "intense", "extensive", "listens".
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const hasWord = (phrase: string) => t.includes(` ${phrase.replace(/[^a-z0-9]+/g, " ").trim()} `);
  if (REGULATED_MARKERS.some(hasWord)) return true;
  // Compression only counts when it is sold for a circulatory purpose.
  return (
    t.includes("compression") &&
    ["circulation", "circulatory", "blood flow", "lymph", "oedema", "edema", "varicose"].some((m) =>
      t.includes(m),
    )
  );
}

export type TagResult = {
  /** Fully-qualified tags, every one from the vocabulary. */
  tags: string[];
  /**
   * Values the product's text implies but the vocabulary does not carry. These
   * are surfaced for a human to add to the vocabulary — never auto-created.
   */
  flagged: string[];
};

/**
 * Derive controlled tags from the product's own text.
 *
 * Nothing is invented: a tag appears only when the text carries the value's
 * name or one of its listed synonyms. Everything else is dropped, and any
 * pre-existing free-text tag on the product is reported in `flagged` so a
 * person can decide whether the vocabulary needs a new value.
 */
export function controlledTags(opts: {
  text: string;
  /** Tags already on the product (e.g. from a scrape) — checked, never trusted. */
  existing?: string[];
}): TagResult {
  // Flatten every separator to a single space so word matching is not defeated
  // by punctuation: "Rechargeable," and "latex free." must still match. Hyphens
  // go too, and each needle is also tried in its spaced form, so "one-handed"
  // in the vocabulary matches "one handed" in prose and vice versa.
  const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const haystack = norm(opts.text);
  const tags: string[] = [];

  for (const tag of ALL_TAGS) {
    // status:* is asserted by the pipeline, not inferred from prose.
    if (tag.startsWith("status:")) continue;
    const value = tag.split(":")[1];
    // For the ambiguous ones the bare word proves nothing; require a phrase.
    const base = NEEDS_PHRASE.has(tag) ? [] : [value];
    const needles = [...base, ...(TAG_SYNONYMS[tag] ?? [])].map((n) => norm(n).trim());
    if (!needles.length) continue;
    if (needles.some((n) => haystack.includes(` ${n} `) || haystack.includes(` ${n}s `))) {
      tags.push(tag);
    }
  }

  if (isRegulatedDevice(opts.text)) tags.push("status:regulated-device");

  const flagged = (opts.existing ?? [])
    .map((t) => t.trim())
    .filter((t) => t && !isControlledTag(t));

  return { tags: Array.from(new Set(tags)), flagged: Array.from(new Set(flagged)) };
}
