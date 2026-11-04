import {
  BUILTIN_SPEC,
  GENERATED_FIELDS,
  METAFIELD_SPEC,
  richTextLength,
  type FieldSpec,
} from "@/lib/hub/spec";

/**
 * Character ranges and the balance rule.
 *
 * Every field in the spec has a minimum as well as a maximum, and the minimum
 * is the one that matters: a max is enforced by truncation, but a field that
 * comes back at half its minimum renders as a thin, unconvincing panel and
 * nothing complains. Both ends are checked here.
 *
 * THE BALANCE RULE. Anything rendering as a grid must have matching lengths or
 * it looks broken: the four benefit titles within ±3 characters of each other,
 * the four bodies within ±12. The spec is explicit that this belongs in the
 * GENERATION INSTRUCTION rather than in a post-check — "four benefit titles,
 * each 18 to 22 characters" produces better copy than writing four and trimming
 * them to match. So generationBrief() below builds that instruction from the
 * same table this validates against, and the check here is the safety net.
 */

export type RangeIssue = {
  field: string;
  kind: "short" | "long" | "missing" | "rows" | "balance";
  actual: number;
  min: number;
  max: number;
  message: string;
};

/** Visible length of a value, by field type. */
function lengthOf(spec: FieldSpec, value: unknown): number {
  if (value == null) return 0;
  if (spec.type === "rich") {
    // A rich field is validated in BOTH shapes: the generator returns an array
    // of lines, and the Shopify boundary turns that into a rich-text JSON
    // document. Counting only the serialised form reported every rich field as
    // empty, because validation runs before serialisation.
    if (Array.isArray(value)) {
      return value.map((v) => String(v ?? "").trim()).filter(Boolean).join(" ").length;
    }
    const s = String(value).trim();
    return s.startsWith("{") ? richTextLength(s) : s.length;
  }
  if (spec.type === "json") {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value) : value;
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  }
  return String(value).trim().length;
}

/**
 * Check one already-serialised metafield payload against the spec.
 *
 * `values` is keyed by BARE key (hero_hook), matching METAFIELD_SPEC.
 */
export function validateFields(values: Record<string, unknown>): RangeIssue[] {
  const issues: RangeIssue[] = [];

  for (const spec of GENERATED_FIELDS) {
    // Format-validated elsewhere by its own generator; a character range would
    // only produce a second, contradictory opinion about the same string.
    if (spec.ownPass) continue;
    const raw = values[spec.key];
    const len = lengthOf(spec, raw);

    if (!len) {
      issues.push({
        field: spec.key,
        kind: "missing",
        actual: 0,
        min: spec.min,
        max: spec.max,
        message: `${spec.key} is empty. Required, ${spec.min}-${spec.max} ${spec.type === "json" ? "rows" : "characters"}.`,
      });
      continue;
    }
    if (spec.type === "json") {
      if (len < spec.min || len > spec.max) {
        issues.push({
          field: spec.key,
          kind: "rows",
          actual: len,
          min: spec.min,
          max: spec.max,
          message: `${spec.key} has ${len} rows, needs ${spec.min}-${spec.max}.`,
        });
      }
      continue;
    }
    if (len < spec.min) {
      issues.push({
        field: spec.key,
        kind: "short",
        actual: len,
        min: spec.min,
        max: spec.max,
        message: `${spec.key} is ${len} characters, minimum ${spec.min}.`,
      });
    } else if (len > spec.max) {
      issues.push({
        field: spec.key,
        kind: "long",
        actual: len,
        min: spec.min,
        max: spec.max,
        message: `${spec.key} is ${len} characters, maximum ${spec.max}.`,
      });
    }
  }

  issues.push(...balanceIssues(values));
  return issues;
}

/**
 * The balance rule: the benefit grid must not look ragged.
 *
 * Titles within ±3 characters of each other, bodies within ±12. Measured as the
 * spread across the four, which is what the eye actually sees.
 */
export function balanceIssues(values: Record<string, unknown>): RangeIssue[] {
  const out: RangeIssue[] = [];
  const check = (kind: "title" | "body", tolerance: number) => {
    const plural = kind === "body" ? "bodies" : "titles";
    const lens = [1, 2, 3, 4]
      .map((n) => values[`benefit${n}_${kind}`])
      .filter((v) => v != null && String(v).trim())
      .map((v) => String(v).trim().length);
    if (lens.length < 4) return; // the missing-field check already covers this
    const spread = Math.max(...lens) - Math.min(...lens);
    if (spread > tolerance) {
      out.push({
        field: `benefit*_${kind}`,
        kind: "balance",
        actual: spread,
        min: 0,
        max: tolerance,
        message:
          `The four benefit ${plural} span ${spread} characters (${lens.join(", ")}), tolerance is ±${tolerance}. ` +
          `A grid with ragged lengths reads as broken.`,
      });
    }
  };
  check("title", 3);
  check("body", 12);
  return out;
}

/** Check the Shopify built-ins, which have ranges but are not metafields. */
export function validateBuiltins(v: {
  title?: string;
  description?: string;
  seoTitle?: string;
  seoDescription?: string;
}): RangeIssue[] {
  const issues: RangeIssue[] = [];
  const one = (name: keyof typeof BUILTIN_SPEC, value: string | undefined, label: string) => {
    const { min, max } = BUILTIN_SPEC[name];
    const len = (value ?? "").trim().length;
    if (len < min || len > max) {
      issues.push({
        field: label,
        kind: len < min ? "short" : "long",
        actual: len,
        min,
        max,
        message: `${label} is ${len} characters, needs ${min}-${max}.`,
      });
    }
  };
  one("title", v.title, "Product title");
  // The description is html; measure the visible text.
  one("description", (v.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), "Description");
  one("seoTitle", v.seoTitle, "SEO title");
  one("seoDescription", v.seoDescription, "SEO description");
  return issues;
}

/**
 * The per-field instruction block handed to the generator.
 *
 * Built from METAFIELD_SPEC so the instruction and the validation can never
 * disagree. Benefit fields get a NARROWED target range rather than the raw
 * spec range: asking for "18 to 22 characters" four times produces a balanced
 * grid, where asking for "12 to 24" four times produces a ragged one that then
 * has to be trimmed.
 */
export function generationBrief(): string {
  const lines: string[] = [];
  for (const f of GENERATED_FIELDS) {
    // Not asked for here at all. Asking the main pass for it produces prose
    // with no rating in it, which the dedicated pass then has to overwrite.
    if (f.ownPass) continue;
    if (f.type === "json") {
      lines.push(`- ${f.key} (JSON, ${f.min}-${f.max} rows): ${f.brief}`);
      continue;
    }
    const isBenefitTitle = /^benefit\d_title$/.test(f.key);
    const isBenefitBody = /^benefit\d_body$/.test(f.key);
    // Narrow to the middle of the range so all four land within tolerance.
    const [lo, hi] = isBenefitTitle ? [18, 22] : isBenefitBody ? [85, 97] : [f.min, f.max];
    const note = isBenefitTitle || isBenefitBody ? " (all four must be this length, the grid must not look ragged)" : "";
    lines.push(`- ${f.key} (${lo}-${hi} characters${note}): ${f.brief}`);
  }
  return lines.join("\n");
}

/** Human-readable summary for logs and the repair prompt. */
export function formatIssues(issues: RangeIssue[]): string {
  return issues.map((i) => `  - ${i.message}`).join("\n");
}

/** Every spec key, for the prompt's output schema. */
export function specKeys(): string[] {
  return METAFIELD_SPEC.map((f) => f.key);
}
