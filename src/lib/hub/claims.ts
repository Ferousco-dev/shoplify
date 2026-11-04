import { isRegulatedDevice } from "@/lib/hub/spec";

/**
 * The claim screener.
 *
 * Alivio sells to people with chronic illness, in Australia, and some of the
 * catalogue is regulated medical devices. The spec's rules about what copy may
 * claim are the kind that fail silently and expensively, so they are enforced
 * here in code rather than left to a prompt: a prompt is a request, and the
 * fallback provider does not always honour it.
 *
 * THE CLAIM RULE, which is the whole point:
 *
 *   Naming a condition is fine. Claiming to act on it is not.
 *   You can say who a product suits. You cannot say what it does to a disease.
 *
 *     ✅ "Popular with people who have arthritis"
 *     ❌ "Relieves arthritis pain"
 *
 * That is why this is NOT a substring blocklist. "Relief" alone is not a
 * violation — the client's own approved headline is "Relief on your terms". The
 * violation is a banned verb POINTED AT a condition or symptom, which is
 * detected by proximity. A flat ban on the word would flag the client's own
 * gold copy, which is how screeners get switched off.
 *
 * Regulated devices are stricter again: what a TENS or EMS unit may claim is
 * set by its ARTG entry, not by us. Until an ARTG number is recorded, those
 * products may describe only the physical sensation and the object, so a banned
 * verb is reported even with no condition nearby.
 */

// ─── Lexicons ───────────────────────────────────────────────────

/**
 * Banned when pointed at a condition or symptom. Not banned as words: "relief"
 * in "Relief on your terms" makes no claim about a disease.
 */
const CLAIM_VERBS = [
  "cure", "cures", "cured", "curing",
  "heal", "heals", "healed", "healing",
  "treat", "treats", "treated", "treating", "treatment for", "therapy for",
  "remedy", "remedies",
  "relieve", "relieves", "relieved", "relieving", "relief",
  "reduce", "reduces", "reduced", "reducing",
  "ease", "eases", "eased", "easing",
  "soothe", "soothes", "soothed", "soothing",
  "alleviate", "alleviates", "alleviated", "alleviating",
  "assist", "assists", "assisted",
  "prevent", "prevents", "prevented", "preventing",
  "block", "blocks", "blocked", "blocking",
  "interrupt", "interrupts", "interrupted", "interrupting",
  "fix", "fixes", "fixed", "fixing",
  "eliminate", "eliminates", "eliminated", "eliminating",
  "reverse", "reverses", "reversed", "reversing",
  // Not in the spec's list verbatim, but its ❌ column includes "Improves
  // arthritis symptoms" — the same act-on-a-condition claim in a softer verb.
  "improve", "improves", "improved", "improving",
  "manage", "manages", "managed", "managing",
  "control", "controls", "controlled", "controlling",
  "target", "targets", "targeted", "targeting",
  "calm", "calms", "calmed", "calming",
  "numb", "numbs", "numbed", "numbing",
  "stop", "stops", "stopped", "stopping",
];

/**
 * Multi-word claims that no single verb catches. Treated exactly like a claim
 * verb: a violation when pointed at a condition, and reported on a regulated
 * device with no ARTG entry regardless.
 *
 * "takes the edge off" is the spec's own worked example — it says the product
 * reduces pain, in idiom rather than in a verb.
 */
const CLAIM_PHRASES = [
  "takes the edge off", "take the edge off", "taking the edge off",
  "dulls the", "settles the", "knocks out the",
];

/** Conditions and symptoms. A claim verb near one of these is the violation. */
const CONDITIONS = [
  "arthritis", "fibromyalgia", "fibro", "lupus", "endometriosis", "endo",
  "neuropathy", "sciatica", "migraine", "migraines", "ms", "eds", "pots",
  "crohn", "colitis", "ibs", "psoriasis", "eczema", "diabetes", "osteoporosis",
  "tendonitis", "bursitis", "carpal tunnel", "chronic fatigue", "me/cfs",
  "long covid", "menstrual", "period pain", "pmt", "pms",
  // Symptoms
  "pain", "pains", "ache", "aches", "aching", "sore", "soreness", "stiffness",
  "stiff", "inflammation", "inflamed", "swelling", "swollen", "cramp", "cramps",
  "cramping", "spasm", "spasms", "nausea", "fatigue", "insomnia", "headache",
  "headaches", "numbness", "tingling", "symptom", "symptoms", "condition",
  "illness", "disease", "flare", "flares", "flare-up",
];

/** Banned regardless of context — no proximity test, these are never allowed. */
// NOTE: matching happens on text with every separator flattened to a space, so
// "anti-inflammatory" and "anti inflammatory" are the same needle. Listing both
// spellings would just report the same violation twice.
const BANNED_REGARDLESS: Array<{ phrase: string; category: string }> = [
  // Fake authority
  ...["clinically proven", "doctor recommended", "medically approved", "hospital grade",
    "medically proven", "fda approved", "tga approved"].map((phrase) => ({ phrase, category: "fake authority" })),
  // Wellness nonsense
  ...["anti inflammatory", "immune boosting", "boosts immunity", "detox", "detoxify",
    "toxins", "natural healing"].map((phrase) => ({ phrase, category: "wellness nonsense" })),
  // Battle language. "warrior" is deliberately NOT here: it is community
  // language and Alivio uses it. Naming who someone is is not telling them to
  // fight what they have.
  ...["fighting", "fight your", "battle", "beat your", "conquer", "stronger than your",
    "overcome your condition", "war on"].map((phrase) => ({ phrase, category: "battle language" })),
  // Inspiration porn
  ...["brave", "inspiring", "inspirational", "despite their illness", "despite her illness",
    "despite his illness"].map((phrase) => ({ phrase, category: "inspiration porn" })),
  // Toxic positivity
  ...["easy fix", "life changing", "miracle", "game changer", "just push through",
    "everyone has the same 24 hours", "it's all in your head"].map((phrase) => ({ phrase, category: "toxic positivity" })),
  // Privacy / naming rules
  ...["chronically shelly"].map((phrase) => ({ phrase, category: "founder naming" })),
];

/**
 * Safe for a regulated device: the physical sensation and the object. Used to
 * explain the fix in the violation message, not to allow anything.
 */
export const REGULATED_SAFE_EXAMPLES =
  '"sends gentle pulses through the pads", "a steady tingle", "adjust the strength"';

// ─── Types ──────────────────────────────────────────────────────

export type Severity = "block" | "warn";

export type Violation = {
  /** Which field it was found in, e.g. "hero_hook". */
  field: string;
  severity: Severity;
  category: string;
  /** The offending word or phrase. */
  match: string;
  /** Enough surrounding text for a human to see the problem. */
  context: string;
  /** What to do about it. */
  fix: string;
};

/**
 * A contraindication field, where naming conditions IS the job.
 *
 * "Do not use if you have reduced sensation or a circulatory condition" pairs a
 * claim verb with a condition and is nonetheless correct, required copy — it
 * warns, it does not claim. Applying the proximity rule here blocks the one
 * field the spec makes mandatory for a device, on copy that is exactly right,
 * so the claim-verb test is skipped in a safety field. Everything banned
 * outright (fake authority, wellness nonsense, invented testimonials) still
 * applies.
 */
function isSafetyField(field: string): boolean {
  return /safety|contraindication|warning/i.test(field);
}

/**
 * Which rule set a product is written under.
 *
 * Confirmed by the client on 16 Aug 2026 after their legal review: household
 * and personal aids for people with disabilities are excluded goods under the
 * Therapeutic Goods (Excluded Goods) Determination 2018, so almost the whole
 * catalogue is Tier 1. Tier 2 is for actual regulated devices.
 *
 *   1  Normal. The claim rule still applies (naming a condition is fine,
 *      claiming to act on it is not), but the product is not held to the
 *      device-only wording.
 *   2  Regulated. TENS and EMS units, and compression sold for a circulatory
 *      purpose. Until an ARTG number is recorded these may describe only the
 *      physical sensation and the object, so ANY claim verb is reported.
 */
export type Tier = 1 | 2;

export type ScreenOptions = {
  /** Which rule set applies. Defaults to Tier 1, the normal case. */
  tier?: Tier;
  /**
   * TENS/EMS units and circulatory compression. Retained so existing callers
   * keep working; when set it implies tier 2.
   */
  regulated?: boolean;
  /** A recorded ARTG entry lifts the strict tier back to the normal rules. */
  artgNumber?: string | null;
};

/** True when the strict device-only wording applies. */
function isStrict(opts?: ScreenOptions): boolean {
  const tier = opts?.tier ?? (opts?.regulated ? 2 : 1);
  return tier === 2 && !opts?.artgNumber;
}

/** How many words may sit between a claim verb and a condition and still count. */
const PROXIMITY_WORDS = 6;

/**
 * Conditions written as several words ("carpal tunnel", "long covid").
 *
 * The proximity test below scans a window of single tokens, so these can never
 * match it — no one token ever equals "carpal tunnel", and "carpal" on its own
 * is not in CONDITIONS. They are matched against the joined window instead.
 */
const MULTI_WORD_CONDITIONS = CONDITIONS.filter((c) => c.includes(" "));

/**
 * Words that make the PERSON the subject of the verb, not the product.
 *
 * "Designed for people managing a long term condition" pairs a claim verb with
 * a condition and is the spec's canonical ALLOWED case: it says who the product
 * suits. The person is managing, the product is not. Proximity alone cannot
 * tell those apart, so the construction is recognised directly.
 *
 * Deliberately narrow. It only applies when one of these sits immediately
 * before the verb, so "relieves arthritis pain" is untouched.
 */
const PERSON_SUBJECT = [
  "people", "anyone", "those", "someone", "person", "who", "you", "they",
  "customers", "spoonies", "users",
];

function contextAround(words: string[], i: number): string {
  return words.slice(Math.max(0, i - 5), i + 6).join(" ");
}

// ─── The screen ─────────────────────────────────────────────────

/** Screen one string. `field` is only used to label the violations. */
export function screenText(text: string, field: string, opts?: ScreenOptions): Violation[] {
  const raw = String(text ?? "");
  if (!raw.trim()) return [];
  const violations: Violation[] = [];

  const lower = raw.toLowerCase();
  const flat = ` ${lower.replace(/[^a-z0-9'/]+/g, " ").replace(/\s+/g, " ").trim()} `;
  const words = flat.trim().split(" ");

  // 1. Banned regardless — straight phrase match.
  for (const { phrase, category } of BANNED_REGARDLESS) {
    const needle = ` ${phrase.replace(/[^a-z0-9'/]+/g, " ").replace(/\s+/g, " ").trim()} `;
    if (flat.includes(needle)) {
      violations.push({
        field,
        severity: "block",
        category,
        match: phrase,
        context: raw.slice(0, 160),
        fix: `"${phrase}" is banned outright (${category}). Remove it or rewrite the line.`,
      });
    }
  }

  const strict = isStrict(opts);

  // A contraindication field warns rather than claims, so the claim-verb tests
  // below do not apply to it. The banned-regardless list above still did.
  if (isSafetyField(field)) return violations;

  // 2. Multi-word claims, which no single-word verb catches.
  for (const phrase of CLAIM_PHRASES) {
    const at = flat.indexOf(` ${phrase} `);
    if (at === -1) continue;
    // Is a condition named anywhere in the same sentence?
    const condition = CONDITIONS.find((c) => flat.includes(` ${c} `));
    if (condition) {
      violations.push({
        field,
        severity: "block",
        category: "therapeutic claim",
        match: `${phrase} … ${condition}`,
        context: raw.slice(0, 160),
        fix: `"${phrase}" says the product acts on "${condition}". Reframe to the physical or the practical.`,
      });
    } else if (strict) {
      violations.push({
        field,
        severity: "warn",
        category: "regulated device claim",
        match: phrase,
        context: raw.slice(0, 160),
        fix:
          `"${phrase}" is a therapeutic claim and this is a regulated device with no ARTG number recorded. ` +
          `Describe the physical or the practical instead — e.g. "takes minutes to set up" rather than ` +
          `"takes the edge off in minutes".`,
      });
    }
  }

  // 3. Claim verbs. The violation is the verb POINTED AT a condition.
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const two = `${w} ${words[i + 1] ?? ""}`.trim();
    const verb = CLAIM_VERBS.includes(two) ? two : CLAIM_VERBS.includes(w) ? w : null;
    if (!verb) continue;

    const window = words.slice(Math.max(0, i - PROXIMITY_WORDS), i + PROXIMITY_WORDS + 1);
    const joined = ` ${window.join(" ")} `;
    const condition =
      window.find((x) => CONDITIONS.includes(x)) ??
      MULTI_WORD_CONDITIONS.find((c) => joined.includes(` ${c} `));

    // "people managing a condition" describes the buyer, not a product claim.
    const before = words.slice(Math.max(0, i - 2), i);
    const personIsSubject = before.some((w) => PERSON_SUBJECT.includes(w));

    if (condition && !personIsSubject) {
      violations.push({
        field,
        severity: "block",
        category: "therapeutic claim",
        match: `${verb} … ${condition}`,
        context: contextAround(words, i),
        fix:
          `"${verb}" is pointed at "${condition}". Naming a condition is fine; claiming to act on it is not. ` +
          `Say who the product suits ("popular with people who have ${condition}") or describe what it physically does.`,
      });
    } else if (strict) {
      violations.push({
        field,
        severity: "warn",
        category: "regulated device claim",
        match: verb,
        context: contextAround(words, i),
        fix:
          `This is a regulated device with no ARTG number recorded, so it may describe only the physical ` +
          `sensation and the object — e.g. ${REGULATED_SAFE_EXAMPLES}. Reframe "${verb}" to the physical or the practical, ` +
          `or record the ARTG entry.`,
      });
    }
  }

  return violations;
}

/**
 * Screen a whole generated copy object, plus the product-wide rules that only
 * make sense across all fields at once (the exclamation-mark cap).
 */
export function screenCopy(
  copy: Record<string, unknown>,
  opts?: ScreenOptions,
): { violations: Violation[]; blocking: Violation[] } {
  const violations: Violation[] = [];

  const visit = (value: unknown, field: string): void => {
    if (typeof value === "string") {
      violations.push(...screenText(value, field, opts));
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, `${field}[${i}]`));
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) visit(v, `${field}.${k}`);
    }
  };

  for (const [key, value] of Object.entries(copy)) {
    // Internal bookkeeping, never shipped as copy. claim_violations especially:
    // its `fix` strings quote the offending phrases, so screening it would
    // report every violation a second time.
    if (key === "field_notes" || key === "claim_violations") continue;
    visit(value, key);
  }

  // A regulated device must carry safety and contraindications. This is on the
  // spec's pre-activation checklist and it is the one omission that is unsafe
  // rather than merely non-compliant, so it blocks: a TENS unit listed with no
  // contraindications reaches people with pacemakers and epilepsy.
  if (isStrict(opts) || opts?.tier === 2 || opts?.regulated) {
    const safety = [copy["safety_note"], copy["alivio_safety_note"]]
      .map((v) => (typeof v === "string" ? v.trim() : ""))
      .find(Boolean);
    if (!safety) {
      violations.push({
        field: "safety_note",
        severity: "block",
        category: "missing safety copy",
        match: "(empty)",
        context: "",
        fix:
          "This is a regulated device and it has no safety note. Safety and contraindications " +
          "are required for any device. Add them from the supplier data before pushing.",
      });
    }
  }

  // One exclamation mark maximum per product, and only if earned. Count only
  // shipped copy: the bookkeeping fields carry violation text and notes that
  // are never rendered, and counting them flagged products whose actual copy
  // was clean.
  const { field_notes: _fn, claim_violations: _cv, range_issues: _ri, ...shipped } = copy as Record<string, unknown>;
  const allText = JSON.stringify(shipped);
  const bangs = (allText.match(/!/g) ?? []).length;
  if (bangs > 1) {
    violations.push({
      field: "(whole product)",
      severity: "warn",
      category: "punctuation",
      match: `${bangs} exclamation marks`,
      context: "",
      fix: "One exclamation mark maximum per product, and only if earned. Remove the rest.",
    });
  }

  return { violations, blocking: violations.filter((v) => v.severity === "block") };
}

/**
 * Resolve the screen options for a product from its own data.
 *
 * `attributes.artg_number` is where a confirmed ARTG entry is recorded. Until
 * one is, a detected TENS/EMS/circulatory-compression product runs strict.
 */
export function screenOptionsFor(product: {
  title?: string | null;
  category?: string | null;
  attributes?: Record<string, unknown> | null;
}): ScreenOptions {
  const attrs = product.attributes ?? {};
  const artg =
    (attrs.artg_number as string | undefined) ??
    (attrs.artg as string | undefined) ??
    null;

  // A MANUAL OVERRIDE WINS. Inference is what wrongly put an acupressure mat on
  // the device tier, so a person must be able to set it outright:
  // attributes.claim_tier = 1 or 2.
  const manual = Number((attrs.claim_tier as number | string | undefined) ?? NaN);
  const manualTier: Tier | null = manual === 1 || manual === 2 ? (manual as Tier) : null;

  const text = [product.title ?? "", product.category ?? ""].join(" ");
  const detected: Tier = isRegulatedDevice(text) ? 2 : 1;

  return {
    tier: manualTier ?? detected,
    regulated: (manualTier ?? detected) === 2,
    artgNumber: artg && String(artg).trim() ? String(artg) : null,
  };
}

/** Human-readable reason for the tier, for the UI and the checklist. */
export function tierReason(product: {
  title?: string | null;
  category?: string | null;
  attributes?: Record<string, unknown> | null;
}): string {
  const attrs = product.attributes ?? {};
  const manual = Number((attrs.claim_tier as number | string | undefined) ?? NaN);
  if (manual === 1 || manual === 2) return `Tier ${manual}, set manually on the product`;
  const text = [product.title ?? "", product.category ?? ""].join(" ");
  if (isRegulatedDevice(text)) return "Tier 2, detected as a regulated device from its name";
  return "Tier 1, the normal rules (excluded goods)";
}

/**
 * The gate before anything reaches Shopify.
 *
 * Throws when the copy carries a blocking claim violation. This is deliberately
 * a hard stop rather than a warning: the automation creates DRAFT products for
 * a human to approve, and a therapeutic claim that reaches the draft is a claim
 * that can be published by someone who trusted the pipeline. Advisory (warn)
 * findings never block.
 *
 * Set HUB_CLAIM_ENFORCE=0 to downgrade to a logged warning. That exists for a
 * genuine emergency, not for routine use: turning it off ships the claim.
 */
export function assertPushable(
  copy: { claim_violations?: Violation[] } | null | undefined,
  label: string,
): void {
  const blocking = (copy?.claim_violations ?? []).filter((v) => v.severity === "block");
  if (!blocking.length) return;

  const detail = `${label}: ${blocking.length} blocking claim violation(s)\n${formatViolations(blocking)}`;
  if (process.env.HUB_CLAIM_ENFORCE === "0") {
    console.error(`[hub-claims] ENFORCEMENT DISABLED, pushing anyway — ${detail}`);
    return;
  }
  throw new Error(
    `Blocked: the copy makes a therapeutic claim and was not pushed.\n${detail}\n` +
      `Fix the copy (or the source data) and re-run. HUB_CLAIM_ENFORCE=0 overrides this.`,
  );
}

/** One-line-per-violation summary for logs. */
export function formatViolations(violations: Violation[]): string {
  return violations
    .map((v) => `  [${v.severity}] ${v.field} — ${v.category}: ${v.match}\n      ${v.fix}`)
    .join("\n");
}
