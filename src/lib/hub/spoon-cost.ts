import { claudeText } from "@/lib/claude";
import type { AlivioCopy } from "@/lib/hub/brand-copy";
import { validateSpoonCost, echoesExample, extractSpoonLine, type SpoonCostIssue } from "@/lib/hub/spoon-cost-format";

// Re-exported so callers have one place to import the spoon cost from.
export { validateSpoonCost, parseSpoonCost, echoesExample, extractSpoonLine, type SpoonCost, type SpoonCostIssue } from "@/lib/hub/spoon-cost-format";

/**
 * The spoon cost line — `custom.alivio_energy_cost`.
 *
 * WHY THIS IS ITS OWN PASS AND NOT A LINE IN THE PDP BRIEF.
 *
 * It used to be one row in METAFIELD_SPEC ("How much energy using this actually
 * costs, in spoonie terms", 20-50 characters) written in the same call as the
 * other thirty fields, and it rendered wrong on every product. Two reasons,
 * both structural:
 *
 *  1. THE RANGE MADE THE REQUIRED OUTPUT IMPOSSIBLE. The client's format is two
 *     sentences — a fixed 33-36 character rating line plus a 65-70 character
 *     benefit clause — so ~100 characters minimum. Asked for 20-50, the model
 *     could only ever return prose with no numbers in it, and the length
 *     repair loop then dutifully held it there. The field was not being
 *     generated badly; it was being generated to the wrong specification.
 *  2. IT DEPENDS ON COPY WRITTEN IN THE SAME CALL. The second clause must come
 *     from the strongest benefit already written. A single-pass generator has
 *     no benefits yet when it reaches this field, so it invents one — which is
 *     the thing the client's brief most explicitly forbids.
 *
 * So it runs AFTER the benefits exist, reads them, and is validated against the
 * format rather than against a character range.
 *
 * NEEDS_BENEFIT_COPY IS A FAILURE, NOT A VALUE. With no benefit copy to read
 * from, the model is told to return that sentinel and we store nothing. A guess
 * here is worse than a blank: the number looks authoritative on the page and
 * nobody re-checks it.
 *
 * WHAT WE DELIBERATELY DO NOT DO. No integer `alivio_spoon_cost` /
 * `alivio_spoon_saved` metafields, and nothing in the theme parses the numbers
 * back out of the sentence. The client's note is explicit that the sentence is
 * right for an accordion and wrong as a graphic source. `parseSpoonCost` below
 * exists for OUR checks only — if the graphic gets built, add the two integer
 * fields and have this same pass write all three from one judgement.
 */

/** The client's brief, verbatim. Do not paraphrase — the examples carry the scale. */
const SPOON_PROMPT = `## TASK

Write the spoon cost line for one product. Output exactly two sentences on one
line. Nothing else. No preamble, no explanation, no quote marks.

## WHAT SPOONS ARE

Spoons are the unit our customers use for energy. Someone with a chronic illness
has a limited number in a day and everything spends some. How many they have
changes daily and is personal. The rating you write is about the PRODUCT, never
about their day.

## READ THESE FIRST

{{copy}}

Your second clause MUST come from the strongest benefit already written above.
Do not invent a benefit. If the benefit copy is empty, stop and return the
string NEEDS_BENEFIT_COPY.

## OUTPUT FORMAT

Sentence 1, exactly one of these two shapes:

  Spoon cost {C}/10, spoons saved {S}/10.
  Spoon cost {C}/10, spoons back {S}/10.

Sentence 2, one sentence, two clauses split by a comma:

  {what operating it takes}, {what the product is for}.

Sentence 2 must be 65 to 70 characters including spaces and the full stop.
Count it. Rewrite until it lands in range. This is a range, not a maximum.

## SCORING C, THE COST

C is the energy and brain power to OPERATE the product. Steps, grip,
decisions, setup, pack-away. It is NOT how hard the physical position is.
An acupressure mat is 1 because operating it is lying down and getting up.

  0  Nothing to operate. It just is.        (shower stool, support pillow)
  1  One or two simple actions              (jar opener, TENS, kettle tipper)
  2  Multi-step, or real concentration      (pill organiser, colouring set)
  3  Needs standing, focus, or a while
  4  A project. Almost nothing scores here.
  5  Never used in practice.

## SCORING S, THE SAVING

Score over a WEEK of normal use, not one use. A small saving that happens
every day is not a small saving.

  1  A small annoyance
  2  Something small often, or something bigger once
  3  A task that would have cost you later
  4  Something that would have taken an afternoon
  5+ Would have ended the day. Rare.

Do not push every daily product to 4. A kettle tipper is used daily and still
scores 2, because each use is small. If most products score 4 the scale stops
meaning anything.

## SAVED OR BACK

  saved  The product removes effort you would otherwise have spent.
         Most of the catalogue. Assistive and functional products.

  back   The product costs effort and returns more than it took, through
         rest, calm or enjoyment. Hobby, craft, comfort and rest products.

A hobby product must never say "saved". Craft does not save you effort.
It costs effort and gives something back anyway.

## THE SECOND CLAUSE IS THE BENEFIT, NOT THE MECHANICS

Someone reads this to find out whether the product helps them.

  BAD   saves a stretch you would otherwise lose
  GOOD  drug-free pain relief when you need it

For anything used for pleasure or rest, the benefit is DURING use, not after.
Nobody buys a colouring set for the finished picture. They buy the hour they
were not thinking about their body.

  BAD   gives you fun and a finished thing back
  GOOD  gives you somewhere else to be for an hour

## NEVER WRITE

- Any number other than C and S, and never above 10
- A bare number without /10
- Any wording implying 10 is a person's daily total. There is no "out of a
  full day", no "of your day", no "of your energy".
- A symptom word beside a number. "Reduces pain 3/10" is banned. Energy words
  only.
- A physiological claim on a non-therapeutic product. Banned: resets your
  nervous system, eases sore joints, reduces inflammation, regulates,
  improves sleep, heals, boosts.
  Describe the physics instead: takes the pressure off, spreads the pressure,
  settles you, holds the position.
- A cure, remission or treatment claim on anything.
- One clause or three in sentence 2. Exactly two, split by one comma.

## ALLOWED ON THERAPEUTIC DEVICES ONLY

TENS and EMS units may say "drug-free pain relief" or "pain relief", because
that is a permitted indication for those devices. Nothing else may.
No percentages, no success rates, no timeframes.

THIS PRODUCT: {{therapeutic}}

## EXAMPLES

Shower stool
Spoon cost 0/10, spoons saved 4/10. Nothing to operate at all, saves the standing for something else.

Support pillow
Spoon cost 0/10, spoons saved 2/10. Nothing to set up, takes the pressure off sore hips and shoulders.

Jar opener
Spoon cost 1/10, spoons saved 3/10. One press and it turns, opens what your hands cannot on a bad day.

Kettle tipper
Spoon cost 1/10, spoons saved 2/10. Sit the kettle in and tilt, no lifting the weight with sore wrists.

Long-handled shower sponge
Spoon cost 1/10, spoons saved 3/10. Hold and reach, washes the bits you cannot get to without bending.

TENS unit
Spoon cost 1/10, spoons saved 3/10. Two buttons and the pads on, drug-free pain relief when you need it.

Acupressure mat
Spoon cost 1/10, spoons saved 3/10. Unroll it and lie down, spreads the pressure right across a sore back.

Weighted blanket
Spoon cost 1/10, spoons back 3/10. Heavy to move once, then the weight settles you while you lie there.

Pill organiser
Spoon cost 2/10, spoons saved 4/10. Fill it once with focus, then no remembering for the rest of the week.

Colouring set
Spoon cost 2/10, spoons back 3/10. Costs a bit of attention, gives you somewhere else to be for an hour.

## BEFORE YOU RETURN

1. Sentence 1 matches one of the two shapes exactly, including the full stop.
2. Both numbers have /10.
3. Sentence 2 is 65 to 70 characters. Count it.
4. Sentence 2 has exactly one comma.
5. The second clause came from the benefit copy, not from you.
6. No banned word appears.

Return the one line only.`;

/**
 * The fields the brief says to read, in the order it lists them.
 *
 * setup_time is included because the brief asks for it as INPUT. It is a
 * separate metafield and this pass never writes it — the client's note is
 * explicit that the two must not be merged.
 */
const READS: Array<keyof AlivioCopy> = [
  "benefit1_title", "benefit1_body",
  "benefit2_title", "benefit2_body",
  "benefit3_title", "benefit3_body",
  "benefit4_title", "benefit4_body",
  "why_this_helps", "accessibility_notes", "setup_time",
];

/** True when there is a benefit to write the second clause from. */
export function hasBenefitCopy(copy: AlivioCopy): boolean {
  return [1, 2, 3, 4].some((n) => {
    const t = copy[`benefit${n}_title` as keyof AlivioCopy];
    const b = copy[`benefit${n}_body` as keyof AlivioCopy];
    return !!(String(t ?? "").trim() || String(b ?? "").trim());
  });
}

function readBlock(title: string, copy: AlivioCopy): string {
  const lines = [`product: ${title || "(untitled)"}`];
  for (const k of READS) {
    const v = copy[k];
    if (typeof v === "string" && v.trim()) lines.push(`${k}: ${v.trim()}`);
  }
  return lines.join("\n");
}

export type SpoonCostResult = {
  /** The line to store, or null when nothing may be stored. */
  line: string | null;
  /**
   * The line matches one of the brief's examples word for word. Stored anyway
   * — for a product that IS one of the examples it is the right answer — but
   * surfaced, because it is the first thing to look at in the client's
   * spot-check of the first twenty.
   */
  echoedExample?: boolean;
  /** Why it is null: the model's sentinel, or unrepairable output. */
  reason?: "NEEDS_BENEFIT_COPY" | "invalid" | "error";
  issues?: SpoonCostIssue[];
};

/**
 * Write the spoon cost line for one product.
 *
 * MUST RUN AFTER THE BENEFIT COPY. Short-circuits to NEEDS_BENEFIT_COPY without
 * spending a call when there are no benefits, which is the same outcome the
 * model would return and costs nothing.
 *
 * Up to two repair rounds, because the character count is the failure mode the
 * client called out and it is a mechanical one — a model shown "that clause is
 * 58 characters, it must be 65-70" fixes it, and a model shown nothing repeats
 * it. An unrepairable line is returned as null and NOT stored.
 */
export async function generateSpoonCost(
  product: { title?: string | null },
  copy: AlivioCopy,
  opts: { therapeutic?: boolean } = {},
): Promise<SpoonCostResult> {
  if (!hasBenefitCopy(copy)) {
    return { line: null, reason: "NEEDS_BENEFIT_COPY", issues: ["No benefit copy to read from."] };
  }

  const prompt = SPOON_PROMPT.replace("{{copy}}", readBlock(String(product.title ?? ""), copy)).replace(
    "{{therapeutic}}",
    opts.therapeutic
      ? "IS a TENS or EMS unit. Pain-relief wording is permitted."
      : "is NOT a TENS or EMS unit. Pain-relief wording is NOT permitted.",
  );

  let last = "";
  let issues: SpoonCostIssue[] = [];
  for (let round = 0; round <= 2; round++) {
    let out: string;
    try {
      // PLAIN TEXT, and the answer is extracted from it.
      //
      // Two live runs decided this. Asked for text, the model returned its
      // character counting and three candidate lines. Asked for JSON, it put
      // the same counting INSIDE the string, ran past the token limit and came
      // back as unparseable JSON — strictly worse, because a broken parse
      // throws away the answer that was sitting in the middle of it.
      //
      // The counting is the brief working as intended ("Count it. Rewrite
      // until it lands in range"), so the fix is to read the reply rather than
      // to fight it: take the last line that looks like an answer, and give it
      // enough tokens to finish counting first.
      out = await claudeText({
        system:
          `You write one spoon cost line. Do your character counting silently and output ` +
          `the finished line on its own, with nothing before or after it. No commentary, ` +
          `no candidates, no working. If there is no benefit copy to read from, output ` +
          `exactly NEEDS_BENEFIT_COPY.`,
        prompt:
          round === 0
            ? prompt
            : `${prompt}\n\n## YOUR PREVIOUS ANSWER WAS WRONG\n\nYou wrote:\n${last}\n\n` +
              issues.map((i) => `- ${i}`).join("\n") +
              `\n\nOutput the corrected line only. Count sentence 2 silently first, and do not ` +
              `put the count or your working in the answer.`,
        // Generous on purpose: the failure mode is the model being CUT OFF
        // mid-count, which loses the answer entirely.
        maxTokens: 3000,
        temperature: 0.2,
      });
    } catch (e) {
      console.error(`[spoon-cost] generation failed: ${(e as Error).message?.slice(0, 200)}`);
      return { line: null, reason: "error", issues: [(e as Error).message?.slice(0, 200) ?? "error"] };
    }

    // Models like to wrap a one-line answer in quotes or a code fence even when
    // told not to. Strip that before validating rather than failing on it.
    last = extractSpoonLine(
      out.trim().replace(/^```[a-z]*\s*|\s*```$/g, "").replace(/^["'`]|["'`]$/g, "").trim(),
    );

    if (last === "NEEDS_BENEFIT_COPY") {
      return { line: null, reason: "NEEDS_BENEFIT_COPY", issues: ["Model reported no benefit copy."] };
    }

    issues = validateSpoonCost(last, opts);

    // Format-valid but lifted from the brief's examples. Worth ONE round, and
    // never worth failing over.
    //
    // The first live run was a pill organiser, and the model returned the
    // brief's pill organiser example verbatim three times running. Blocking it
    // turned a line that was format-valid AND right for the product into an
    // empty field, which is worse than the thing the block was protecting
    // against. When a product genuinely is one of the ten examples, the example
    // IS the answer — so ask once for something written from this product's own
    // benefits, then take what comes and flag it for the reviewer.
    if (!issues.length) {
      const echoed = echoesExample(last);
      if (echoed && round === 0) {
        issues = [
          `Sentence 2 is copied word for word from an example in the brief. Write it from THIS ` +
            `product's benefit copy instead. The examples show the format and the scale, they ` +
            `are not answers. The rating numbers may stay if they are right.`,
        ];
      } else {
        return { line: last, echoedExample: echoed };
      }
    }
  }

  console.warn(
    `[spoon-cost] ${product.title ?? "(untitled)"}: unrepairable after 3 attempts, storing nothing:\n` +
      issues.map((i) => `  - ${i}`).join("\n") +
      `\n  last: ${last}`,
  );
  return { line: null, reason: "invalid", issues };
}
