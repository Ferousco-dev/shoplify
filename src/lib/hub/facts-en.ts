import { claudeText } from "@/lib/claude";
import { readCopyCache, writeCopyCache, once } from "@/lib/hub/copy-cache";

/**
 * Plain-English fact paragraph for a listing that is mostly Chinese.
 *
 * The copy writer was given raw Chinese specs next to long English brand-voice instructions and ignored
 * the specs: the same pill organiser was written up as a hugging pillow, a vibrating heat pad and a
 * laptop table. A short, faithful translation placed at the top of the input gives it facts it cannot
 * miss. Saved on the product, so it costs one small call per product.
 */
const VERSION = "v1";

type Product = { id?: string | null; title?: string | null; sku?: string | null; attributes?: Record<string, unknown> | null };

function sourceText(product: Product): string {
  const sup = ((product.attributes ?? {}) as { supplier?: Record<string, unknown> }).supplier ?? {};
  const a = (sup.alibaba1688 ?? {}) as Record<string, unknown>;
  const specs = Array.isArray(a.specs) ? (a.specs as Array<{ name?: string; value?: string }>).map((s) => `${s.name}: ${s.value}`).join("; ") : "";
  return [
    `Title: ${a.title ?? product.title ?? ""}`,
    specs && `Specs: ${specs}`,
    a.materials && `Materials: ${JSON.stringify(a.materials)}`,
    a.whats_included && `What's included: ${JSON.stringify(a.whats_included)}`,
    a.description && `Description: ${String(a.description).slice(0, 1200)}`,
    sup.attributes && `Attributes: ${JSON.stringify(sup.attributes).slice(0, 1500)}`,
  ].filter(Boolean).join("\n");
}

export async function englishFacts(product: Product): Promise<string> {
  const key = `${product.sku ?? product.title ?? "x"}|${VERSION}`;
  const saved = readCopyCache<string>(product.attributes, "facts_en_cache", key);
  if (saved) return saved;
  const src = sourceText(product);
  if (!/[㐀-鿿]/.test(src)) return ""; // already English: nothing to translate
  return once(`facts:${product.id ?? key}`, async () => {
    try {
      const text = await claudeText({
        system:
          "You turn supplier product data (usually Chinese) into a short, faithful plain-English fact paragraph. " +
          "State what the product IS, its material, size, counts (for example number of compartments), colours, closure or lid, " +
          "and any use the data states. Use ONLY what the data says. Never add benefits, feelings, comfort, warmth, softness or " +
          "any feature that is not in the data. No marketing language. Maximum 110 words.",
        prompt: `${src}\n\nWrite the English fact paragraph now.`,
        // Generous on purpose: Gemini counts hidden reasoning tokens against this limit and truncated the answer at 700.
        maxTokens: 4000,
        temperature: 0,
      });
      const out = text.replace(/\s+/g, " ").trim();
      // A real answer is several sentences; a cut-off one is not saved.
      if (out.length > 120) await writeCopyCache(product.id, "facts_en_cache", key, out);
      return out.length > 120 ? out : "";
    } catch {
      return "";
    }
  });
}

/**
 * Grounded core copy via a SHORT prompt. The full brand prompt is ~11,000 characters of JSON; Gemini treats
 * the brand-voice instructions as the task and writes generic "comfort" copy that ignores the product
 * (a pill organiser became a soft hug for your body). A short, fact-first prompt keeps it specific and true.
 * Used when Claude is not doing the writing; the result is merged in before length and claim checks run.
 */
export async function groundedCore(factLines: string): Promise<Record<string, string>> {
  if (!factLines.trim()) return {};
  const system =
    "You write product-page copy for Alivio, a warm, kind wellness brand for people with limited energy. Short sentences, 'you' language, 5th-grade reading level. Be concrete and specific. Never invent a feature, material or sensation. Never claim to treat, cure or reduce a condition.";
  const prompt =
    `PRODUCT FACTS (the only truth): ${factLines}\n\nWrite copy ONLY about this exact product. Name what it is. Use real numbers and materials from the facts in the benefits. ` +
    `Do not mention fabrics, warmth, vibration, softness, weight or batteries unless the facts say so.\n` +
    `Return ONLY JSON, no code fences: {"hero_hook":"one line","hero_description":"2 sentences that name the product","product_subtitle":"short line","why_this_helps":"3 sentences",` +
    `"benefit1_title":"12-24 chars","benefit1_body":"1-2 short sentences using a real fact","benefit2_title":"","benefit2_body":"","benefit3_title":"","benefit3_body":"","benefit4_title":"","benefit4_body":""}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await claudeText({ system, prompt, maxTokens: 4000, temperature: 0.4 });
      const m = text.replace(/```(?:json)?/gi, "").match(/\{[\s\S]*\}/);
      if (!m) continue;
      const o = JSON.parse(m[0]) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(o)) if (typeof v === "string" && v.trim()) out[k] = v.trim();
      if (out.hero_description && out.benefit1_title && out.benefit1_body) return out;
    } catch {
      /* retry once */
    }
  }
  return {};
}
