import Anthropic from "@anthropic-ai/sdk";
import JSON5 from "json5";
import { getSession } from "@/lib/session";
import { geminiText } from "@/lib/gemini";
import { claudeInCooldown, markClaudeDown, markClaudeUp } from "@/lib/ai-cooldown";
import { currentStoreKeys } from "@/lib/hub/key-context";

const DEFAULT_MODEL = process.env.CLAUDE_COPY_MODEL || "claude-sonnet-4-5";

type ClaudeOpts = {
  prompt: string;
  system?: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
};

type Provider = "anthropic" | "gemini";

/**
 * Categorise an error so the fallback chain knows whether to skip to the next
 * provider (recoverable) or bubble up (real bug).
 *
 * Recoverable: empty/missing key, exhausted credit, rate limit, quota,
 * upstream 5xx. Anything else throws so we don't silently mask real bugs.
 */
function isFallbackError(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return (
    msg.includes("not configured") ||
    msg.includes("no api key") ||
    msg.includes("credit balance") ||
    msg.includes("insufficient_credits") ||
    msg.includes("rate limit") ||
    msg.includes("rate_limit") ||
    msg.includes("quota") ||
    msg.includes("429") ||
    msg.includes("500") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("overloaded")
  );
}

async function resolveAnthropicKey(): Promise<string | null> {
  // Resolution order: store context (background runner) → user session → env.
  const ctxKey = currentStoreKeys()?.anthropic;
  if (ctxKey) return ctxKey;
  const session = await getSession();
  return session.anthropicApiKey || process.env.ANTHROPIC_API_KEY || null;
}

/**
 * Per-provider wall-clock cap. Generous enough for a real response under
 * load, tight enough that a single slow provider can't burn the whole
 * request budget. Override via PROVIDER_TIMEOUT_MS env var if needed.
 */
const PROVIDER_TIMEOUT_MS = Number(process.env.PROVIDER_TIMEOUT_MS || 90_000);

async function tryAnthropic(opts: ClaudeOpts): Promise<string> {
  const key = await resolveAnthropicKey();
  if (!key) throw new Error("Anthropic API key not configured");
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const client = new Anthropic({ apiKey: key });
    const msg = await client.messages.create(
      {
        model: opts.model || DEFAULT_MODEL,
        max_tokens: opts.maxTokens ?? 4096,
        temperature: opts.temperature ?? 0.6,
        system: opts.system,
        messages: [{ role: "user", content: opts.prompt }],
      },
      { signal: controller.signal },
    );
    return msg.content
      .map((b) => ("text" in b ? b.text : ""))
      .join("")
      .trim();
  } finally {
    clearTimeout(t);
  }
}

async function tryGemini(opts: ClaudeOpts): Promise<string> {
  return geminiText({
    prompt: opts.prompt,
    system: opts.system,
    maxTokens: opts.maxTokens,
    temperature: opts.temperature,
  });
}

const PROVIDER_FNS: Record<Provider, (opts: ClaudeOpts) => Promise<string>> = {
  anthropic: tryAnthropic,
  gemini: tryGemini,
};

/**
 * Two-tier fallback chain: Claude → Gemini.
 *
 * Each tier is tried in order. On a recoverable error (credit / rate-limit /
 * quota / 5xx) we move to the next provider. The error from the *last* tried
 * provider is surfaced — so the user always sees the most specific failure.
 *
 * Empty bodies count as a failure too — a blank string would crash the JSON
 * parser in claudeJson() anyway.
 */
async function callWithFallback(opts: ClaudeOpts): Promise<{ text: string; provider: Provider }> {
  const errors: Array<{ provider: Provider; error: unknown }> = [];

  for (const provider of ["anthropic", "gemini"] as const) {
    // Circuit-breaker: skip Claude entirely while it's in cooldown (known down)
    // and go straight to the fallback — avoids a wasted failing round-trip on
    // every call. It's retried automatically once the cooldown window elapses.
    // AI_TEXT_PROVIDER=gemini: use Gemini for all text and never call Anthropic (account unfunded, or by choice).
    if (provider === "anthropic" && process.env.AI_TEXT_PROVIDER === "gemini") continue;
    if (provider === "anthropic" && claudeInCooldown()) continue;
    try {
      const text = await PROVIDER_FNS[provider](opts);
      if (!text) {
        errors.push({ provider, error: new Error(`${provider} returned empty response`) });
        continue;
      }
      if (provider === "anthropic") markClaudeUp();
      return { text, provider };
    } catch (e) {
      errors.push({ provider, error: e });
      if (!isFallbackError(e)) {
        // Non-recoverable error (e.g. bad request, auth issue with a working
        // key) — don't silently mask it by trying the next tier.
        throw e;
      }
      // Claude failed with a persistent/recoverable error — open the breaker so
      // subsequent calls skip it until the cooldown elapses.
      if (provider === "anthropic") markClaudeDown();
      console.warn(
        `[claude] ${provider} failed (${(e as Error).message.slice(0, 120)}), falling back…`,
      );
    }
  }

  const lastErr = errors[errors.length - 1]?.error;
  const summary = errors
    .map((x) => `${x.provider}: ${(x.error as Error).message.split("\n")[0].slice(0, 120)}`)
    .join(" | ");
  throw new Error(`All AI providers failed → ${summary}`, {
    cause: lastErr,
  });
}

export async function claudeText(opts: ClaudeOpts): Promise<string> {
  const { text } = await callWithFallback(opts);
  return text;
}

export async function claudeJson<T = unknown>(opts: ClaudeOpts): Promise<T> {
  // JSON tasks need significant headroom. The copy schema has 24 alivio
  // metafields, many being long string arrays + FAQs — easily 8-12K output
  // tokens. Caller-supplied maxTokens is treated as a *floor*; we always
  // ensure at least 16384 so truncation doesn't silently corrupt the JSON.
  const maxTokens = Math.max(opts.maxTokens ?? 16384, 8192);
  const text = await claudeText({
    ...opts,
    maxTokens,
    temperature: opts.temperature ?? 0.3,
  });
  return parseJsonLoose<T>(text);
}

/**
 * Tolerant JSON extractor. Handles:
 *  - Markdown fences (```json ... ```)
 *  - Prose before/after the JSON block
 *  - Common LLM truncation (closes dangling strings / arrays / objects)
 *  - The `{ metafields: { ... } }` and `{ output: { ... } }` wrapper patterns
 *    some models fall into despite the prompt asking for a flat object.
 */
function parseJsonLoose<T>(text: string): T {
  let t = text.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  }
  const firstBrace = Math.min(
    ...[t.indexOf("{"), t.indexOf("[")]
      .filter((i) => i >= 0)
      .concat([Number.POSITIVE_INFINITY]),
  );
  const lastBrace = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (firstBrace !== Number.POSITIVE_INFINITY && lastBrace > firstBrace) {
    t = t.slice(firstBrace, lastBrace + 1);
  }

  let parsed: unknown;
  parsed = tryParseChain(t);
  if (parsed === PARSE_FAIL) {
    throw new Error(
      `AI returned invalid JSON (${text.length} chars). Last 400 chars:\n${text.slice(-400)}`,
    );
  }

  // Some models wrap the schema in an outer key. Unwrap if there's exactly one
  // top-level key with an object value AND the inner object looks like our
  // expected shape (any "alivio.*" or "seo_title"-ish keys).
  if (
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    Object.keys(parsed).length === 1
  ) {
    const onlyKey = Object.keys(parsed)[0];
    const inner = (parsed as Record<string, unknown>)[onlyKey];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      const innerKeys = Object.keys(inner as Record<string, unknown>);
      // Sentinel keys from the copy schema. `alivio.` is the old prefixed
      // vocabulary, kept so an older cached response still unwraps; the bare
      // keys are the current ones (see METAFIELD_SPEC in hub/spec.ts).
      const looksLikeOurSchema = innerKeys.some(
        (k) =>
          k.startsWith("alivio.") ||
          k === "seo_title" ||
          k === "handle" ||
          k === "hero_hook" ||
          k === "product_subtitle" ||
          k === "benefit1_title",
      );
      if (looksLikeOurSchema) parsed = inner;
    }
  }

  return parsed as T;
}

/**
 * Best-effort repair of LLM-truncated JSON. Tries to close any open string
 * literal, then balances braces/brackets. Not foolproof — if the cut landed
 * mid-key it's gone — but recovers from the common "cut in the middle of a
 * value" case.
 */
/**
 * Best-effort repair of LLM-truncated JSON.
 *
 * Strategy: walk back from the end to the last "safe" cut point — the last
 * comma that's not inside a string. Anything after that is partial garbage
 * (mid-key, mid-value, dangling colon) — drop it. Then balance braces.
 *
 * This works for ANY cut shape: mid-key like `"alivio.hero_descrip`, mid-
 * value, dangling colon, half-closed array. The cost is dropping the last
 * field — but a corrupt last field would have crashed JSON.parse anyway.
 */
// Sentinel for the recovery chain to signal "all parses failed".
const PARSE_FAIL = Symbol("PARSE_FAIL");

/**
 * Run a cascade of progressively-more-lenient JSON parses against the LLM
 * output. The cascade is:
 *   1. Strict JSON.parse — fast path, matches well-behaved models.
 *   2. Escape raw control chars inside string literals.
 *   3. Truncation repair (trim to last safe comma + balance braces).
 *   4. Both repairs combined.
 *   5. Strip trailing commas (common LLM JSON tic).
 *   6. JSON5.parse — handles single-quoted keys/values, unquoted keys,
 *      trailing commas, comments, etc. — the most forgiving of all.
 *   7. JSON5 + truncation repair + control-char escape combined.
 *
 * Returns the parsed value, or the PARSE_FAIL sentinel if every layer rejects.
 */
function tryParseChain(t: string): unknown {
  // 1. Strict
  try { return JSON.parse(t); } catch {}
  // 2. Control-char escape
  try { return JSON.parse(escapeControlCharsInJsonStrings(t)); } catch {}
  // 3. Truncation repair
  let trunc: string;
  try {
    trunc = repairTruncatedJson(t);
    return JSON.parse(trunc);
  } catch {
    trunc = repairTruncatedJson(t);
  }
  // 4. Combined repairs
  try {
    return JSON.parse(escapeControlCharsInJsonStrings(trunc));
  } catch {}
  // 5. Strip trailing commas
  const noTrailing = (s: string) => s.replace(/,(\s*[}\]])/g, "$1");
  try { return JSON.parse(noTrailing(t)); } catch {}
  try { return JSON.parse(noTrailing(escapeControlCharsInJsonStrings(t))); } catch {}
  // 6. JSON5 (handles single quotes, unquoted keys, trailing commas, comments)
  try { return JSON5.parse(t); } catch {}
  try { return JSON5.parse(escapeControlCharsInJsonStrings(t)); } catch {}
  // 7. JSON5 + truncation repair
  try { return JSON5.parse(trunc); } catch {}
  try { return JSON5.parse(escapeControlCharsInJsonStrings(trunc)); } catch {}
  return PARSE_FAIL;
}

/**
 * Walk a JSON string and escape raw control chars (newline, tab, CR, BS, FF,
 * vertical tab) that appear *inside* string literals. Fallback LLM providers
 * frequently emit these unescaped — strict JSON.parse rejects them but
 * substituting the proper \\n / \\t / etc. recovers cleanly.
 *
 * Outside string literals the source is left untouched, so this is safe to
 * run unconditionally before parsing.
 */
function escapeControlCharsInJsonStrings(src: string): string {
  let out = "";
  let inStr = false;
  let escape = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (escape) {
      out += c;
      escape = false;
      continue;
    }
    if (c === "\\") {
      out += c;
      escape = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      out += c;
      continue;
    }
    if (inStr) {
      if (c === "\n") {
        out += "\\n";
        continue;
      }
      if (c === "\r") {
        out += "\\r";
        continue;
      }
      if (c === "\t") {
        out += "\\t";
        continue;
      }
      if (c === "\b") {
        out += "\\b";
        continue;
      }
      if (c === "\f") {
        out += "\\f";
        continue;
      }
      // Any other ASCII control char — strip it.
      const code = c.charCodeAt(0);
      if (code < 0x20) continue;
    }
    out += c;
  }
  return out;
}

function repairTruncatedJson(src: string): string {
  // Walk through src tracking string state and bracket depth, recording the
  // index of every comma that occurs at the outermost-property level. The
  // last such comma is our safe cut point.
  let inStr = false;
  let escape = false;
  const depthStack: Array<"{" | "["> = [];
  // safe[depth] = last comma index at this nesting depth
  let lastTopLevelComma = -1;
  // Also remember the position of the matching opening brace/bracket so we
  // know whether trimming to a comma keeps us at a valid spot.
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (c === "\\") {
      escape = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (c === "{" || c === "[") {
      depthStack.push(c as "{" | "[");
    } else if (c === "}" || c === "]") {
      depthStack.pop();
    } else if (c === "," && depthStack.length === 1) {
      // We're inside the outer object/array — this is a property boundary.
      lastTopLevelComma = i;
    }
  }

  let s: string;
  if (lastTopLevelComma > 0) {
    // Truncate to the byte just before the last comma — that drops the
    // half-written final property.
    s = src.slice(0, lastTopLevelComma);
  } else {
    // No safe comma found. Fall back to: close any open string + balance.
    s = src;
    if (inStr) s += '"';
  }

  // Strip any leftover trailing whitespace/comma/colon dribble.
  s = s.replace(/[\s,:]+$/u, "");
  // If a trailing `"key"` (with no colon yet) got left in, drop it.
  s = s.replace(/,?\s*"[^"]*"\s*$/u, "");
  s = s.replace(/[\s,]+$/u, "");

  // Balance braces by walking again — count what's still open and append
  // closers in reverse.
  inStr = false;
  escape = false;
  const order: Array<"{" | "["> = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (c === "\\") {
      escape = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (c === "{") order.push("{");
    else if (c === "[") order.push("[");
    else if (c === "}" || c === "]") order.pop();
  }
  for (let i = order.length - 1; i >= 0; i--) {
    s += order[i] === "{" ? "}" : "]";
  }
  return s;
}
