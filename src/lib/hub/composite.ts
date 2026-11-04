import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TEXT_COMPOSITED_SHOTS, type ShotSpec } from "@/lib/hub/shots";
import { brandPunctuation } from "@/lib/hub/brand";
import type { SupplierData } from "@/lib/hub/shot-prompt";
import { hasBrandCopy, topBenefits, type AlivioCopy } from "@/lib/hub/brand-copy";
import { claudeText } from "@/lib/claude";
import { hasBuyerPrompt, textModelReady } from "@/lib/hub/buyer-prompts";

/**
 * Programmatic recreation of the PDF's Group-4 "Features" PeelKit templates.
 *
 * The engine renders a flat pastel background with the real product; we then
 * composite the exact template copy in code. The copy is data-driven — filled
 * from the product's own Amazon copy via one cached Claude call — so it is
 * NEVER hardcoded to a specific product, always correctly spelled, and (for a
 * wellness device) never invents efficacy/medical statistics.
 */

const INK = "#1e2a26";
const FOREST = "#14413c";
const LAV = "#e5d2ee";
const DISCLAIMER = "Not medical advice. Follow all instructions included with the product.";
const DISCLAIMER2 = "Speak to your doctor before use if unsure.";
// Client brand font is Nunito (per the LAUNCH-tab text templates); fall back
// through friendly sans-serifs so rendering never breaks if Nunito is absent.
const FONT = "Nunito, 'Helvetica Neue', Arial, sans-serif";

/**
 * Make the bundled Nunito TTFs visible to sharp's SVG renderer (librsvg, which
 * resolves fonts through fontconfig). The serverless runtime ships NO fonts, so
 * without this every glyph rendered as a □ box: the empty UGC title plate and
 * the garbled labels. fontconfig reads its config at first use, so this must run
 * before sharp is first loaded. Idempotent.
 */
let fontsReady = false;
function ensureFonts(): void {
  if (fontsReady) return;
  fontsReady = true;
  try {
    const dir = path.join(process.cwd(), "fonts");
    if (!fs.existsSync(dir)) return;
    const cache = path.join(os.tmpdir(), "alivio-fontconfig-cache");
    fs.mkdirSync(cache, { recursive: true });
    const conf = path.join(os.tmpdir(), "alivio-fonts.conf");
    fs.writeFileSync(
      conf,
      `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${dir}</dir><cachedir>${cache}</cachedir></fontconfig>`,
    );
    process.env.FONTCONFIG_FILE = conf;
    process.env.FONTCONFIG_PATH = os.tmpdir();
  } catch (e) {
    console.error("[composite] font setup failed:", (e as Error).message);
  }
}

// ── Data-driven template copy ─────────────────────────────────────────────────

export type TemplateCopy = {
  benefits: { headline: string; items: string[] };
  stats: { headline: string; panels: { value: string; label: string; sub: string }[] };
  statement: { eyebrow: string; line1: string; line2: string };
  reviews: { header: string; cards: string[] };
  lifestyle: { hook: string; headline: string; sub: string; captions: string[] };
};

const TEMPLATE_SYSTEM = `You write short ad-graphic copy for Alivio, a wellness brand BY / FOR / WITH "spoonies" (people who ration limited daily energy due to chronic illness, disability, or a mental-health condition) AND their family members and carers.
VOICE (for headlines, benefits, callouts, hooks, captions) — match the client's spoonie brand voice EXACTLY:
- Warm, validation-first, direct, conversational, permission-giving, gently witty, spoonie-centric, gentle strength. Anti-ableist. Never toxic positivity.
- HOOK-FIRST: lead with the emotional payoff or hook, not the product name. Short punchy sentences, "you" language, 5th-grade reading level.
- NEVER use the words cure, heal, guarantee, miracle. NEVER use the phrases "just push through", "everyone has the same 24 hours", "it's all in your head".
- No medical promises — hedge with "may help", "designed to", "can be useful for" near any claim. Avoid em dashes entirely (comma, full stop, or rewrite).
- PREFER the provided brand copy's hero hook, benefits, and phrasing verbatim when given — do not water it into generic AI marketing speak. (Stat values / specs stay factual.)
You are given ONE product's details (brand copy preferred, manufacturer facts for specs). Return ONLY compact JSON matching this exact shape:
{
 "benefits": { "headline": "<=8 words", "items": ["<=3 words","<=3 words","<=3 words","<=3 words"] },
 "stats": { "headline": "<=6 words", "panels": [ {"value":"<short factual value>","label":"<=4 words","sub":"<=6 words"}, x4 ] },
 "statement": { "eyebrow":"<=4 words", "line1":"<=5 words", "line2":"<=5 words" },
 "reviews": { "header":"<=4 words", "cards": ["<=10 words","<=10 words","<=10 words"] },
 "lifestyle": { "hook":"<=3 words punchy", "headline":"<=6 words", "sub":"<=14 words", "captions": ["<=3 words","<=3 words","<=3 words"] }
}
Rules:
- Use ONLY facts present in the product details. Describe THIS product (use its real name/type — never another product's name).
- stats.panels = FACTUAL specs only: sizes, counts, modes, weight, materials, battery/times, coverage. NEVER invent success rates, percentages, efficacy, or medical outcome claims.
- reviews.header + reviews.cards = a FEATURE card, never a testimonial card. The product has never been sold, so there are no customers and no reviews to show. Cards are 3 short factual statements about what the product IS or DOES physically (e.g. "Takes minutes to set up", "Fits in a handbag"). NEVER phrase one as something a person said, never a named quote, never a rating, never a number you were not given. Do not use the word "review" in the header.
- lifestyle.hook = a punchy 2-3 word phrase; headline = a short benefit line; sub = one supporting sentence; captions = 3 tiny use-context labels (e.g. "Wear it anywhere","Simple to use","Adjustable comfort"). From real product benefits/features only.
- No markdown, no quotes inside values, no trailing commentary. JSON only.`;

const cache = new Map<string, TemplateCopy>();

function firstN<T>(arr: T[] | undefined, n: number, fill: (i: number) => T): T[] {
  const out = (arr ?? []).slice(0, n);
  for (let i = out.length; i < n; i++) out.push(fill(i));
  return out;
}

const stripCjk = (t: string) => t.replace(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]+/g, "").replace(/\s{2,}/g, " ").trim();

function fallbackCopy(supplier: SupplierData, brand?: AlivioCopy): TemplateCopy {
  const copy = supplier.copy ?? {};
  const b = (brand ?? {}) as Record<string, unknown>;
  const bStr = (k: string) => stripCjk(String(b[k] ?? ""));
  // Prefer the product's own English brand copy over a raw (often Chinese) supplier title.
  const name = stripCjk(copy.title || "") || bStr("benefit1_title") || "Your everyday essential";
  const brandTitles = [1, 2, 3, 4].map((n) => bStr(`benefit${n}_title`)).filter(Boolean);
  const brandBodies = [1, 2, 3, 4].map((n) => bStr(`benefit${n}_body`)).filter(Boolean);
  const benefits = copy.benefits ?? [];
  const features = copy.features ?? [];
  const dims = supplier.dimensions?.summary;
  return {
    benefits: {
      headline: "Everything you need",
      items: firstN(
        (brandTitles.length ? brandTitles : benefits.map((b) => b.split(/[.,;–-]/)[0].trim().split(/\s+/).slice(0, 3).join(" "))),
        4,
        () => "Thoughtful design",
      ),
    },
    stats: {
      headline: "Product at a glance",
      panels: firstN(
        [
          dims ? { value: dims.split(",")[0] || dims, label: "Dimensions", sub: "" } : null,
          copy.brand ? { value: copy.brand, label: "Brand", sub: "" } : null,
          ...(features.slice(0, 2).map((f) => ({ value: "✓", label: f.split(/\s+/).slice(0, 3).join(" "), sub: "" }))),
        ].filter(Boolean) as TemplateCopy["stats"]["panels"],
        4,
        () => ({ value: "✓", label: "Quality made", sub: "" }),
      ),
    },
    statement: {
      eyebrow: copy.brand || "Wellness",
      line1: name.split(/\s+/).slice(0, 4).join(" "),
      // Neutral. This used to say "Drug-free relief" - a quasi-therapeutic
      // claim drawn unscreened onto WHATEVER product hit the fallback path.
      line2: "Made for gentle days",
    },
    reviews: {
      // NOT "Reviews for X". This product has never been sold, so a card headed
      // "Reviews" presents feature statements as customer quotes — a fabricated
      // testimonial in picture form, which breaches Australian Consumer Law the
      // same way an invented written review does. The spec's fix is to reframe
      // the card as a feature. Confirm the final wording with the client.
      header: "Why it helps",
      cards: firstN(
        (brandBodies.length ? brandBodies : benefits).map((b) => b.split(/[.,;–-]/)[0].trim().split(/\s+/).slice(0, 9).join(" ")),
        3,
        () => "Simple to use every day",
      ),
    },
    lifestyle: {
      hook: bStr("hero_hook") || "Relief anywhere",
      headline: bStr("hero_hook") || name.split(/\s+/).slice(0, 5).join(" "),
      sub: (bStr("hero_description").split(/[.!?]/)[0] || benefits[0] || "").slice(0, 70) || "Comfort and relief, wherever you need it.",
      captions: firstN(
        features.map((f) => f.split(/[.,;–-]/)[0].trim().split(/\s+/).slice(0, 3).join(" ")),
        3,
        (i) => ["Wear it anywhere", "Simple to use", "Adjustable comfort"][i],
      ),
    },
  };
}

/** Fill the Group-4 template slots from the real product copy. Cached per SKU. */
/**
 * Card copy from the buyer copy map: the same grounded, claim-checked text the benefits and stats cards use.
 * Preferred over brand copy, which invented pillow claims for a pill organiser from a Chinese-only listing.
 */
function fromBuyer(supplier: SupplierData, buyer: Record<string, string>): TemplateCopy | null {
  const g = (k: string) => stripCjk(String(buyer[`copy.${k}`] ?? ""));
  const titles = [1, 2, 3, 4].map((n) => g(`item_${n}_title`)).filter(Boolean);
  if (titles.length < 3 && !g("headline")) return null;
  const fb = fallbackCopy(supplier);
  const descs = [1, 2, 3, 4].map((n) => g(`item_${n}_description`) || g(`feature_${n}_text`) || g(`item_${n}_title`)).filter(Boolean);
  const stats = [1, 2, 3, 4].map((n) => ({ value: g(`stat_${n}_value`), label: g(`stat_${n}_context`), sub: g(`stat_${n}_benefit`) })).filter((p) => p.value);
  const join = (a: string, b: string) => [a, b].filter(Boolean).join(" ");
  return {
    benefits: { headline: g("headline") || fb.benefits.headline, items: firstN(titles, 4, (i) => fb.benefits.items[i]) },
    stats: { headline: g("headline") || fb.stats.headline, panels: firstN(stats, 4, (i) => fb.stats.panels[i]) },
    statement: {
      eyebrow: join(g("line_1_part_1"), g("line_1_part_2")) || fb.statement.eyebrow,
      line1: join(g("line_2_part_1"), g("line_2_part_2")) || fb.statement.line1,
      line2: join(g("line_3_part_1"), g("line_3_part_2")) || fb.statement.line2,
    },
    reviews: { header: fb.reviews.header, cards: firstN(descs.map((d) => d.split(/[.;]/)[0].trim()).slice(0, 3), 3, (i) => fb.reviews.cards[i]) },
    lifestyle: {
      hook: g("headline_1") || g("headline") || fb.lifestyle.hook,
      headline: g("headline") || fb.lifestyle.headline,
      // One short sentence: a long subhead ran out of the title card's plate.
      sub: (() => {
        const first = g("sub_headline").split(/(?<=[.!?])\s/)[0] || "";
        if (first.length <= 120) return first.trim() || fb.lifestyle.sub;
        // Cut at a word boundary, never mid-word.
        const cut = first.slice(0, 120);
        return (cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:\s]+$/, "") + ".").trim();
      })(),
      captions: firstN([g("panel_1_label"), g("panel_2_label"), g("panel_3_headline")].filter(Boolean), 3, (i) => fb.lifestyle.captions[i]),
    },
  };
}

export async function getTemplateCopy(
  supplier: SupplierData,
  brand?: AlivioCopy,
  buyer?: Record<string, string>,
): Promise<TemplateCopy> {
  const key = (supplier.sku || supplier.copy?.title || "default") + (brand ? ":b" : "") + (buyer ? ":buyer" : "");
  const hit = cache.get(key);
  if (hit) return hit;

  if (buyer) {
    const fromB = fromBuyer(supplier, buyer);
    if (fromB) { cache.set(key, fromB); return fromB; }
  }

  // When the product already has validated brand copy, build the cards from it. A second AI call from a
  // thin or Chinese listing invented claims ("cradles your body", "removable washable cover" on a pill
  // organiser), and it cost an extra model round trip per card.
  if (brand && hasBrandCopy(brand)) {
    const fromBrand = fallbackCopy(supplier, brand);
    cache.set(key, fromBrand);
    return fromBrand;
  }

  const copy = supplier.copy ?? {};
  const b = brand ?? {};
  const brandBenefits = [
    ...topBenefits(b),
    ...(b["what_spoonies_love"] ?? []),
  ];
  const block = [
    copy.title ? `Product: ${copy.title}` : "",
    copy.brand ? `Brand: ${copy.brand}` : "",
    b["hero_hook"] ? `Brand hook (spoonie voice): ${b["hero_hook"]}` : "",
    b["hero_description"] ? `Brand description: ${b["hero_description"]}` : "",
    brandBenefits.length
      ? `Brand benefits (spoonie voice — use these): ${brandBenefits.join("; ")}`
      : copy.benefits?.length
        ? `Benefits: ${copy.benefits.join("; ")}`
        : "",
    b["use_cases"]?.length ? `Use cases: ${b["use_cases"].join("; ")}` : "",
    copy.features?.length ? `Features: ${copy.features.join("; ")}` : "",
    copy.specifications ? `Specifications: ${copy.specifications}` : "",
    supplier.dimensions?.summary ? `Dimensions: ${supplier.dimensions.summary}` : "",
    copy.description ? `Description: ${copy.description.slice(0, 600)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  let result: TemplateCopy;
  try {
    const text = await claudeText({
      system: TEMPLATE_SYSTEM,
      prompt: `${block}\n\nReturn the JSON.`,
      // Generous: a fallback model that spends tokens thinking returned truncated JSON at 700.
      maxTokens: 2000,
      temperature: 0.2,
    });
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = m ? (JSON.parse(m[0]) as Partial<TemplateCopy>) : {};
    const fb = fallbackCopy(supplier, brand);
    result = {
      benefits: {
        headline: parsed.benefits?.headline || fb.benefits.headline,
        items: firstN(parsed.benefits?.items, 4, (i) => fb.benefits.items[i]),
      },
      stats: {
        headline: parsed.stats?.headline || fb.stats.headline,
        panels: firstN(parsed.stats?.panels, 4, (i) => fb.stats.panels[i]),
      },
      statement: {
        eyebrow: parsed.statement?.eyebrow || fb.statement.eyebrow,
        line1: parsed.statement?.line1 || fb.statement.line1,
        line2: parsed.statement?.line2 || fb.statement.line2,
      },
      reviews: {
        // Header is always the fallback so the template framing stays fixed and
        // a model can never relabel this card as reviews or testimonials.
        header: fb.reviews.header,
        // Strip any quotation marks the model wrapped a card in: a quoted
        // statement reads as something a customer said.
        cards: firstN(parsed.reviews?.cards, 3, (i) => fb.reviews.cards[i]).map((c) =>
          String(c).replace(/[“”"'']/g, "").trim(),
        ),
      },
      lifestyle: {
        hook: parsed.lifestyle?.hook || fb.lifestyle.hook,
        headline: parsed.lifestyle?.headline || fb.lifestyle.headline,
        sub: parsed.lifestyle?.sub || fb.lifestyle.sub,
        captions: firstN(parsed.lifestyle?.captions, 3, (i) => fb.lifestyle.captions[i]),
      },
    };
    cache.set(key, result);
  } catch {
    // Do NOT cache the fallback: one failed AI call used to pin placeholder text ("the product") on every
    // later card for the life of the process.
    result = fallbackCopy(supplier, brand);
  }
  return result;
}

// ── SVG helpers ───────────────────────────────────────────────────────────────

function esc(s: string): string {
  // brandPunctuation first: every drawn string is escaped, so this is the one
  // place guaranteed to catch a dash whether or not it went through wrap().
  // It only touches em/en dashes, never the hyphen, so "on-the-go" is safe.
  return brandPunctuation(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function wrap(text: string, fontSize: number, maxWidth: number): string[] {
  const maxChars = Math.max(6, Math.floor(maxWidth / (fontSize * 0.55)));
  const words = brandPunctuation(text).split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= maxChars) cur += " " + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function tspanLines(lines: string[], x: number, y: number, lh: number, attrs: string): string {
  return lines.map((l, i) => `<text x="${x}" y="${y + i * lh}" ${attrs}>${esc(l)}</text>`).join("");
}
function icon(name: string, x: number, y: number, s: number, colour: string): string {
  const g = `transform="translate(${x},${y}) scale(${s / 24})" fill="none" stroke="${colour}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`;
  const paths: Record<string, string> = {
    pill: `<rect x="3" y="8" width="18" height="8" rx="4"/><line x1="12" y1="8" x2="12" y2="16"/>`,
    bag: `<rect x="4" y="8" width="16" height="11" rx="2"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>`,
    gear: `<circle cx="12" cy="12" r="3.2"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M17.7 6.3l-1.4 1.4M7.7 16.3l-1.4 1.4"/>`,
    battery: `<rect x="3" y="8" width="16" height="9" rx="2"/><line x1="21" y1="11" x2="21" y2="14"/><line x1="7" y1="12.5" x2="12" y2="12.5"/>`,
  };
  return `<g ${g}>${paths[name] ?? ""}</g>`;
}
function frame(W: number, H: number, inner: string): string {
  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}
/**
 * A soft cream scrim drawn BEHIND a block of copy. The AI base image often lets
 * the (frequently dark) product bleed into the text column, which made overlaid
 * copy unreadable (e.g. benefit bullets swallowed by a black belt). A translucent
 * rounded panel guarantees legibility regardless of where the product lands,
 * while still letting the pastel scene read through.
 */
function softPanel(x: number, y: number, w: number, h: number, r: number, opacity = 0.86): string {
  return `<rect x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" rx="${Math.round(r)}" fill="#faf5ea" fill-opacity="${opacity}"/>`;
}
function footer(W: number, H: number, line1: string, line2?: string): string {
  const fs = Math.round(W * 0.015);
  const halo = `stroke="#ffffff" stroke-width="${Math.max(2, Math.round(fs * 0.3))}" stroke-opacity="0.75" paint-order="stroke"`;
  const parts = [
    `<text x="${Math.round(W / 2)}" y="${Math.round(H * 0.955)}" font-family="${FONT}" font-size="${fs}" fill="#5b6b64" text-anchor="middle" ${halo}>${esc(line1)}</text>`,
  ];
  if (line2) parts.push(`<text x="${Math.round(W / 2)}" y="${Math.round(H * 0.98)}" font-family="${FONT}" font-size="${fs}" fill="#5b6b64" text-anchor="middle" ${halo}>${esc(line2)}</text>`);
  return parts.join("");
}

// ── Template renderers (now data-driven) ─────────────────────────────────────

const BENEFIT_ICONS = ["pill", "bag", "gear", "battery"];

function renderBenefits(W: number, H: number, tc: TemplateCopy): string {
  const m = Math.round(W * 0.06);
  const hSize = Math.round(W * 0.052);
  const head = wrap(tc.benefits.headline, hSize, W * 0.44);
  let y = Math.round(H * 0.16);
  const hLh = Math.round(hSize * 1.12);
  const textParts = [tspanLines(head, m, y, hLh, `font-family="${FONT}" font-size="${hSize}" font-weight="800" fill="${FOREST}"`)];
  y += head.length * hLh + Math.round(H * 0.05);
  const iSize = Math.round(W * 0.032);
  const rowH = Math.round(H * 0.09);
  tc.benefits.items.slice(0, 4).forEach((label, i) => {
    const ry = y + i * rowH;
    textParts.push(icon(BENEFIT_ICONS[i % BENEFIT_ICONS.length], m, ry - iSize, iSize, FOREST));
    textParts.push(`<text x="${m + iSize + Math.round(W * 0.02)}" y="${ry}" font-family="${FONT}" font-size="${Math.round(W * 0.026)}" fill="${INK}">${esc(label)}</text>`);
  });
  // Scrim first, behind the whole left column (headline + 4 bullet rows), then text.
  const panelTop = Math.round(H * 0.16) - hLh;
  const panelBottom = y + 3 * rowH + Math.round(H * 0.025);
  const panel = softPanel(W * 0.03, panelTop, W * 0.52, panelBottom - panelTop, W * 0.03);
  return frame(W, H, [panel, ...textParts, footer(W, H, DISCLAIMER)].join(""));
}

function renderStats(W: number, H: number, tc: TemplateCopy): string {
  const m = Math.round(W * 0.05);
  const bw = Math.round(W * 0.56);
  const ph = Math.round(H * 0.115);
  const gap = Math.round(H * 0.02);
  let y = Math.round(H * 0.3);
  const parts = [
    // (No full-canvas border — the client's survey template uses a clean bg with
    // soft organic rounded stat panels, no frame.)
    ...wrap(tc.stats.headline, Math.round(W * 0.05), bw).map(
      (l, i) => `<text x="${m}" y="${Math.round(H * 0.14) + i * Math.round(W * 0.055)}" font-family="${FONT}" font-size="${Math.round(W * 0.05)}" font-weight="800" fill="${FOREST}">${esc(l)}</text>`,
    ),
  ];
  for (const p of tc.stats.panels.slice(0, 4)) {
    parts.push(`<rect x="${m}" y="${y}" width="${bw}" height="${ph}" rx="${Math.round(ph * 0.32)}" fill="${LAV}" fill-opacity="0.85"/>`);
    const long = String(p.value).length > 4;
    const vSize = long ? Math.round(W * 0.028) : Math.round(W * 0.045);
    parts.push(`<text x="${m + Math.round(W * 0.025)}" y="${y + ph / 2 + vSize * 0.32}" font-family="${FONT}" font-size="${vSize}" font-weight="800" fill="${FOREST}">${esc(p.value)}</text>`);
    const lx = m + Math.round(W * (long ? 0.28 : 0.2));
    parts.push(`<text x="${lx}" y="${y + ph / 2 - (p.sub ? Math.round(H * 0.012) : -Math.round(H * 0.004))}" font-family="${FONT}" font-size="${Math.round(W * 0.024)}" font-weight="700" fill="${INK}">${esc(p.label)}</text>`);
    if (p.sub) parts.push(`<text x="${lx}" y="${y + ph / 2 + Math.round(H * 0.028)}" font-family="${FONT}" font-size="${Math.round(W * 0.019)}" fill="${INK}">${esc(p.sub)}</text>`);
    y += ph + gap;
  }
  parts.push(footer(W, H, DISCLAIMER, DISCLAIMER2));
  return frame(W, H, parts.join(""));
}

function renderStatement(W: number, H: number, tc: TemplateCopy): string {
  const cx = Math.round(W / 2);
  const halo = `stroke="#ffffff" stroke-width="${Math.round(W * 0.006)}" stroke-opacity="0.55" paint-order="stroke"`;
  const parts = [
    `<text x="${cx}" y="${Math.round(H * 0.14)}" font-family="${FONT}" font-size="${Math.round(W * 0.03)}" fill="${INK}" text-anchor="middle" ${halo}>${esc(tc.statement.eyebrow)}</text>`,
    `<text x="${cx}" y="${Math.round(H * 0.23)}" font-family="${FONT}" font-size="${Math.round(W * 0.052)}" font-weight="800" fill="${INK}" text-anchor="middle" ${halo}>${esc(tc.statement.line1)}</text>`,
    `<text x="${cx}" y="${Math.round(H * 0.31)}" font-family="${FONT}" font-size="${Math.round(W * 0.052)}" font-weight="800" fill="${INK}" text-anchor="middle" ${halo}>${esc(tc.statement.line2)}</text>`,
  ];
  return frame(W, H, parts.join(""));
}

function pill(W: number, cx: number, y: number, text: string): string {
  const fs = Math.round(W * 0.034);
  const w = Math.min(Math.round(W * 0.82), Math.round(text.length * fs * 0.62) + Math.round(W * 0.07));
  const h = Math.round(fs * 1.9);
  const x = cx - Math.round(w / 2);
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.round(h / 2)}" fill="${FOREST}"/>` +
    `<text x="${cx}" y="${y + Math.round(h * 0.68)}" font-family="${FONT}" font-size="${fs}" font-weight="800" fill="#ffffff" text-anchor="middle">${esc(text)}</text>`
  );
}

/**
 * A statement card. Deliberately NOT quotation-marked: curly quotes around a
 * feature statement read as something a customer said, and on a product that
 * has never been sold that is a fabricated testimonial in picture form.
 */
function cardMetrics(W: number, w: number, text: string, scale = 1) {
  const pad = Math.round(W * 0.026 * scale);
  const fs = Math.round(W * 0.026 * scale);
  const lines = wrap(text, fs, w - pad * 2);
  const lh = Math.round(fs * 1.32);
  return { pad, fs, lines, lh, h: pad * 2 + lines.length * lh };
}

function statementCard(W: number, x: number, y: number, w: number, text: string, fill: string, scale = 1): string {
  const { pad, fs, lines, lh, h } = cardMetrics(W, w, text, scale);
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.round(W * 0.02)}" fill="${fill}" fill-opacity="0.97"/>` +
    tspanLines(lines, x + pad, y + pad + fs, lh, `font-family="${FONT}" font-size="${fs}" fill="${INK}"`)
  );
}

function renderReviews(W: number, H: number, tc: TemplateCopy): string {
  // Brand cream cards, as in the client's reference (the green/pink/olive tints were off-brand).
  const parts = [pill(W, Math.round(W * 0.42), Math.round(H * 0.055), tc.reviews.header)];
  const cards = tc.reviews.cards.slice(0, 3);
  const xs = [Math.round(W * 0.05), Math.round(W * 0.17), Math.round(W * 0.07)];
  const w = Math.round(W * 0.78);
  const gap = Math.round(H * 0.018);
  const top = Math.round(H * 0.15);
  // Text is NEVER cut. If the stack would reach the product (bottom ~40% of the frame), shrink the type a little
  // until it fits, down to 70%.
  let scale = 1;
  const stackH = (sc: number) => cards.reduce((acc, c) => acc + cardMetrics(W, w, c, sc).h + gap, 0);
  while (scale > 0.7 && top + stackH(scale) > H * 0.6) scale -= 0.05;
  let y = top;
  cards.forEach((c, i) => {
    parts.push(statementCard(W, xs[i], y, w, c, "#fcf6e8", scale));
    y += cardMetrics(W, w, c, scale).h + gap;
  });
  return frame(W, H, parts.join(""));
}

function renderLife4(W: number, H: number, tc: TemplateCopy): string {
  const parts: string[] = [];
  // TOP-LEFT blush panel — big punchy hook.
  const pad = Math.round(W * 0.04);
  const bw = Math.round(W * 0.5) - pad * 2;
  const fs = Math.round(W * 0.058);
  const hook = wrap(tc.lifestyle.hook.toUpperCase(), fs, bw);
  const hLh = Math.round(fs * 1.02);
  const hy = Math.round(H * 0.25) - Math.round((hook.length - 1) * fs * 0.52);
  parts.push(softPanel(W * 0.02, hy - fs, W * 0.48, hook.length * hLh + fs * 0.5, W * 0.03));
  parts.push(tspanLines(hook, pad, hy, hLh, `font-family="${FONT}" font-size="${fs}" font-weight="900" fill="${FOREST}"`));
  // BOTTOM-RIGHT lavender panel — supporting line.
  const x0 = Math.round(W * 0.5);
  const sfs = Math.round(W * 0.03);
  const sLh = Math.round(sfs * 1.3);
  const sub = wrap(tc.lifestyle.sub, sfs, bw);
  const sy = Math.round(H * 0.72) - Math.round((sub.length - 1) * sfs * 0.6);
  parts.push(softPanel(x0, sy - sfs, W * 0.48, sub.length * sLh + sfs * 0.6, W * 0.03));
  parts.push(tspanLines(sub, x0 + pad, sy, sLh, `font-family="${FONT}" font-size="${sfs}" font-weight="700" fill="${FOREST}"`));
  return frame(W, H, parts.join(""));
}

function renderLife3(W: number, H: number, tc: TemplateCopy): string {
  const cx = Math.round(W / 2);
  const hSize = Math.round(W * 0.042);
  const head = wrap(tc.lifestyle.headline, hSize, W * 0.85);
  const parts = [tspanLines(head, cx, Math.round(H * 0.1), Math.round(hSize * 1.1), `font-family="${FONT}" font-size="${hSize}" font-weight="800" fill="${FOREST}" text-anchor="middle"`)];
  // Small white caption cards near the bottom, one under each photo third.
  const capSize = Math.round(W * 0.019);
  const thirds = [W * 0.19, W * 0.5, W * 0.81];
  const cw = Math.round(W * 0.29);
  tc.lifestyle.captions.slice(0, 3).forEach((cap, i) => {
    const lines = wrap(cap, capSize, cw - Math.round(W * 0.03));
    const ch = Math.round(lines.length * capSize * 1.3 + capSize * 1.1);
    const cxp = Math.round(thirds[i] - cw / 2);
    const cy = Math.round(H * 0.85);
    parts.push(`<rect x="${cxp}" y="${cy}" width="${cw}" height="${ch}" rx="${Math.round(W * 0.014)}" fill="#ffffff" fill-opacity="0.94"/>`);
    parts.push(tspanLines(lines, Math.round(thirds[i]), cy + Math.round(capSize * 1.5), Math.round(capSize * 1.3), `font-family="${FONT}" font-size="${capSize}" font-weight="700" fill="${INK}" text-anchor="middle"`));
  });
  return frame(W, H, parts.join(""));
}

/**
 * Slot 21, the UGC title card: a headline over a real lifestyle photo.
 *
 * The recipe leaves the top third smooth and low-detail, so the type sits on a
 * calm area rather than over a face. Forest ink on a white plate keeps AA
 * contrast whatever the photo underneath happens to be — a pastel or a
 * straight-on-photo treatment would fail it.
 */
function renderUgcTitle(W: number, H: number, tc: TemplateCopy): string {
  const cx = Math.round(W / 2);
  const hSize = Math.round(W * 0.058);
  const sSize = Math.round(W * 0.026);
  const head = wrap(tc.lifestyle.headline || tc.lifestyle.hook, hSize, W * 0.82);
  const sub = wrap(tc.lifestyle.sub, sSize, W * 0.74);

  const padY = Math.round(H * 0.035);
  // + sSize: the subhead baseline sits a full line below the headline block, so the plate needs that room.
  const plateH = padY * 2 + head.length * Math.round(hSize * 1.12) + sub.length * Math.round(sSize * 1.35) + sSize;
  const plateY = Math.round(H * 0.045);

  return frame(
    W,
    H,
    [
      `<rect x="${Math.round(W * 0.06)}" y="${plateY}" width="${Math.round(W * 0.88)}" height="${plateH}" rx="${Math.round(W * 0.03)}" fill="#ffffff" fill-opacity="0.93"/>`,
      tspanLines(
        head,
        cx,
        plateY + padY + hSize,
        Math.round(hSize * 1.12),
        `font-family="${FONT}" font-size="${hSize}" font-weight="800" fill="${FOREST}" text-anchor="middle"`,
      ),
      tspanLines(
        sub,
        cx,
        plateY + padY + hSize + head.length * Math.round(hSize * 1.12) + Math.round(sSize * 0.6),
        Math.round(sSize * 1.35),
        `font-family="${FONT}" font-size="${sSize}" font-weight="600" fill="${INK}" text-anchor="middle"`,
      ),
    ].join(""),
  );
}

const RENDERERS: Record<string, (W: number, H: number, tc: TemplateCopy) => string> = {
  life_ugc_title: renderUgcTitle,
  feat_benefits: renderBenefits,
  feat_stats: renderStats,
  feat_statement: renderStatement,
  human_reviews: renderReviews,
  life_4block: renderLife4,
  life_3block: renderLife3,
};

/**
 * Composite the template overlay onto a flat-pastel AI background.
 * Returns the original bytes unchanged if the shot has no template.
 */
export async function compositeShot(
  bgBytes: Uint8Array,
  shot: ShotSpec,
  supplier: SupplierData,
  brand?: AlivioCopy,
  buyer?: Record<string, string>,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const render = RENDERERS[shot.id];
  if (!render) return { bytes: bgBytes, mimeType: "image/png" };

  const tc = await getTemplateCopy(supplier, brand, buyer);
  ensureFonts();
  const sharpMod = await import("sharp");
  const sharp = sharpMod.default;
  const base = sharp(Buffer.from(bgBytes));
  const meta = await base.metadata();
  const W = meta.width ?? 1024;
  const H = meta.height ?? 1024;
  const svg = render(W, H, tc);
  const out = await base
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toBuffer();
  return { bytes: new Uint8Array(out), mimeType: "image/png" };
}

/**
 * The words actually rendered into a composited image, in reading order.
 *
 * The spec's alt-text rule for a text image is that the alt text IS those
 * words, verbatim — they are invisible to a screen reader and to Google
 * otherwise. Derived rather than stored: getTemplateCopy is cached and depends
 * only on the supplier data and the brand copy, so the same call at push time
 * returns the same copy that was drawn at generation time.
 */
export function renderedTextFor(shotId: string, tc: TemplateCopy): string[] {
  switch (shotId) {
    case "feat_benefits":
      return [tc.benefits.headline, ...tc.benefits.items];
    case "feat_stats":
      // Pair each value with its label. Flattened, a screen reader reads
      // "8,910. Pressure points." which inverts the meaning; the panel shows
      // them as one unit, so the alt text should too.
      return [
        tc.stats.headline,
        ...tc.stats.panels.map((p) => [p.value, p.label, p.sub].filter(Boolean).join(" ")),
      ];
    case "feat_statement":
      return [tc.statement.eyebrow, tc.statement.line1, tc.statement.line2];
    case "human_reviews":
      return [tc.reviews.header, ...tc.reviews.cards];
    case "life_ugc_title":
      // Mirrors renderUgcTitle's plate: headline (falling back to the hook,
      // as the renderer does) then the subhead.
      return [tc.lifestyle.headline || tc.lifestyle.hook, tc.lifestyle.sub];
    case "life_4block":
      // Mirrors renderLife4: the hook panel (drawn uppercased) and the
      // supporting line. The headline and captions are life_3block's, and
      // listing them here put words in the alt text the image never carried.
      return [tc.lifestyle.hook, tc.lifestyle.sub];
    case "life_3block":
      // Mirrors renderLife3: headline plus the three caption cards.
      return [tc.lifestyle.headline, ...tc.lifestyle.captions];
    default:
      return [];
  }
}

/** Shots whose text is composited in code (never AI-rendered). */
export function isComposited(shot: ShotSpec): boolean {
  if (!TEXT_COMPOSITED_SHOTS.has(shot.id)) return false;
  // On a text-capable model (Gemini Nano Banana), a text shot's copy is drawn
  // by the MODEL - but only when that shot actually HAS a buyer template
  // prompt carrying the text layout. Two of the seven (human_reviews,
  // life_ugc_title) have no buyer prompt: their generation path renders a
  // deliberately text-free background ("the copy is overlaid in code
  // afterwards") - and this function then said no composite was needed. The
  // result shipped to the live store: slot 20 as a bare product on a
  // gradient, slot 21 with its title third left as empty wall. Verified on
  // the delivered CDN images.
  //
  // So: composite whenever the model is not text-capable, whenever the
  // operator forces it (HUB_TEXT_TEMPLATES=0 - textModelReady, which was
  // exported and never consulted), and ALWAYS for a text shot with no buyer
  // prompt, because nothing else will ever put the words on it.
  const model = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
  const textCapable = /gemini|nano-?banana/i.test(model);
  if (!textCapable) return true;
  if (!textModelReady()) return true;
  return !hasBuyerPrompt(shot.id);
}
