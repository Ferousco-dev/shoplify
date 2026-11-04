import { loadPrompt, render } from "@/lib/prompts";
import { claudeJson } from "@/lib/claude";
import { once, readCopyCache, writeCopyCache } from "@/lib/hub/copy-cache";
import { englishFacts, groundedCore } from "@/lib/hub/facts-en";
import { claudeInCooldown } from "@/lib/ai-cooldown";
import { getSupplierData } from "@/lib/hub/shot-prompt";
import { stripHumanOnlyFields } from "@/lib/hub/spec";
import { screenCopy, screenOptionsFor, formatViolations, type Violation } from "@/lib/hub/claims";
import { generationBrief, validateFields, formatIssues, type RangeIssue } from "@/lib/hub/validate";
import { generateSpoonCost } from "@/lib/hub/spoon-cost";

/**
 * Alivio "spoonie" brand / PDP copy for a hub product.
 *
 * The image pipeline used to write from raw Amazon manufacturer copy, so the
 * graphics came out in a generic marketplace voice with guessed usage. This
 * reuses the SAME generator the PDP flow uses (prompts/copy/copy_pdp_v1.md) on
 * the product's scraped 1688 + Amazon data, so the images are driven by the real
 * brand copy — spoonie voice + correct usage (how_to_use / use_cases). Cached
 * per SKU. Fails soft to {} so generation never blocks on the copy call.
 */

/**
 * The generated copy for one product.
 *
 * TWO TIERS, and the distinction matters:
 *
 *  1. SPEC FIELDS — the keys in METAFIELD_SPEC. These become the 35 product
 *     metafields, at the exact key and character range the spec sets. Five of
 *     them are human-only and never appear here.
 *  2. SUPPORTING — copy that feeds the product Description and the image
 *     graphics but is NOT a product-page field. safety_note is here because the
 *     spec requires safety and contraindications for a device but gives them no
 *     metafield, so they live in the Description.
 *
 * Keys are bare (hero_hook), never prefixed. The `alivio_` prefix and the
 * `custom` namespace are applied once, at the Shopify boundary in draft.ts.
 */
export type AlivioCopy = {
  // ── Spec fields ──
  product_subtitle?: string;
  hero_hook?: string;
  hero_description?: string;
  urgency_line?: string;
  energy_cost?: string;
  setup_time?: string;
  accessibility_notes?: string;
  benefit1_title?: string;
  benefit1_body?: string;
  benefit2_title?: string;
  benefit2_body?: string;
  benefit3_title?: string;
  benefit3_body?: string;
  benefit4_title?: string;
  benefit4_body?: string;
  why_this_helps?: string;
  /** Rich text. Written as paragraphs, serialised at the Shopify boundary. */
  how_it_works?: string[];
  /** Rich text. Written as list items. */
  whats_included?: string[];
  /** Rich text. Written as list items. */
  use_cases?: string[];
  vs_generic?: Array<{ label: string; alivio: string; generic: string }>;
  faq1_title?: string;
  faq1_body?: string;
  faq2_title?: string;
  faq2_body?: string;
  faq3_title?: string;
  faq3_body?: string;
  faq4_title?: string;
  faq4_body?: string;
  faq5_title?: string;
  faq5_body?: string;
  // NO founder_fave_*, founder_quote_short, spoonie_approved_reason or
  // why_we_chose_this. Those five are human-only: a founder's own words, a
  // community verdict, a statement about what the business did. Generating any
  // of them is a fabricated testimonial under Australian Consumer Law.
  // See HUMAN_ONLY_FIELDS in hub/spec.ts.

  // ── Shopify built-ins ──
  seo_title?: string;
  seo_description?: string;

  // ── Supporting: Description + image graphics, not metafields ──
  what_it_is?: string;
  how_to_use?: { steps?: string[]; spoonie_tip?: string };
  what_spoonies_love?: string[];
  specs_table?: Array<{ label: string; value: string }>;
  /** REQUIRED for a regulated device; rendered into the Description. */
  safety_note?: string;
  image_alt_text?: string[];

  // ── Bookkeeping ──
  field_notes?: Record<string, { inferred?: boolean; note?: string }>;
  /**
   * Claim-screen findings for this copy set. Populated at generation; anything
   * with severity "block" stops the Shopify push (see assertPushable).
   */
  claim_violations?: Violation[];
  /** Character-range and balance-rule findings. Advisory, surfaced to the reviewer. */
  range_issues?: RangeIssue[];
  /**
   * Set when energy_cost was deliberately left unwritten, so the reviewer can
   * tell "no spoon cost yet" from "this product does not need one".
   */
  spoon_cost_reason?: "NEEDS_BENEFIT_COPY" | "invalid" | "error";
  /** The spoon cost line matched one of the brief's examples verbatim. Check it. */
  spoon_cost_echoed_example?: boolean;
};

/** The four benefits as a list, for the image graphics that want them that way. */
export function topBenefits(c: AlivioCopy): string[] {
  return [1, 2, 3, 4]
    .map((n) => {
      const title = c[`benefit${n}_title` as keyof AlivioCopy] as string | undefined;
      const body = c[`benefit${n}_body` as keyof AlivioCopy] as string | undefined;
      return title && body ? `${title} - ${body}` : title || body || "";
    })
    .filter(Boolean);
}

/**
 * The client's P1 system prompt — verbatim from the master HTML prompt library.
 * Carries the voice rules that exist ONLY here (hedge phrasing, emoji cap,
 * heading limits, "do not invent specs").
 */
const PDP_SYSTEM = `You are Alivio's product page copywriter. Write warm, validating, spoonie-safe ecommerce copy at a 5th-grade reading level. Be practical, specific, and skimmable.

Hard rules:
- No medical claims. No promises. No "cure", "heal", "guaranteed".
- Use "may help", "designed to", "can be useful for" when needed.
- Avoid clinical tone and toxic positivity.
- Avoid em dashes. Use hyphens or rewrite.
- Minimal emojis (0-2 max): 💪 💖 🌿 🌈 💜 💚
- Keep headings short: max 4 words / 30 characters.
- Output must be ONLY valid JSON. No markdown. No commentary.
- ALWAYS use apify_1688 and apify_amazon as your primary source of truth. Do not invent specs, dimensions, or claims.
- NEVER invent a review, quote or testimonial, and never attribute words to Michelle, to Amanda, or to a customer. Never write founder_fave, founder_quote_short, spoonie_approved, spoonie_approved_reason or why_we_chose_this. A real person authors those. Inventing one breaches Australian Consumer Law.`;

const cache = new Map<string, AlivioCopy>();

type ProductArg = {
  id?: string | null;
  title?: string | null;
  sku?: string | null;
  category?: string | null;
  attributes?: Record<string, unknown> | null;
};

/** Bump when the prompt or its grounding rules change, so saved copy from the old rules is not served. */
const BRAND_COPY_VERSION = "v7";

export async function brandCopy(product: ProductArg): Promise<AlivioCopy> {
  const s0 = getSupplierData(product);
  const c0 = (s0?.copy ?? {}) as Record<string, unknown>;
  const base = s0?.sku || (product.sku as string | null) || (c0.title as string) || product.title || "default";
  // The key includes the owner's notes: editing them must produce new copy, not the saved copy.
  const notes = String(((product.attributes as { manual_vars?: { product_notes?: string } } | null | undefined)?.manual_vars?.product_notes) ?? "").trim();
  let h = 0;
  for (const ch of notes) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const key0 = `${base}|${BRAND_COPY_VERSION}|${h}`;
  const mem = variantCache.get(key0);
  if (mem) return mem;
  const saved = readCopyCache<AlivioCopy>(product.attributes, "brand_copy_cache", key0);
  if (saved) { variantCache.set(key0, saved); return saved; }
  return once(`brand:${product.id ?? key0}`, async () => {
    cache.delete(base); // the inner per-SKU cache must not answer for changed inputs
    const out = await brandCopyUncached(product);
    if (hasBrandCopy(out)) {
      variantCache.set(key0, out);
      await writeCopyCache(product.id, "brand_copy_cache", key0, out);
    }
    return out;
  });
}

const variantCache = new Map<string, AlivioCopy>();

/** Minimum English words of listing facts before the model is allowed to write the product's story. */
export const MIN_ENGLISH_FACT_WORDS = 30;

/**
 * How many English words of real facts we have for this product: listing copy, attribute values, and the
 * owner's own notes. Measured across the catalogue: listings with a real English description have 46-267
 * words; Chinese-only listings have 0-23. Below the threshold the model has nothing to ground on and
 * invents plausible copy (a pill organiser was described as a soft pillow that "cradles your body").
 */
export function englishFactWords(product: ProductArg, extra = ""): number {
  const s = getSupplierData(product);
  const c = (s?.copy ?? {}) as Record<string, unknown>;
  const notes = String(((product.attributes as { manual_vars?: { product_notes?: string } } | null | undefined)?.manual_vars?.product_notes) ?? "");
  const text = [c.title, c.description, ...((c.benefits as string[] | undefined) ?? []), ...((c.features as string[] | undefined) ?? []), c.specifications, JSON.stringify((s as { attributes?: unknown } | undefined)?.attributes ?? {}), notes, extra]
    .filter(Boolean)
    .join(" ")
    .replace(/"[^"]*":/g, " ");
  return (text.match(/[A-Za-z]{3,}/g) ?? []).length;
}

async function brandCopyUncached(product: ProductArg): Promise<AlivioCopy> {
  // Translate a Chinese listing into plain-English facts first (saved on the product); the model ignored
  // the raw Chinese specs and invented a different product each run.
  const factsEn = await englishFacts(product);
  // Facts at the very START and again at the very END of the prompt. In the middle of an 11,000-character
  // JSON blob they were ignored and the model wrote about whatever product it half-remembered for the
  // brand (a weighted lap pad, a heat pad, a laptop table) instead of a pill organiser.
  const ownerNotes = String(((product.attributes as { manual_vars?: { product_notes?: string } } | null | undefined)?.manual_vars?.product_notes) ?? "").trim();
  const factLines = [factsEn, ownerNotes].filter(Boolean).join(" ");
  const productAnchor = factLines
    ? `THE PRODUCT YOU ARE WRITING ABOUT (authoritative; nothing else is true of it):\n${factLines}\n\nEvery field below must describe THIS product only. Do not describe any other product, material or feature.\n\n`
    : "";
  const productReminder = factLines
    ? `\n\nREMINDER: the product is exactly this: ${factLines}\nWrite nothing that contradicts it, and do not mention fabrics, weights, warmth, vibration, fillings or batteries unless stated above. BE SPECIFIC: name what the product is (its real type, for example \"pill organiser\") in the hero description and at least two benefits, and use the real counts, size and material from the facts (for example \"28 compartments\", \"21.5 cm\", \"plastic\"). Vague lines like \"this product offers comfort and support\" are not acceptable.`
    : "";
  if (englishFactWords(product, factsEn) < MIN_ENGLISH_FACT_WORDS) {
    console.warn(
      `[hub-copy] ${product.sku ?? product.title}: only ${englishFactWords(product, factsEn)} English words of facts ` +
        `(need ${MIN_ENGLISH_FACT_WORDS}). Brand copy NOT generated: the model would invent it. ` +
        `Add a short product description on the Setup screen.`,
    );
    return {};
  }
  const s = getSupplierData(product);
  const copy = (s?.copy ?? {}) as Record<string, unknown>;
  const key =
    s?.sku || (product.sku as string | null) || (copy.title as string) || product.title || "default";
  const hit = cache.get(key);
  if (hit) return hit;

  const supplier = (product.attributes?.supplier ?? {}) as Record<string, unknown>;
  const ctx = {
    title: (copy.title as string) || product.title || "",
    category: product.category || "",
    attributes: (supplier.attributes as Record<string, unknown>) ?? {},
    description: [
      (copy.description as string) || "",
      factsEn ? `Translated listing facts (use these, they are accurate): ${factsEn}` : "",
      ((product.attributes as { manual_vars?: { product_notes?: string } } | null | undefined)?.manual_vars?.product_notes ?? "").trim()
        ? `Owner notes: ${(product.attributes as { manual_vars?: { product_notes?: string } }).manual_vars!.product_notes}`
        : "",
    ].filter(Boolean).join("\n\n"),
    apify_1688: supplier.alibaba1688 ?? null,
    apify_amazon: supplier.amazon ?? null,
    regulated_device: false as boolean,
    artg_number: "" as string,
    // Built from METAFIELD_SPEC so the instruction and the validator can never
    // disagree. The benefit fields are asked for at a NARROWED length rather
    // than the raw spec range: four titles each "18 to 22 characters" produces a
    // balanced grid, four at "12 to 24" produces a ragged one.
    field_brief: generationBrief(),
  };

  const screenOpts = screenOptionsFor(product);
  // Tell the generator up front rather than only repairing afterwards: a TENS or
  // EMS unit may describe the physical sensation and the object, and nothing
  // more, until an ARTG number is on file.
  ctx.regulated_device = !!screenOpts.regulated && !screenOpts.artgNumber;
  ctx.artg_number = screenOpts.artgNumber ?? "";

  let result: AlivioCopy = {};
  try {
    const tmpl = await loadPrompt("copy/copy_pdp_v1.md");
    const rendered = render(tmpl.body, ctx);

    const generate = async (repairNote?: string) => {
      // P1 system prompt + pinned Claude model (model_hint). NOTE: the provider
      // fallback chain stays enabled on purpose — with the Anthropic account
      // unfunded, exempting this call would kill copy generation entirely; the
      // P1 rules travel in `system`, which every fallback provider also receives.
      const out = await claudeJson<AlivioCopy>({
        system: PDP_SYSTEM,
        model: String(tmpl.meta.model_hint ?? "") || undefined,
        prompt: (repairNote ? `${rendered}\n\n${repairNote}` : rendered).replace(/^/, productAnchor) + productReminder,
        maxTokens: 16000,
        temperature: 0.3,
      });
      // The prompt no longer asks for the human-only fields, but a model that
      // invents one anyway must never reach Shopify. This is the single
      // chokepoint every consumer goes through (images, draft, preview), so it
      // is enforced here in code and not left to the prompt: the consequence is
      // legal, not cosmetic. Loud, because a model doing this is worth knowing.
      const stripped = stripHumanOnlyFields(out as Record<string, unknown>);
      if (stripped.removed.length) {
        console.warn(
          `[hub-copy] ${key}: model returned human-only field(s) and they were DISCARDED ` +
            `(fabricated testimonial risk): ${stripped.removed.join(", ")}`,
        );
      }
      return stripped.copy as AlivioCopy;
    };

    result = await generate();
    // When Claude is not doing the writing (unfunded, in cooldown, or AI_TEXT_PROVIDER=gemini), Gemini's
    // answer to the big brand prompt is generic and ignores the product. Overwrite the product-specific
    // core with a short, fact-first pass. Length and claim checks below still apply to the merged copy.
    if ((process.env.AI_TEXT_PROVIDER === "gemini" || claudeInCooldown()) && factLines) {
      const core = await groundedCore(factLines);
      if (Object.keys(core).length) result = { ...result, ...core } as AlivioCopy;
    }

    // Claim screen. One repair attempt with the violations fed back, because a
    // model that made a therapeutic claim usually fixes it when shown exactly
    // which phrase pointed at which condition. Anything still blocking after
    // that is carried on the object and stops the Shopify push — it is not
    // silently dropped, because a human needs to see and fix it.
    let screened = screenCopy(result as Record<string, unknown>, screenOpts);
    if (screened.blocking.length) {
      console.warn(
        `[hub-copy] ${key}: ${screened.blocking.length} blocking claim violation(s), retrying once:\n` +
          formatViolations(screened.blocking),
      );
      const note =
        `CLAIM VIOLATIONS in your previous answer. Rewrite the whole JSON, fixing every one:\n` +
        screened.blocking.map((v) => `- ${v.field}: ${v.fix}`).join("\n") +
        `\n\nThe rule: naming a condition is fine, claiming to act on it is not. You may say who the ` +
        `product suits and what it physically does. Return the full JSON again.`;
      try {
        const retry = await generate(note);
        const retryScreen = screenCopy(retry as Record<string, unknown>, screenOpts);
        // Keep the retry only if it is genuinely better.
        if (retryScreen.blocking.length < screened.blocking.length) {
          result = retry;
          screened = retryScreen;
        }
      } catch (e) {
        console.error(`[hub-copy] ${key}: claim repair retry failed: ${(e as Error).message?.slice(0, 200)}`);
      }
    }

    // Character ranges and the balance rule.
    //
    // Repaired FIELD BY FIELD rather than by re-rendering the whole document.
    // Asking a model to "rewrite the whole JSON, fixing the lengths" does not
    // converge — it rewrites everything and lands out of range somewhere else,
    // which is exactly what happened on the live runs (benefit titles came back
    // 18, 19, 15, 12 against a tolerance of 3). A short, closed request naming
    // each field, its current length and its exact target is a much smaller
    // problem, and the answer can be merged without disturbing anything that
    // was already correct.
    let issues = validateFields(result as unknown as Record<string, unknown>);
    for (let round = 1; round <= 3 && issues.length; round++) {
      const fixable = issues.filter((i) => i.field !== "(whole product)" && !i.field.includes("*"));
      const balance = issues.filter((i) => i.kind === "balance");
      if (!fixable.length && !balance.length) break;

      const asks = fixable.map((i) => {
        const cur = (result as unknown as Record<string, unknown>)[i.field];
        const target = Math.round((i.min + i.max) / 2);
        // Say the shape back, so a list field is returned as a list. A string
        // where an array belongs is dropped by the merge below.
        const shape = Array.isArray(cur)
          ? ` Return it as a JSON array of strings, as it is now.`
          : "";
        const how =
          i.kind === "short"
            ? ` It is too SHORT: add real detail from the product data, do not pad.`
            : i.kind === "long"
              ? ` It is too LONG: cut a clause, do not truncate mid sentence.`
              : "";
        return `"${i.field}": currently ${i.actual} characters, must be ${i.min}-${i.max}. Aim for ${target}.${how}${shape} Current value: ${JSON.stringify(cur)}`;
      });
      // The grid rule needs all four rewritten together or they cannot match.
      for (const b of balance) {
        const kind = b.field.includes("title") ? "title" : "body";
        const target = kind === "title" ? "20" : "90";
        asks.push(
          `The four benefit ${kind}s must all be within 3 characters of each other. ` +
            `Rewrite ALL FOUR to ${target} characters each: ` +
            [1, 2, 3, 4].map((n) => `"benefit${n}_${kind}"`).join(", "),
        );
      }

      const note =
        `Your previous answer had fields at the wrong length. Return ONLY a JSON object ` +
        `containing the fields listed below, rewritten to the stated length. Change nothing else, ` +
        `and do not return any other key.\n\n${asks.join("\n")}\n\n` +
        `Count characters. Do not pad with filler to reach a minimum and do not truncate ` +
        `mid-sentence to reach a maximum: rewrite the line so it lands naturally.`;

      let patch: Partial<AlivioCopy>;
      try {
        patch = await claudeJson<Partial<AlivioCopy>>({
          system: PDP_SYSTEM,
          // The facts travel with every rewrite, or a length repair swaps specific copy for generic filler.
          prompt: productAnchor + note + productReminder,
          maxTokens: 3000,
          temperature: 0.2,
        });
      } catch (e) {
        console.error(`[hub-copy] ${key}: length repair round ${round} failed: ${(e as Error).message?.slice(0, 160)}`);
        break;
      }

      // Merge only the fields we asked about, and only when they help.
      //
      // ARRAYS COUNT. how_it_works, whats_included and use_cases are lists, and
      // an earlier version only merged strings, so their repairs were silently
      // discarded and those three could never be fixed. whats_included failed
      // its minimum in every single run because of it.
      const merged = { ...(result as Record<string, unknown>) };
      for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          merged[k] = v.trim();
        } else if (Array.isArray(v)) {
          const items = v.map((x) => String(x ?? "").trim()).filter(Boolean);
          if (items.length) merged[k] = items;
        }
      }
      const mergedIssues = validateFields(merged);
      const mergedScreen = screenCopy(merged, screenOpts);
      if (mergedIssues.length < issues.length && mergedScreen.blocking.length <= screened.blocking.length) {
        result = merged as AlivioCopy;
        issues = mergedIssues;
        screened = mergedScreen;
      } else {
        break; // not improving — stop rather than burn another call
      }
    }
    if (issues.length) {
      console.warn(`[hub-copy] ${key}: ${issues.length} range/balance issue(s) remain:\n${formatIssues(issues)}`);
    }
    result.range_issues = issues;

    // ── The spoon cost line, LAST ─────────────────────────────────
    //
    // Deliberately after the claim screen and the length repairs, because its
    // second clause is read out of the FINAL benefit copy — running it earlier
    // would source it from a benefit that a later repair round then rewrote.
    //
    // Never throws and never stores a guess. A product whose benefits are
    // missing, or whose line will not come back in the client's format after
    // three attempts, is left with no energy_cost at all: an empty accordion
    // row is recoverable, an authoritative-looking wrong number is not.
    try {
      const spoon = await generateSpoonCost(
        { title: ctx.title },
        result,
        { therapeutic: !!screenOpts.regulated },
      );
      if (spoon.line) {
        result.energy_cost = spoon.line;
        if (spoon.echoedExample) {
          result.spoon_cost_echoed_example = true;
          console.warn(
            `[hub-copy] ${key}: spoon cost line matches one of the brief's examples word for ` +
              `word. Kept (it may well be right for this product) but CHECK IT: ${spoon.line}`,
          );
        }
      } else {
        delete result.energy_cost;
        console.warn(
          `[hub-copy] ${key}: energy_cost NOT written (${spoon.reason}). ` +
            `The spoon cost accordion will be empty for this product:\n` +
            (spoon.issues ?? []).map((i) => `  - ${i}`).join("\n"),
        );
      }
      result.spoon_cost_reason = spoon.line ? undefined : spoon.reason;
    } catch (e) {
      // generateSpoonCost handles its own failures; this is belt and braces so
      // an unexpected throw cannot take down copy that is otherwise complete.
      delete result.energy_cost;
      console.error(`[hub-copy] ${key}: spoon cost pass threw: ${(e as Error).message?.slice(0, 200)}`);
    }

    if (screened.violations.length) {
      console.warn(
        `[hub-copy] ${key}: ${screened.blocking.length} blocking / ` +
          `${screened.violations.length - screened.blocking.length} advisory claim issue(s):\n` +
          formatViolations(screened.violations),
      );
    }
    result.claim_violations = screened.violations;
  } catch (e) {
    // Loud on purpose. A silent {} here is indistinguishable from "this product
    // legitimately has no copy": the PDP renders empty, the benefit/review
    // graphics fall back to generic text, and nothing anywhere says why.
    console.error(
      `[hub-copy] PDP copy generation FAILED for ${key} — listing copy, SEO and the ` +
        `text graphics will fall back to generic content: ${(e as Error).message?.slice(0, 300)}`,
    );
    result = {};
  }
  // Only cache a real result. Caching {} after a transient failure would pin the
  // whole SKU's ~21-shot set to generic copy (no spoonie voice / guessed usage)
  // for the process lifetime, from one recoverable blip.
  result = coerceListFields(result);
  if (hasBrandCopy(result)) cache.set(key, result);
  return result;
}

/**
 * A fallback model (Gemini, when the Anthropic account is unfunded) sometimes returns a list field as a
 * single string, or as an object. Everything downstream calls .join on these, so make them real arrays
 * at the one exit every consumer goes through.
 */
function coerceListFields(copy: AlivioCopy): AlivioCopy {
  const c = copy as Record<string, unknown>;
  for (const k of ["how_it_works", "whats_included", "use_cases", "what_spoonies_love"]) {
    const v = c[k];
    if (v == null || Array.isArray(v)) continue;
    if (typeof v === "string") {
      c[k] = v.split(/\n+|;\s*|(?:^|\s)[-•*]\s+/).map((x) => x.trim()).filter(Boolean);
    } else if (typeof v === "object") {
      c[k] = Object.values(v as Record<string, unknown>).filter((x): x is string => typeof x === "string");
    } else {
      delete c[k];
    }
  }
  return copy;
}

/** True when the brand copy has enough to drive image copy/usage. */
export function hasBrandCopy(c: AlivioCopy): boolean {
  return !!(
    c.benefit1_title ||
    c.how_to_use?.steps?.length ||
    c.hero_description ||
    c.use_cases?.length
  );
}
