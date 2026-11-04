import { supabaseAdmin } from "@/lib/supabase-admin";
import { claudeJson } from "@/lib/claude";
import { screenText } from "@/lib/hub/claims";
import { brandPunctuation } from "@/lib/hub/brand";

/**
 * Correction memory. DES-107 / REQ-109, REQ-110 / DOM-101, DOM-102.
 *
 * When the client corrects a shot and the correction VERIFIES, the durable part
 * of what she asked for is remembered - so the next generation, and the next
 * product, do not repeat the mistake. Today an edit instruction is used once
 * and thrown away; the multi-session literature (Mem0 and after) measures
 * remembered preferences cutting correction turns roughly in half.
 *
 * Two scopes:
 *   product - "this mat's pillow is a straight bolster, never contoured"
 *             lives in products.attributes.correction_memory
 *   store   - "backgrounds warmer cream, never pink-tinted"
 *             lives in hub_settings.config.correction_memory
 *
 * The mem0 discipline, kept deliberately: extraction is separate from update;
 * update arbitrates add/update/noop against what exists rather than appending
 * forever; nothing is silently deleted (the client deletes from the UI);
 * capped so the prompt block cannot grow without bound.
 *
 * The claims discipline, kept absolutely: every rule passes the claims screen
 * before storage, because a remembered phrase is a phrase injected into every
 * future prompt for that scope - a stored violation would echo forever.
 */

export type CorrectionScope = "product" | "store";

export type CorrectionEntry = {
  id: string;
  rule: string;
  scope: CorrectionScope;
  /** Restrict to one shot id (e.g. only the flatlay); null applies scope-wide. */
  shot_id: string | null;
  source: "edit" | "manual";
  created_at: string;
};

export const MEMORY_CAP_PER_SCOPE = 12;

function newId(): string {
  return `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Reject anything that is not a pure product-styling rule. DOM-102. */
function ruleAcceptable(rule: string): { ok: boolean; reason?: string } {
  const r = rule.trim();
  if (r.length < 8) return { ok: false, reason: "too short to be a durable rule" };
  if (r.length > 220) return { ok: false, reason: "too long - a rule, not an essay" };
  // Personal-data guard: names/health/contact details have no business in a
  // styling rule. Cheap heuristics; the extraction prompt is the primary gate.
  if (/@|\bphone\b|\baddress\b|\bemail\b/i.test(r)) {
    return { ok: false, reason: "looks like personal data, refused" };
  }
  const violations = screenText(r, "correction_memory");
  if (violations.some((v) => v.severity === "block")) {
    return { ok: false, reason: `claims screen: ${violations[0].fix}` };
  }
  return { ok: true };
}

// ── storage ─────────────────────────────────────────────────────

export async function readProductMemory(productId: string): Promise<CorrectionEntry[]> {
  const { data } = await supabaseAdmin
    .from("products").select("attributes").eq("id", productId).maybeSingle();
  const m = (data?.attributes as { correction_memory?: CorrectionEntry[] } | null)
    ?.correction_memory;
  return Array.isArray(m) ? m : [];
}

export async function readStoreMemory(storeId: string): Promise<CorrectionEntry[]> {
  const { data } = await supabaseAdmin
    .from("hub_settings").select("config").eq("store_id", storeId).maybeSingle();
  const m = (data?.config as { correction_memory?: CorrectionEntry[] } | null)
    ?.correction_memory;
  return Array.isArray(m) ? m : [];
}

async function writeProductMemory(productId: string, entries: CorrectionEntry[]): Promise<void> {
  const { data } = await supabaseAdmin
    .from("products").select("attributes").eq("id", productId).maybeSingle();
  await supabaseAdmin
    .from("products")
    .update({
      attributes: { ...((data?.attributes as object) ?? {}), correction_memory: entries },
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId);
}

async function writeStoreMemory(storeId: string, entries: CorrectionEntry[]): Promise<void> {
  const { data } = await supabaseAdmin
    .from("hub_settings").select("config").eq("store_id", storeId).maybeSingle();
  if (data) {
    await supabaseAdmin
      .from("hub_settings")
      .update({ config: { ...((data.config as object) ?? {}), correction_memory: entries } })
      .eq("store_id", storeId);
  } else {
    await supabaseAdmin
      .from("hub_settings")
      .insert({ store_id: storeId, config: { correction_memory: entries } });
  }
}

export async function deleteMemoryEntry(opts: {
  storeId: string;
  productId?: string | null;
  entryId: string;
}): Promise<boolean> {
  if (opts.productId) {
    const entries = await readProductMemory(opts.productId);
    const next = entries.filter((e) => e.id !== opts.entryId);
    if (next.length !== entries.length) {
      await writeProductMemory(opts.productId, next);
      return true;
    }
  }
  const entries = await readStoreMemory(opts.storeId);
  const next = entries.filter((e) => e.id !== opts.entryId);
  if (next.length !== entries.length) {
    await writeStoreMemory(opts.storeId, next);
    return true;
  }
  return false;
}

// ── the two-phase pipeline ──────────────────────────────────────

type Arbitration =
  | { op: "add" }
  | { op: "update"; target_id: string }
  | { op: "noop"; reason: string };

/**
 * Store one distilled rule, arbitrated against what already exists.
 *
 * Returns what actually happened, so the caller can tell the client - a
 * memory that changes silently is a memory nobody trusts.
 */
export async function rememberCorrection(opts: {
  storeId: string;
  productId: string;
  rule: string;
  scope: CorrectionScope;
  shotId?: string | null;
  source?: "edit" | "manual";
}): Promise<{ action: "added" | "updated" | "kept" | "refused"; reason?: string; entry?: CorrectionEntry }> {
  const rule = brandPunctuation(opts.rule.trim());
  const check = ruleAcceptable(rule);
  if (!check.ok) return { action: "refused", reason: check.reason };

  const existing =
    opts.scope === "product"
      ? await readProductMemory(opts.productId)
      : await readStoreMemory(opts.storeId);

  // Arbitrate. Trivial cases without a model call; the LLM only referees
  // genuine near-duplicates (mem0's update phase, at our scale).
  let arb: Arbitration = { op: "add" };
  const exact = existing.find((e) => e.rule.toLowerCase() === rule.toLowerCase());
  if (exact) arb = { op: "noop", reason: "already remembered" };
  else if (existing.length) {
    try {
      arb = await claudeJson<Arbitration>({
        system:
          "You maintain a small list of durable image-styling rules for a product photography pipeline. " +
          "Given EXISTING rules and one NEW rule, decide: " +
          '{"op":"add"} if the new rule is genuinely new; ' +
          '{"op":"update","target_id":"<id>"} if it refines or supersedes ONE existing rule (same subject, newer preference); ' +
          '{"op":"noop","reason":"..."} if an existing rule already covers it. ' +
          "Never delete. Strict JSON only.",
        prompt:
          `EXISTING:\n${existing.map((e) => `${e.id}: ${e.rule}`).join("\n")}\n\nNEW: ${rule}`,
        maxTokens: 120,
        temperature: 0,
      });
    } catch {
      arb = { op: "add" }; // arbitration is an optimisation, not a gate
    }
  }

  if (arb.op === "noop") return { action: "kept", reason: arb.reason };

  const now = new Date().toISOString();
  if (arb.op === "update") {
    const next = existing.map((e) =>
      e.id === (arb as { target_id: string }).target_id
        ? { ...e, rule, created_at: now, shot_id: opts.shotId ?? e.shot_id }
        : e,
    );
    if (opts.scope === "product") await writeProductMemory(opts.productId, next);
    else await writeStoreMemory(opts.storeId, next);
    const entry = next.find((e) => e.rule === rule);
    return { action: "updated", entry };
  }

  if (existing.length >= MEMORY_CAP_PER_SCOPE) {
    return {
      action: "refused",
      reason: `memory is full (${MEMORY_CAP_PER_SCOPE} rules) - delete one from the product page first`,
    };
  }
  const entry: CorrectionEntry = {
    id: newId(),
    rule,
    scope: opts.scope,
    shot_id: opts.shotId ?? null,
    source: opts.source ?? "edit",
    created_at: now,
  };
  if (opts.scope === "product") await writeProductMemory(opts.productId, [...existing, entry]);
  else await writeStoreMemory(opts.storeId, [...existing, entry]);
  return { action: "added", entry };
}

// ── injection ───────────────────────────────────────────────────

/**
 * The prompt block for one shot. Prepended with the other locks AFTER prompt
 * assembly, so it survives the paraphrase layer verbatim - the lesson the
 * surface lock taught (an instruction woven through Claude assembly dissolves).
 */
export async function correctionContext(opts: {
  storeId: string;
  productId: string;
  shotId: string;
}): Promise<string> {
  const [product, store] = await Promise.all([
    readProductMemory(opts.productId),
    readStoreMemory(opts.storeId),
  ]);
  const applicable = [...store, ...product].filter(
    (e) => !e.shot_id || e.shot_id === opts.shotId,
  );
  if (!applicable.length) return "";
  const rules = applicable.map((e, i) => `(${i + 1}) ${e.rule}`).join(" ");
  return (
    `[CLIENT CORRECTIONS - the client has explicitly asked for these on previous ` +
    `shots; they are standing instructions and override any conflicting general ` +
    `direction below: ${rules}]\n\n`
  );
}
