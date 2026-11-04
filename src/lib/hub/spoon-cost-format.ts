/**
 * The spoon cost FORMAT: the shape of the line, and the checks that decide
 * whether one is storable.
 *
 * Split out from spoon-cost.ts because that module reaches the model, and the
 * model client pulls in the session and the Supabase admin client behind it.
 * The format itself depends on nothing, so it stays importable from a script,
 * a test or the preview UI without needing a configured environment. That is
 * also what lets the sign-off check run the client's ten worked examples
 * offline, which is the only honest way to prove the format is right.
 */

/** Sentence one, exactly. Anchors the whole format check. */
const RATING_RE = /^Spoon cost (\d{1,2})\/10, spoons (saved|back) (\d{1,2})\/10\.$/;

/**
 * Physiological and treatment claims banned on a non-therapeutic product.
 *
 * This is the narrow list from the client's brief, not a replacement for the
 * full claim screen in hub/claims.ts — that still runs over the finished copy.
 * It is repeated here because a violation in THIS field has to be caught before
 * the line is stored, while there is still a repair round to spend on it.
 */
const BANNED = [
  "resets your nervous system",
  "nervous system",
  "eases sore joints",
  "reduces inflammation",
  "regulates",
  "improves sleep",
  "heals",
  "boosts",
  "cure",
  "cures",
  "remission",
  "treats",
  "treatment",
  "out of a full day",
  "of your day",
  "of your energy",
];

/** Pain-relief wording is a permitted indication for these devices only. */
const PAIN_RELIEF_RE = /\bpain relief\b/i;


/**
 * The ten worked examples from the client's brief, as exact lines.
 *
 * They are in the prompt to teach the FORMAT and calibrate the scale. On the
 * first live run against a pill organiser the model returned the brief's pill
 * organiser example word for word, including a second clause ("fill it once
 * with focus") that appears nowhere in that product's benefit copy — the
 * benefits were about clear lids and portability. That is the example being
 * copied instead of read from, which is the one rule the client underlines:
 * the second clause must come from the benefit copy.
 *
 * Echoing one back is therefore a repairable fault, not an accepted answer.
 * The rating numbers may of course match an example; only the whole line
 * matching is the problem.
 */
const EXAMPLE_LINES = [
  "Spoon cost 0/10, spoons saved 4/10. Nothing to operate at all, saves the standing for something else.",
  "Spoon cost 0/10, spoons saved 2/10. Nothing to set up, takes the pressure off sore hips and shoulders.",
  "Spoon cost 1/10, spoons saved 3/10. One press and it turns, opens what your hands cannot on a bad day.",
  "Spoon cost 1/10, spoons saved 2/10. Sit the kettle in and tilt, no lifting the weight with sore wrists.",
  "Spoon cost 1/10, spoons saved 3/10. Hold and reach, washes the bits you cannot get to without bending.",
  "Spoon cost 1/10, spoons saved 3/10. Two buttons and the pads on, drug-free pain relief when you need it.",
  "Spoon cost 1/10, spoons saved 3/10. Unroll it and lie down, spreads the pressure right across a sore back.",
  "Spoon cost 1/10, spoons back 3/10. Heavy to move once, then the weight settles you while you lie there.",
  "Spoon cost 1/10, spoons back 3/10. Heavy to move once, then the weight settles you while you lie there.",
  "Spoon cost 2/10, spoons saved 4/10. Fill it once with focus, then no remembering for the rest of the week.",
  "Spoon cost 2/10, spoons back 3/10. Costs a bit of attention, gives you somewhere else to be for an hour.",
];

/** The example's second clause, which is the part that must not be reused. */
const EXAMPLE_CLAUSES = new Set(
  EXAMPLE_LINES.map((l) => l.slice(l.indexOf(". ") + 2).trim().toLowerCase()),
);

export type SpoonCostIssue = string;

export type SpoonCost = {
  /** The full two-sentence line, as stored. */
  line: string;
  cost: number;
  saved: number;
  mode: "saved" | "back";
};

/** Split the line into its two sentences without splitting on "3/10." */
function sentences(line: string): [string, string] | null {
  const m = line.match(/^(.*?\.)\s+(.*)$/s);
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

/**
 * Pull the numbers out for our own validation and logging.
 *
 * NOT for the theme. See the header: a section that parses this sentence breaks
 * silently the first time the wording drifts.
 */
export function parseSpoonCost(line: string): SpoonCost | null {
  const parts = sentences(String(line ?? "").trim());
  if (!parts) return null;
  const m = parts[0].match(RATING_RE);
  if (!m) return null;
  return {
    line: String(line).trim(),
    cost: Number(m[1]),
    saved: Number(m[3]),
    mode: m[2] as "saved" | "back",
  };
}

/**
 * Check one candidate line against the client's format.
 *
 * Returns every problem, not the first: the repair prompt is one round trip and
 * it should be told about all of them at once.
 *
 * `therapeutic` allows "pain relief" — permitted for TENS and EMS units, and
 * for nothing else.
 */
export function validateSpoonCost(
  raw: string,
  opts: { therapeutic?: boolean } = {},
): SpoonCostIssue[] {
  const issues: SpoonCostIssue[] = [];
  const line = String(raw ?? "").trim();

  if (!line) return ["Empty."];
  if (line === "NEEDS_BENEFIT_COPY") return ["NEEDS_BENEFIT_COPY: no benefit copy to write from."];
  if (/\n/.test(line)) issues.push("Must be one line. Remove the line breaks.");
  if (/^["'`]|["'`]$/.test(line)) issues.push("Remove the surrounding quote marks.");

  const parts = sentences(line);
  if (!parts) {
    issues.push("Must be exactly two sentences separated by a space.");
    return issues;
  }
  const [first, second] = parts;

  const m = first.match(RATING_RE);
  if (!m) {
    issues.push(
      `Sentence 1 must be exactly "Spoon cost {C}/10, spoons saved {S}/10." or ` +
        `"...spoons back {S}/10." including the full stop. Got: "${first}"`,
    );
  } else {
    const c = Number(m[1]);
    const s = Number(m[3]);
    // The scoring guide only defines C up to 5, but the scale is stated as
    // 0-10 and the client's own examples read "/10", so 10 is the ceiling.
    if (c > 10) issues.push(`Spoon cost is ${c}, never above 10.`);
    if (s > 10) issues.push(`Spoons ${m[2]} is ${s}, never above 10.`);
  }

  // Sentence 2. The length is a RANGE, not a maximum — this is the single
  // thing the client says an LLM gets wrong most often, so it is checked
  // exactly and reported with the count so the repair has something to aim at.
  const len = second.length;
  if (len < 65 || len > 70) {
    issues.push(
      `Sentence 2 is ${len} characters, must be 65-70 including spaces and the full stop. ` +
        `Got: "${second}"`,
    );
  }
  const commas = (second.match(/,/g) ?? []).length;
  if (commas !== 1) {
    issues.push(`Sentence 2 must have exactly one comma splitting two clauses, it has ${commas}.`);
  }
  if (!second.endsWith(".")) issues.push("Sentence 2 must end with a full stop.");
  if (/[.]/.test(second.slice(0, -1))) issues.push("Sentence 2 must be one sentence, not two.");

  // Any digit outside the two ratings. A bare "3" or a percentage reads as a
  // second, unexplained score.
  if (/\d/.test(second)) {
    issues.push(`Sentence 2 must contain no numbers. Got: "${second}"`);
  }

  const low = line.toLowerCase();
  for (const b of BANNED) {
    if (!low.includes(b)) continue;
    // "pain relief" is allowed on a therapeutic device; the generic ban list
    // must not veto the one phrase the client explicitly permits there.
    if (opts.therapeutic && PAIN_RELIEF_RE.test(b)) continue;
    issues.push(`Banned wording "${b}". Describe the physics or the energy, not a physiological effect.`);
  }
  if (!opts.therapeutic && PAIN_RELIEF_RE.test(line)) {
    issues.push(
      `"pain relief" is a permitted indication for TENS and EMS units only. This product is not one.`,
    );
  }

  return issues;
}

/**
 * True when the second clause is lifted verbatim from one of the brief's
 * examples.
 *
 * SEPARATE FROM validateSpoonCost ON PURPOSE. The examples are perfectly valid
 * FORMAT — they are the definition of it — so a format checker must accept
 * them or it is wrong. Echoing one is a SOURCING fault: the clause did not
 * come from this product's benefit copy. Only the generator cares, and it
 * treats it as repairable.
 */
export function echoesExample(raw: string): boolean {
  const parts = sentences(String(raw ?? "").trim());
  if (!parts) return false;
  return EXAMPLE_CLAUSES.has(parts[1].trim().toLowerCase());
}

/**
 * Pull the answer out of a reply that came back with the working shown.
 *
 * The brief tells the model to count the characters in sentence 2 and rewrite
 * until it lands in range, and on a live run it did exactly that — out loud,
 * returning several hundred characters of "F(1)i(2)l(3)l(4)..." and three
 * candidate lines instead of one answer. That is the model obeying the brief,
 * so the brief is not the thing to change; the reply just has to be read
 * properly. Structured output (below) prevents most of it, and this catches
 * the rest by taking the LAST line that looks like an answer — the last one
 * is the one it settled on.
 */
export function extractSpoonLine(raw: string): string {
  const text = String(raw ?? "").replace(/\r/g, "");
  const candidates = text.match(/Spoon cost \d{1,2}\/10, spoons (?:saved|back) \d{1,2}\/10\.[^\n"]*/g);
  if (candidates?.length) return candidates[candidates.length - 1].trim().replace(/["'`]+$/, "");
  return text.trim();
}
