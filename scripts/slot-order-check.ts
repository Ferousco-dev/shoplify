/**
 * Sign-off check for the client's 25-slot carousel order and the spoon cost
 * format. Read-only, no network, no Shopify, no model calls — it proves the
 * MAPPING is right, which is the thing that was asked for before sign-off.
 *
 *   npm run slots:check
 *
 * The expected table below is transcribed from the client's own order. It is
 * duplicated on purpose: a check that imports the thing it is checking proves
 * only that the file parses.
 */
import {
  ALIVIO_SLOTS,
  slotFor,
  slotFilename,
  variantsForShot,
  missingSlots,
  slotShotExists,
} from "../src/lib/hub/slots";
import { ACTIVE_SHOTS, getShot } from "../src/lib/hub/shots";
import { validateSpoonCost, parseSpoonCost, echoesExample, extractSpoonLine } from "../src/lib/hub/spoon-cost-format";
import { METAFIELD_SPEC } from "../src/lib/hub/spec";
import { imageSlotKey, IMAGE_SLOT_DEFINITIONS } from "../src/lib/hub/image-slots";

const EXPECTED: Array<[number, string]> = [
  [1, "front"], [2, "benefits"], [3, "whats-included"], [4, "hands-pink"],
  [5, "loved-by-spoonies"], [6, "stats"], [7, "three-focus"], [8, "angle-left"],
  [9, "angle-right"], [10, "back"], [11, "detail-1"], [12, "detail-2"],
  [13, "detail-3"], [14, "flatlay"], [15, "quadrants"], [16, "hero-float"],
  [17, "hands-blue"], [18, "hands-lilac"], [19, "headline"], [20, "founder"],
  [21, "founder-blue"], [22, "ugc-title"], [23, "ugc-1"],
  [24, "ugc-2"], [25, "ugc-3"],
];

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
};

console.log("\nCAROUSEL ORDER\n");
ok("25 slots defined", ALIVIO_SLOTS.length === 25, `${ALIVIO_SLOTS.length}`);
for (const [nn, slot] of EXPECTED) {
  const got = ALIVIO_SLOTS.find((s) => s.nn === nn);
  ok(`${String(nn).padStart(2, "0")} = ${slot}`, got?.slot === slot, `got ${got?.slot ?? "nothing"}`);
}
ok("numbers are 1-25 with no gaps or duplicates",
  JSON.stringify(ALIVIO_SLOTS.map((s) => s.nn).sort((a, b) => a - b)) ===
    JSON.stringify(Array.from({ length: 25 }, (_, i) => i + 1)));
ok("every slot name is unique", new Set(ALIVIO_SLOTS.map((s) => s.slot)).size === 25);

console.log("\nEVERY SLOT HAS A SHOT THAT EXISTS\n");
ok("no slot without a shot", missingSlots().length === 0,
  missingSlots().map((s) => s.slot).join(", "));
ok("no slot points at a shot that is not in the catalogue",
  ALIVIO_SLOTS.every(slotShotExists),
  ALIVIO_SLOTS.filter((s) => !slotShotExists(s)).map((s) => s.slot).join(", "));
ok("whats-included has its restored recipe", !!getShot("detail_inclusions")?.recipe);
ok("no shot is paused out from under a slot",
  ALIVIO_SLOTS.every((s) => !s.shotId || !getShot(s.shotId)?.paused),
  ALIVIO_SLOTS.filter((s) => s.shotId && getShot(s.shotId)?.paused).map((s) => s.slot).join(", "));

console.log("\nHANDS FAN-OUT (one shot, three slots)\n");
const handVariants = variantsForShot("human_hands");
ok("human_hands makes 3 jobs", handVariants.length === 3, handVariants.join(", "));
for (const [variant, slot] of [
  ["blush_bloom", "hands-pink"], ["cloud_blue", "hands-blue"], ["lavender_haze", "hands-lilac"],
] as const) {
  ok(`${variant} resolves to ${slot}`, slotFor("human_hands", variant)?.slot === slot);
}
ok("an unknown variant resolves to nothing (never borrows another slot)",
  slotFor("human_hands", "sky_blue") === undefined);

console.log("\nJOBS PER PRODUCT\n");
const perProduct = ACTIVE_SHOTS.reduce((n, s) => n + variantsForShot(s.id).length, 0);
ok("25 jobs enqueued per product", perProduct === 25, `${perProduct}`);

console.log("\nFILENAMES CARRY THE NEW POSITIONS\n");
for (const [shotId, variant, expected] of [
  ["angle_front", null, "ALV-TEC-001_01_front.jpg"],
  ["feat_benefits", null, "ALV-TEC-001_02_benefits.jpg"],
  ["detail_inclusions", null, "ALV-TEC-001_03_whats-included.jpg"],
  ["human_hands", "blush_bloom", "ALV-TEC-001_04_hands-pink.jpg"],
  ["human_reviews", null, "ALV-TEC-001_05_loved-by-spoonies.jpg"],
  ["human_founder", null, "ALV-TEC-001_20_founder.jpg"],
  ["life_ugc3", null, "ALV-TEC-001_25_ugc-3.jpg"],
] as const) {
  const got = slotFilename({ sku: "ALV-TEC-001", productId: "p", shotId, colourVariant: variant, ext: "jpg", version: 1 });
  ok(expected, got === expected, `got ${got}`);
}

console.log("\nTHEME BINDING (the metafield names must NOT move with the order)\n");
ok("25 slot definitions", IMAGE_SLOT_DEFINITIONS.length === 25);
// The namespace is applied separately, so the theme sees custom.alivio_img_founder.
const bind = (slot: string) => {
  const d = IMAGE_SLOT_DEFINITIONS.find((x) => x.slot === slot);
  return d ? `${d.namespace}.${d.key}` : "(none)";
};
ok("founder still binds to custom.alivio_img_founder",
  bind("founder") === "custom.alivio_img_founder", bind("founder"));
ok("whats-included binds to custom.alivio_img_whats_included",
  bind("whats-included") === "custom.alivio_img_whats_included", bind("whats-included"));
ok("imageSlotKey is namespace-free", imageSlotKey("founder") === "alivio_img_founder", imageSlotKey("founder"));
ok("every definition key is unique",
  new Set(IMAGE_SLOT_DEFINITIONS.map((d) => d.key)).size === 25);

console.log("\nSPOON COST FORMAT\n");
const spec = METAFIELD_SPEC.find((f) => f.key === "energy_cost")!;
ok("energy_cost has its own pass", spec.ownPass === true);
ok("energy_cost range fits the required format", spec.min >= 95 && spec.max >= 107,
  `${spec.min}-${spec.max}`);

// The client's ten worked examples must all pass unchanged. If one of these
// fails the validator is wrong, not the example.
const GOLD: Array<[string, boolean]> = [
  ["Spoon cost 0/10, spoons saved 4/10. Nothing to operate at all, saves the standing for something else.", false],
  ["Spoon cost 0/10, spoons saved 2/10. Nothing to set up, takes the pressure off sore hips and shoulders.", false],
  ["Spoon cost 1/10, spoons saved 3/10. One press and it turns, opens what your hands cannot on a bad day.", false],
  ["Spoon cost 1/10, spoons saved 2/10. Sit the kettle in and tilt, no lifting the weight with sore wrists.", false],
  ["Spoon cost 1/10, spoons saved 3/10. Hold and reach, washes the bits you cannot get to without bending.", false],
  ["Spoon cost 1/10, spoons saved 3/10. Two buttons and the pads on, drug-free pain relief when you need it.", true],
  ["Spoon cost 1/10, spoons saved 3/10. Unroll it and lie down, spreads the pressure right across a sore back.", false],
  ["Spoon cost 1/10, spoons back 3/10. Heavy to move once, then the weight settles you while you lie there.", false],
  ["Spoon cost 2/10, spoons saved 4/10. Fill it once with focus, then no remembering for the rest of the week.", false],
  ["Spoon cost 2/10, spoons back 3/10. Costs a bit of attention, gives you somewhere else to be for an hour.", false],
];
for (const [line, therapeutic] of GOLD) {
  const issues = validateSpoonCost(line, { therapeutic });
  ok(`gold: ${line.slice(35, 60)}...`, issues.length === 0, issues.join(" | "));
}
ok("the numbers parse back out", parseSpoonCost(GOLD[0][0])?.cost === 0 && parseSpoonCost(GOLD[0][0])?.saved === 4);
ok("'back' is recognised", parseSpoonCost(GOLD[7][0])?.mode === "back");

// And the failures the client warned about must all be caught.
const BAD: Array<[string, string]> = [
  ["Uses about 2 spoons.", "the old short prose the field used to return"],
  ["Spoon cost 2, spoons saved 4. Fill it once with focus, then no remembering for the week.", "bare numbers, no /10"],
  ["Spoon cost 12/10, spoons saved 4/10. Fill it once with focus, then no remembering all week.", "above 10"],
  ["Spoon cost 1/10, spoons saved 3/10. One press and it turns, opens jars.", "sentence 2 too short"],
  ["Spoon cost 1/10, spoons saved 3/10. One press and it turns, opens what your hands cannot manage on a really bad day.", "sentence 2 too long"],
  ["Spoon cost 1/10, spoons saved 3/10. One press and it turns and opens what your hands cannot do.", "no comma / one clause"],
  ["Spoon cost 1/10, spoons saved 3/10. One press, it turns, opens what your hands cannot on a day.", "three clauses"],
  ["Spoon cost 1/10, spoons saved 3/10. Unroll it and lie down, resets your nervous system nicely.", "physiological claim"],
  ["Spoon cost 1/10, spoons saved 3/10. Unroll it and lie down, uses 3 of your energy for the day.", "implies a daily total"],
  ["Spoon cost 1/10, spoons saved 3/10. Two buttons and the pads on, drug-free pain relief for you.", "pain relief on a non-device"],
];
for (const [line, why] of BAD) {
  ok(`rejects: ${why}`, validateSpoonCost(line, { therapeutic: false }).length > 0, `accepted "${line}"`);
}
ok("NEEDS_BENEFIT_COPY is a failure, not a value",
  validateSpoonCost("NEEDS_BENEFIT_COPY").length > 0);

// Seen on the first live run: the model returned the brief's pill organiser
// example verbatim for a pill organiser, with a clause from the example rather
// than from the product's benefits. Valid format, wrong source.
ok("the examples are valid FORMAT", GOLD.every(([l, t]) => validateSpoonCost(l, { therapeutic: t }).length === 0));
ok("but echoing one is caught as a sourcing fault", GOLD.every(([l]) => echoesExample(l)));
ok("a line written for the product is not flagged",
  !echoesExample("Spoon cost 2/10, spoons saved 3/10. Fill both trays on Sunday, then the week needs no thinking."));

// The scratchpad the model actually returned on the first live run.
const SCRATCH = `I need sentence 2 to be 65-70 characters with exactly one comma.
Candidate: "Fill both trays once a week, skip the daily pill-counting task."
63. Too short. Try:
Spoon cost 2/10, spoons saved 3/10. Fill both trays on Sunday, then the week needs no thinking.`;
ok("the answer is recovered from a reply with the working shown",
  extractSpoonLine(SCRATCH) === "Spoon cost 2/10, spoons saved 3/10. Fill both trays on Sunday, then the week needs no thinking.",
  extractSpoonLine(SCRATCH));

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
