import Anthropic from "@anthropic-ai/sdk";
import { getSession } from "@/lib/session";
import { claudeInCooldown, markClaudeDown, markClaudeUp } from "@/lib/ai-cooldown";
import { currentStoreKeys } from "@/lib/hub/key-context";

/**
 * Post-generation QA grader.
 *
 * After an image is generated, a vision model screens it and grades it. If it
 * finds real defects (wrong/duplicated product, garbled text, wrong scale,
 * artefacts) it returns concrete, actionable problems that get fed back to the
 * generator for a targeted image-to-image correction (see correctImage +
 * generateHubImage's screen loop).
 *
 * Model-agnostic: Claude vision when an Anthropic key is configured, Gemini
 * vision otherwise — so it works today and upgrades to Claude the moment the
 * key is set, with no code change.
 *
 * FAILS CLOSED. It used to fail open: a grader that errored, had no key, or
 * returned unparseable output returned score 10 / pass true. That did not just
 * miss defects, it laundered them into approvals and left no record that the
 * check never ran. An image we could not see is now not deliverable, and is
 * routed to a human instead of the store.
 */

const CLAUDE_VISION_MODEL = process.env.CLAUDE_VISION_MODEL || "claude-sonnet-4-5";
const GEMINI_VISION_MODEL = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

type Img = { bytes: Uint8Array; mimeType: string };

/**
 * What kind of defect this is, so the correction can be routed rather than
 * always applying the same repair.
 *
 * The distinction that matters: a texture that is ABSENT cannot be repaired by
 * editing, because the flawed image contains no texture information to work
 * from — it has to be regenerated from the photograph. A texture that is merely
 * degraded can be edited, which is the model's stronger direction. Removing a
 * duplicate by editing is the worst case of all: this code already carries the
 * observation that asking for a removal "tripled the product".
 */
export type ImageDefect =
  | "ok"
  | "texture_absent"
  | "texture_degraded"
  | "duplicate_or_ghost"
  | "invented_element"
  | "geometry_wrong"
  | "text_garbled"
  | "scale_wrong"
  | "identity_wrong"
  | "other";

export type ImageGrade = {
  score: number; // 0-10
  pass: boolean;
  /** Primary defect class, for routing the correction. */
  defect: ImageDefect;
  /** Counted inventory, e.g. { mat: 1, pillow: 2 }. A count mismatch is a hard fail. */
  counts: Record<string, number>;
  problems: string[]; // concrete, actionable fixes for the generator
  summary: string;
  /**
   * "error" means the grader could not see the image. That is NOT a pass: an
   * ungraded image must reach a human, not the store.
   */
  grader: "claude" | "gemini" | "none" | "error";
};

/** Screening is on by default; disable with HUB_SCREEN=0. */
export function screenConfigured(): boolean {
  return process.env.HUB_SCREEN !== "0";
}
/** How many correction rounds to attempt when a shot fails QA (default 2). */
export function screenMaxCorrections(): number {
  const n = Number(process.env.HUB_SCREEN_MAX);
  return Number.isFinite(n) && n >= 0 ? Math.min(3, Math.floor(n)) : 2;
}
/** Minimum score (0-10) considered deliverable (default 7). */
export function screenMinScore(): number {
  const n = Number(process.env.HUB_SCREEN_MIN);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? n : 7;
}
/**
 * How to correct a rejected image:
 *  - "regen" (default): regenerate fresh with the problems injected as avoidance
 *    instructions. Reliable across all defect types.
 *  - "edit": image-to-image repair of the flawed image. Preserves composition but
 *    is unreliable at REMOVING things (Nano Banana tends to add — a "remove the
 *    duplicate unit" edit tripled the product in testing).
 */
export function screenMode(): "regen" | "edit" {
  return process.env.HUB_SCREEN_MODE === "edit" ? "edit" : "regen";
}

const SYSTEM =
  "You are a ruthless e-commerce QA art director. You grade a GENERATED product image against the " +
  "REFERENCE image(s) that define the true product (and, if a person is shown, their true face). " +
  "You only fail an image for CLEAR, real defects — not minor aesthetic taste.";

function buildPrompt(shotHint?: string, graphicTemplate?: boolean, hasFounder?: boolean): string {
  // Group 4/5 feature & lifestyle shots are marketing TEMPLATE graphics whose
  // background is a deliberate flat brand-colour panel or gradient (a recreation
  // of the client's PDF templates). Without this note the grader fails them for a
  // "background that doesn't match the reference" and for the solid panel as an
  // "invented element" — false defects that made these shots score 0.
  const templateNote = graphicTemplate
    ? "IMPORTANT — this is a MARKETING TEMPLATE graphic, NOT a studio product photo. Its background is a " +
      "DELIBERATE flat solid brand-colour panel or smooth brand gradient and will NOT match the reference " +
      "photo's background. Do NOT penalise the background for differing from the reference, and do NOT treat " +
      "the solid/gradient panel or empty coloured blocks as invented elements or props. Overlaid HEADLINES, " +
      "text cards, caption panels, header pills and translucent copy blocks are the TEMPLATE'S OWN DESIGN — " +
      "they are never invented elements, never props, and never a reason to fail; the same goes for callout arrows, leader lines and feature icons that label the product or its parts; judge only whether their " +
      "words follow the marketing-text rules below. A person shown using the product, partially covering it, " +
      "is also part of the template. Judge ONLY the PRODUCT itself (fidelity, count, scale) and the marketing-text rules. " +
      "The product's SHAPE and the SIZE of its surface pattern are still part of fidelity: a pillow drawn with a fine mesh " +
      "or a different outline than the reference is a DIFFERENT PRODUCT and must fail. Apply point 10 (surface pattern) " +
      "as written, which already skips it when the product is too small in the frame to judge.\n\n"
    : "";
  return (
    templateNote +
    "Grade the GENERATED image (the LAST image) from 0-10. Check EVERY point below and fail on ANY clear defect:\n" +
    "1. PRODUCT FIDELITY — does it match the reference exactly (shape, colour, materials, real labels)? Fail if the product was redesigned, recoloured, or given parts it doesn't have.\n" +
    "2. COMPLETENESS — is the WHOLE product shown, with every compartment, section, row and part present and in proportion? Fail if any part is cropped off, missing, or the product is only partially shown (e.g. only a few compartments of a full organiser, a missing base, a dropped first cell) UNLESS the shot is explicitly an extreme macro detail crop.\n" +
    "3. CONSISTENCY — is it the SAME product variant as the reference (same configuration, same empty-vs-filled state, no extra objects like loose pills, a pen or a marker that are not part of the product)? Fail on a different variant or stray objects.\n" +
    "4. DUPLICATION / COUNT — is the correct number of product units shown? Fail on accidental duplicates, or on multiple units merged/held as if they were one.\n" +
    "5. TEXT ON PRODUCT — is any lettering printed on the product garbled, misspelled, warped, mirrored, or gibberish? Fail if so.\n" +
    "6. MARKETING TEXT — if the image has overlaid headline/benefit/caption text: is it free of EM DASHES and EN DASHES? ONLY the long dash characters (— and –) count. A comma is not a dash. The short hyphen inside a word (eco-friendly, on-the-go, 2-pack) is NOT a dash and is completely fine. Read the actual characters; if you cannot clearly SEE a long dash glyph, this point passes — never fail it on suspicion. Also fail if a caption describes a scene that does not match the image (e.g. caption says 'nightstand' but the product is on a bed).\n" +
    "7. INVENTED ELEMENTS — fail on any prop, cloth, plant, food, watermark, logo, or graphic overlay that is not the real product and not called for by the shot.\n" +
    "8. FRAMING — fail if there is a visible box, border, frame, panel edge, or paste seam drawn around the product (the product should sit naturally on the background, not inside a rectangle).\n" +
    (hasFounder
      ? "11. PERSON IDENTITY (hard rule) — the first image is the FOUNDER. The person in the GENERATED image MUST be that same woman: same face, facial features, skin tone, hair colour and style, age. A different, generic, younger, blonde, male or otherwise unrelated person is a CRITICAL failure: set defect to identity_wrong, pass=false, score 3 or lower, and add the problem \"the person must be the founder from the first reference image, with her exact face and hair\". Do not excuse it because the product looks right. If no person is visible, this point does not apply.\n"
      : "") +
    "9. SCALE — is the product a believable real-world size relative to hands/body/scene?\n" +
    // The failure that prompted this rule: a mat whose entire identity is a
    // field of ~6,900 acupressure spikes was rendered as a plain black mat. The
    // old rubric had no surface item, so a total texture loss could only show up
    // as a soft "fidelity" quibble instead of the hard defect it is.
    // Calibrated against real output rather than written from first principles.
    // The first version of this rule failed ANY softness, and promptly failed a
    // front view measuring 63% of the reference's detail — better than the 51%
    // shot the client had already accepted. A product photographed whole, at
    // studio distance, is always softer than a macro reference: that is optics,
    // not a defect. Fail what is MISSING, deduct for what is soft.
    // Only judge texture where texture is resolvable. Without this, a marketing
    // panel showing the product at thumbnail size, or a macro crop framed quite
    // differently from the reference, gets failed for detail the pixels could
    // never have carried. Both were scored 0 on a re-grade that had previously
    // scored them 9 and 10.
    "10. SURFACE PATTERN — judge this ONLY if the product is large enough in the frame for its surface " +
    "detail to be resolvable, and the shot is a photograph of the product rather than a marketing " +
    "graphic. If the product is small in frame, far away, held at arm's length, or one element of a " +
    "composed panel, SKIP this point entirely and do not mention texture. Otherwise: if the reference " +
    "product has a repeating surface texture (spikes, studs, " +
    "perforations, quilting, mesh, knurling, ribbing), that texture must still be THERE. A surface " +
    "rendered PLAIN, BLANK or SMOOTH where the reference is clearly textured is an AUTOMATIC 0 and a " +
    "hard fail, however good the rest of the image looks; so is texture that covers only part of a " +
    "surface and fades to nothing across the rest. But texture that is PRESENT and merely a little " +
    "softer or lower-contrast than a close-up reference is NORMAL for a whole-product shot: do NOT fail " +
    "it for that alone, deduct at most one point.\n" +
    (shotHint ? `11. SHOT INTENT — ${shotHint}\n` : "") +
    // An integer is a far more reliable thing to ask a vision model for than a
    // holistic score. The ghosted duplicate scored 3/10, which a threshold of 7
    // catches but a threshold of 4 would not; a count of 2 where 1 is expected
    // catches it every time.
    "\nCOUNTS — for each distinct product part, return an integer count as seen in the REFERENCE " +
    'image(s) and in the GENERATED image, e.g. {"mat": {"ref": 1, "gen": 1}, "pillow": {"ref": 1, "gen": 2}}. ' +
    "Count a blurred, ghosted, translucent or duplicated copy as a SEPARATE instance. Be literal: if " +
    "you can see two pillows in the generated image, even if one is faint, gen is 2. A product that " +
    "genuinely comes with several identical parts (four electrode pads, two straps) is NOT a " +
    "duplication — that is why the reference count matters.\n" +
    "\nDEFECT — classify the SINGLE most serious problem as one of: ok, texture_absent (a repeating " +
    "surface texture is missing entirely), texture_degraded (present but soft, smeared or partial), " +
    "duplicate_or_ghost, invented_element, geometry_wrong, text_garbled, scale_wrong, identity_wrong (the person is not the founder), other.\n" +
    "\nScoring: 8-10 deliverable; 4-7 has real problems; 0-3 badly wrong. Set pass=true only if there are NO clear defects across ALL points above. " +
    "For every problem, write a SHORT imperative instruction the image generator can act on directly " +
    '(e.g. "show the complete organiser with all 28 compartments, none cropped", "remove the em dash from the headline", "remove the loose pills and pen", "remove the box drawn around the product"). ' +
    'Return STRICT JSON only: {"score": <0-10>, "pass": <boolean>, "defect": "<defect>", "counts": {"<part>": {"ref": <int>, "gen": <int>}}, "problems": ["..."], "summary": "<one short line>"}.'
  );
}

/**
 * The grader could not see the image.
 *
 * This used to return a perfect 10 and pass=true. A gate that reports "flawless"
 * when it is blind does not merely fail to catch defects, it LAUNDERS them into
 * approvals, and leaves no trace that the check never ran. Ungraded now means
 * not deliverable: the shot goes to a human instead of the store.
 */
function ungraded(reason: string): ImageGrade {
  return {
    score: 0,
    pass: false,
    defect: "other",
    counts: {},
    problems: [],
    summary: `not graded: ${reason}`,
    grader: "error",
  };
}

export async function gradeImage(opts: {
  image: Img;
  references?: Img[];
  shotHint?: string;
  /** This shot is a marketing template graphic — exempt its deliberate brand-panel background. */
  graphicTemplate?: boolean;
  /** The founder photo. When given, the person in the image must be her (identity is graded). */
  founder?: Img;
}): Promise<ImageGrade> {
  // 4, matching gradeReferenceUrls upstream - slicing to 3 silently dropped
  // the last grading anchor (often the macro).
  const references = (opts.references ?? []).slice(0, 4);
  const prompt = buildPrompt(opts.shotHint, opts.graphicTemplate, !!opts.founder);
  try {
    const session = await getSession();
    const anthropicKey = currentStoreKeys()?.anthropic || session.anthropicApiKey || process.env.ANTHROPIC_API_KEY;
    // Circuit-breaker: skip Claude while it's in cooldown (known down) and grade
    // straight on Gemini; Claude is retried automatically after the window.
    if (anthropicKey && !claudeInCooldown()) {
      try {
        const g = await gradeWithClaude(anthropicKey, opts.image, references, prompt, opts.graphicTemplate, opts.founder);
        markClaudeUp();
        return g;
      } catch (e) {
        markClaudeDown();
        console.warn(`[hub] Claude vision grade failed, falling back to Gemini: ${(e as Error).message}`);
      }
    }
    return await gradeWithGemini(opts.image, references, prompt, opts.graphicTemplate, opts.founder);
  } catch {
    // Fails CLOSED: a grader that broke means an image nobody has seen, and
    // ungraded() is not a pass. (An earlier comment here said "fail-open",
    // which is what the old behaviour was and exactly the bug it caused.)
    return ungraded("grader threw");
  }
}

async function gradeWithClaude(
  apiKey: string,
  image: Img,
  references: Img[],
  prompt: string,
  graphicTemplate?: boolean,
  founder?: Img,
): Promise<ImageGrade> {
  const client = new Anthropic({ apiKey });
  const content: Anthropic.MessageParam["content"] = [];
  if (founder) {
    content.push({ type: "text", text: "FOUNDER (the ONLY person who may appear in the generated image):" });
    content.push({ type: "image", source: { type: "base64", media_type: mediaType(founder.mimeType), data: b64(founder.bytes) } });
  }
  references.forEach((r) => {
    content.push({ type: "text", text: "REFERENCE:" });
    content.push({ type: "image", source: { type: "base64", media_type: mediaType(r.mimeType), data: b64(r.bytes) } });
  });
  content.push({ type: "text", text: "GENERATED image to grade:" });
  content.push({ type: "image", source: { type: "base64", media_type: mediaType(image.mimeType), data: b64(image.bytes) } });
  content.push({ type: "text", text: prompt });

  const msg = await client.messages.create({
    model: CLAUDE_VISION_MODEL,
    max_tokens: 700,
    system: SYSTEM,
    messages: [{ role: "user", content }],
  });
  const text = msg.content.map((b) => ("text" in b ? b.text : "")).join("");
  return parseGrade(text, "claude", graphicTemplate);
}

async function gradeWithGemini(
  image: Img,
  references: Img[],
  prompt: string,
  graphicTemplate?: boolean,
  founder?: Img,
): Promise<ImageGrade> {
  const session = await getSession();
  const apiKey = currentStoreKeys()?.gemini || session.geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) return ungraded("no vision key configured");

  const parts: Array<{ text: string } | { inline_data: { mime_type: string; data: string } }> = [
    { text: SYSTEM },
  ];
  if (founder) {
    parts.push({ text: "FOUNDER (the ONLY person who may appear in the generated image):" });
    parts.push({ inline_data: { mime_type: founder.mimeType || "image/png", data: b64(founder.bytes) } });
  }
  references.forEach((r) => {
    parts.push({ text: "REFERENCE:" });
    parts.push({ inline_data: { mime_type: r.mimeType || "image/png", data: b64(r.bytes) } });
  });
  parts.push({ text: "GENERATED image to grade:" });
  parts.push({ inline_data: { mime_type: image.mimeType || "image/png", data: b64(image.bytes) } });
  parts.push({ text: prompt });

  const res = await fetch(`${GEMINI_BASE}/models/${GEMINI_VISION_MODEL}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }),
  });
  if (!res.ok) throw new Error(`gemini grade ${res.status}`);
  const body = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
  return parseGrade(text, "gemini", graphicTemplate);
}

function parseGrade(
  text: string,
  grader: "claude" | "gemini",
  graphicTemplate?: boolean,
): ImageGrade {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return ungraded(`${grader} returned no JSON`);
  type Raw = {
    score?: number;
    pass?: boolean;
    defect?: unknown;
    counts?: unknown;
    problems?: unknown;
    summary?: string;
  };
  let j: Raw;
  try {
    j = JSON.parse(m[0]) as Raw;
  } catch {
    // Brace-containing but invalid JSON. Not a pass: we still have not seen the
    // image. Returning here rather than throwing keeps a healthy Claude out of
    // the circuit breaker's cooldown, which a throw would trigger.
    return ungraded(`${grader} returned invalid JSON`);
  }
  // No score is NOT a default-8. A reply of bare {} is valid JSON, matched the
  // regex, and passed the gate at 8/10 without the model saying anything about
  // the image - the exact laundering ungraded() exists to prevent.
  if (!Number.isFinite(j.score)) return ungraded(`${grader} returned JSON without a score`);
  const score = Math.max(0, Math.min(10, Number(j.score)));
  const problems = Array.isArray(j.problems)
    ? j.problems.map((p) => String(p)).filter(Boolean).slice(0, 6)
    : [];

  const DEFECTS: ImageDefect[] = [
    "ok", "texture_absent", "texture_degraded", "duplicate_or_ghost",
    "invented_element", "geometry_wrong", "text_garbled", "scale_wrong", "identity_wrong", "other",
  ];
  const raw = String(j.defect ?? "").trim().toLowerCase();
  const defect: ImageDefect = (DEFECTS as string[]).includes(raw) ? (raw as ImageDefect) : "other";

  // Accept both count shapes: the comparative {ref, gen} pairs asked for
  // above, and the older bare integers (an old prompt cached somewhere, or a
  // model that simplified). `counts` keeps the GENERATED count for the callers
  // that read it; refCounts remembers what the reference showed.
  const counts: Record<string, number> = {};
  const refCounts: Record<string, number> = {};
  if (j.counts && typeof j.counts === "object" && !Array.isArray(j.counts)) {
    for (const [k, v] of Object.entries(j.counts as Record<string, unknown>)) {
      const key = String(k).slice(0, 40);
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const gen = Number((v as { gen?: unknown }).gen);
        const ref = Number((v as { ref?: unknown }).ref);
        if (Number.isFinite(gen) && gen >= 0) counts[key] = Math.round(gen);
        if (Number.isFinite(ref) && ref >= 0) refCounts[key] = Math.round(ref);
      } else {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) counts[key] = Math.round(n);
      }
    }
  }

  // A counted duplicate is a hard fail regardless of the holistic score. The
  // ghosted pillow scored 3/10 — caught by a threshold of 7, missed by one of 4,
  // but caught every time by "you can see two pillows and there should be one".
  //
  // EXCEPT on a marketing template, which shows the product several times ON
  // PURPOSE: a four-panel layout has four panels. Applying the rule there
  // rejected two templates the grader had just scored 9 and 10 and described as
  // "accurately shown" and "perfect". A count is only evidence of a duplicate
  // when exactly one of the thing was expected.
  // A duplicate is a render showing MORE of a part than the reference does.
  // The old rule (any count > 1) hard-failed every product that legitimately
  // ships with several identical parts — a TENS unit's four electrode pads
  // would have failed all 24 shots, forever, burning the regen budget each
  // time. When the model gave no reference count, fall back to the old rule.
  const duplicated =
    !graphicTemplate
    && Object.entries(counts).some(([k, gen]) =>
      refCounts[k] != null ? gen > refCounts[k] : gen > 1,
    );
  const texturedGone = defect === "texture_absent";
  // A wrong person is never deliverable, whatever the holistic score says.
  const wrongPerson = defect === "identity_wrong";
  // A product drawn at the wrong size is a defect whatever the holistic score says.
  const wrongScale = defect === "scale_wrong";
  const pass =
    !duplicated
    && !texturedGone
    && !wrongPerson
    && !wrongScale
    && (j.pass === true || (j.pass === undefined && score >= screenMinScore()));

  return {
    score: texturedGone ? Math.min(score, 2) : wrongPerson ? Math.min(score, 3) : wrongScale ? Math.min(score, 4) : score,
    pass,
    defect: duplicated && defect === "ok" ? "duplicate_or_ghost" : defect,
    counts,
    problems,
    summary: String(j.summary ?? "").slice(0, 200),
    grader,
  };
}

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
function mediaType(mime: string): "image/png" | "image/jpeg" | "image/webp" | "image/gif" {
  const m = (mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return "image/jpeg";
  if (m.includes("webp")) return "image/webp";
  if (m.includes("gif")) return "image/gif";
  return "image/png";
}
