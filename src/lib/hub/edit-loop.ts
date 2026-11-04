import { supabaseAdmin } from "@/lib/supabase-admin";
import { claudeJson } from "@/lib/claude";
import { fetchReferenceImage, geminiJsonVision } from "@/lib/gemini";
import { editImage, generateBestOfN } from "@/lib/hub/best-of";
import { gradeHubImage } from "@/lib/hub/engines";
import { getFounderReferenceUrl } from "@/lib/hub/founder";
import { measureEditDiff, describeEditDiff } from "@/lib/hub/edit-diff";
import { rememberCorrection } from "@/lib/hub/correction-memory";
import { readProductMemory, readStoreMemory } from "@/lib/hub/correction-memory";
import { screenText } from "@/lib/hub/claims";
import { brandPunctuation } from "@/lib/hub/brand";
import { getSupplierData, primarySupplierReference } from "@/lib/hub/shot-prompt";
import { pickCleanReference } from "@/lib/hub/pick-reference";
import { getShot, TEXT_COMPOSITED_SHOTS } from "@/lib/hub/shots";
import { getHubStorage } from "@/lib/hub/storage";
import { toJpeg } from "@/lib/hub/renditions";

/**
 * The conversational edit loop. DES-101..104, DES-106.
 *
 * The client's message goes through four stages, each of which exists because
 * the research (docs/research-edit-loop.md) or our own history says the naive
 * path fails there:
 *
 *   1. REWRITE - a raw "that pillow looks weird" fed straight to an image
 *      model performs a random edit. Claude turns the message (plus the shot's
 *      edit thread and the correction memory) into a precise instruction with
 *      an explicit keep-clause, an edit type, and three verification questions.
 *   2. ROUTE - removals go to regeneration-with-avoidance, never image-to-image
 *      ("remove the duplicate unit" once TRIPLED the product; SmartEraser
 *      documents the failure class). Everything else edits in place. A chain
 *      already 3 edits deep also regenerates, because identity drifts
 *      cumulatively (Google's own guidance: restart from references).
 *   3. VERIFY - the judge sees the ORIGINAL, the EDITED image and the
 *      instruction together and answers the generated questions: applied?
 *      unprompted changes? identity intact? A deterministic pixel-diff backs
 *      it (a "local" edit that repainted 80% of the image fails on
 *      arithmetic, whatever the judge thought). The standard fidelity grade
 *      runs too - an edit is not exempt from the QA bar.
 *   4. RETRY - one retry with the judge's feedback appended, then one
 *      regeneration fallback. Hard cap: three image-model calls per message
 *      (NFR-102), then the honest answer is "held", not a fourth attempt.
 */

export type EditPlan = {
  target: string;
  change: string;
  keep_clause: string;
  edit_type: "adjust" | "add" | "remove" | "restyle";
  expected_scope: "local" | "global";
  questions: string[];
  /** A durable preference worth remembering, or null for a one-off tweak. */
  durable_rule: string | null;
  rule_scope: "product" | "store";
};

export type EditVerdict = {
  applied: boolean;
  unprompted_changes: boolean;
  identity_intact: boolean;
  feedback: string;
  diff_note?: string;
};

export type ConversationalEditResult = {
  ok: boolean;
  jobId?: string;
  imageUrl?: string;
  version?: number;
  verdict?: EditVerdict;
  qaScore?: number;
  qaPass?: boolean | null;
  memory?: { action: string; rule?: string; reason?: string };
  attempts: number;
  path: "edit" | "regen" | "edit+retry" | "edit+regen-fallback" | "regen+retry";
  error?: string;
};

type ThreadTurn = { message: string; instruction: string };

const MAX_IMAGE_CALLS = 3;
const MAX_CHAIN_DEPTH = 3;

/** Marker stored in the job's `extra` so the thread is reconstructable. */
type EditExtra = { edit_thread: ThreadTurn & { verdict?: string } };

function parseExtra(extra: unknown): EditExtra["edit_thread"] | null {
  if (typeof extra !== "string" || !extra.trim()) return null;
  try {
    const j = JSON.parse(extra) as Partial<EditExtra>;
    return j.edit_thread ?? null;
  } catch {
    return null;
  }
}

/** Walk the parent chain: prior edit turns (newest first) and chain depth. */
async function loadThread(job: {
  id: string;
  parent_job_id: string | null;
  extra: unknown;
}): Promise<{ turns: ThreadTurn[]; depth: number }> {
  const turns: ThreadTurn[] = [];
  let depth = 0;
  let cur: { parent_job_id: string | null; extra: unknown } | null = job;
  for (let i = 0; i < 8 && cur; i++) {
    const t = parseExtra(cur.extra);
    if (t) {
      depth++;
      if (turns.length < 3) turns.push({ message: t.message, instruction: t.instruction });
    }
    if (!cur.parent_job_id) break;
    const res: { data: { parent_job_id: unknown; extra: unknown } | null } = await supabaseAdmin
      .from("hub_generation_jobs")
      .select("parent_job_id, extra")
      .eq("id", cur.parent_job_id)
      .maybeSingle();
    cur = res.data
      ? { parent_job_id: (res.data.parent_job_id as string | null) ?? null, extra: res.data.extra }
      : null;
  }
  return { turns, depth };
}

// ── stage 1: rewrite ────────────────────────────────────────────

const REWRITE_SYSTEM = `You turn a client's casual message about a product image into a PRECISE edit instruction for an image model.
The client is not technical. "that pillow looks weird" means something specific in context - work out what, from the message, the thread, and the product facts.
Return STRICT JSON:
{
 "target": "<the specific element to change>",
 "change": "<exactly what should be different, concrete and visual>",
 "keep_clause": "<what must NOT change, named specifically - the product's identity, its surface pattern, other elements>",
 "edit_type": "adjust" | "add" | "remove" | "restyle",
 "expected_scope": "local" | "global",
 "questions": ["<3 yes/no questions a judge can answer by comparing the BEFORE and AFTER images to confirm the edit was applied correctly>"],
 "durable_rule": "<IF the message expresses a lasting preference (colours, style, how the product must look), one short standing rule in imperative form; ELSE null>",
 "rule_scope": "product" | "store"
}
Rules:
- edit_type "remove" for anything deleting an element. "restyle" for whole-image looks. expected_scope "global" only for restyle/background-wide changes.
- questions must be answerable from pixels alone, each targeting a different aspect (the change itself, preservation, identity).
- durable_rule is null for one-off tweaks ("this one a bit brighter"). It is a rule only when the client states a preference that should hold from now on. rule_scope "store" only when it is clearly about the brand look, not this product.
- durable_rule must be a styling rule about the PRODUCT IMAGERY. Never include anything about a person, a name, or any personal detail.
- No em dashes anywhere. JSON only.`;

async function rewriteEditMessage(opts: {
  message: string;
  thread: ThreadTurn[];
  productTitle: string;
  shotLabel: string;
  memoryRules: string[];
}): Promise<EditPlan> {
  const plan = await claudeJson<EditPlan>({
    system: REWRITE_SYSTEM,
    prompt:
      `Product: ${opts.productTitle}\nShot: ${opts.shotLabel}\n` +
      (opts.memoryRules.length
        ? `Standing client rules (do not contradict): ${opts.memoryRules.join("; ")}\n`
        : "") +
      (opts.thread.length
        ? `Earlier turns on this shot (newest first):\n${opts.thread
            .map((t) => `- client: "${t.message}" -> did: ${t.instruction}`)
            .join("\n")}\n`
        : "") +
      `\nClient's message: "${opts.message}"\n\nReturn the JSON.`,
    maxTokens: 500,
    temperature: 0.2,
  });
  // Normalise + defend the shape.
  const types = ["adjust", "add", "remove", "restyle"] as const;
  plan.edit_type = types.includes(plan.edit_type) ? plan.edit_type : "adjust";
  plan.expected_scope = plan.expected_scope === "global" ? "global" : "local";
  if (/background|lighting|tone|colour|color|warm|cool|bright|dark|mood/i.test(`${plan.target} ${plan.change}`)) {
    // Background and tone edits legitimately touch most pixels; holding them
    // to a small-element footprint failed clean edits on arithmetic.
    plan.expected_scope = "global";
  }
  plan.rule_scope = plan.rule_scope === "store" ? "store" : "product";
  plan.questions = (plan.questions ?? []).slice(0, 3).map((q) => String(q));
  plan.durable_rule = plan.durable_rule ? brandPunctuation(String(plan.durable_rule)) : null;
  return plan;
}

function composeInstruction(plan: EditPlan): string {
  // Google's own inpainting phrasing: name the one change, then freeze the rest.
  return brandPunctuation(
    `Change only ${plan.target}: ${plan.change}. Keep everything else in the image exactly the same - ${plan.keep_clause}. ` +
      `Preserve the original style, lighting, composition, aspect ratio, and the product's exact identity, surface pattern and proportions.`,
  );
}

// ── stage 3: verify ─────────────────────────────────────────────

async function verifyEdit(opts: {
  original: { bytes: Uint8Array; mimeType: string };
  edited: { bytes: Uint8Array; mimeType: string };
  instruction: string;
  questions: string[];
}): Promise<EditVerdict | null> {
  try {
    const out = await geminiJsonVision<{
      applied?: boolean;
      unprompted_changes?: boolean;
      identity_intact?: boolean;
      feedback?: string;
    }>({
      prompt:
        `IMAGE 1 is the ORIGINAL. IMAGE 2 is after an edit was requested.\n` +
        `The requested edit: ${opts.instruction}\n` +
        (opts.questions.length
          ? `Check questions:\n${opts.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n`
          : "") +
        `Compare the two images carefully. Return STRICT JSON only:\n` +
        `{"applied": <true if the requested change is clearly present in IMAGE 2>, ` +
        `"unprompted_changes": <true if anything ELSE changed that the request did not ask for - different product parts, moved elements, altered pattern, colour shifts outside the target>, ` +
        `"identity_intact": <true if the product is still exactly the same product - shape, proportions, surface pattern, markings>, ` +
        `"feedback": "<one short sentence: what is missing or wrong, or 'edit is correct'>"}`,
      images: [
        { bytes: opts.original.bytes, mimeType: opts.original.mimeType },
        { bytes: opts.edited.bytes, mimeType: opts.edited.mimeType },
      ],
    });
    return {
      applied: out.applied === true,
      unprompted_changes: out.unprompted_changes === true,
      identity_intact: out.identity_intact !== false,
      feedback: String(out.feedback ?? "").slice(0, 300),
    };
  } catch {
    return null; // verification unavailable -> held, never passed (NFR-103)
  }
}

// ── the loop ────────────────────────────────────────────────────

export async function conversationalEdit(opts: {
  storeId: string;
  jobId: string;
  message: string;
}): Promise<ConversationalEditResult> {
  const { data: parent } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select(
      "id, product_id, module, colour_variant, engine, scene_block_id, character_block_id, template_block_id, script, extra, aspect_ratio, prompt, version, parent_job_id, image_url",
    )
    .eq("id", opts.jobId)
    .eq("store_id", opts.storeId)
    .maybeSingle();
  if (!parent?.image_url) {
    return { ok: false, attempts: 0, path: "edit", error: "Image not found for this job" };
  }

  const { data: product } = await supabaseAdmin
    .from("products")
    .select("id, title, sku, category, attributes")
    .eq("id", parent.product_id)
    .maybeSingle();
  if (!product) return { ok: false, attempts: 0, path: "edit", error: "Product not found" };

  const shot = getShot(parent.module as string);
  const { turns, depth } = await loadThread(parent as never);

  // Memory context so an edit never quietly contradicts a standing rule.
  const [pm, sm] = await Promise.all([
    readProductMemory(product.id as string),
    readStoreMemory(opts.storeId),
  ]);
  const memoryRules = [...sm, ...pm]
    .filter((e) => !e.shot_id || e.shot_id === parent.module)
    .map((e) => e.rule);

  // 1. REWRITE
  const plan = await rewriteEditMessage({
    message: opts.message,
    thread: turns,
    productTitle: (product.title as string) ?? "the product",
    shotLabel: shot?.label ?? (parent.module as string),
    memoryRules,
  });
  const instruction = composeInstruction(plan);

  // DOM-101: a rewritten instruction is about to steer pixels; screen it.
  const violations = screenText(instruction, "edit_instruction");
  if (violations.some((v) => v.severity === "block")) {
    return {
      ok: false,
      attempts: 0,
      path: "edit",
      error: `That request cannot be applied as written. ${violations[0].fix}`,
    };
  }

  // Source material.
  const original = await fetchReferenceImage(parent.image_url as string);
  const supplier = getSupplierData(product as never);
  const supplierAnchor =
    (await pickCleanReference(
      (product.sku as string | null) ?? (product.id as string),
      supplier?.images ?? [],
    )) ?? primarySupplierReference(product as never);
  const references: Array<{ bytes: Uint8Array; mimeType: string; role?: string }> = [];
  // Person shots: the founder's face must ride along with every edit. Without her
  // photo the model invents a stranger (the client's "it's generating other
  // people when it should be me"), and nothing downstream could tell.
  if (shot?.needsCharacter) {
    const founderUrl = await getFounderReferenceUrl();
    if (founderUrl) {
      try {
        references.push({
          ...(await fetchReferenceImage(founderUrl)),
          role: "THE FOUNDER. This person's exact face, hair and build. The person in the image must be her.",
        });
      } catch {
        /* graded for identity afterwards; a missing photo must not block the edit */
      }
    }
  }
  if (supplierAnchor) {
    try {
      references.push({
        ...(await fetchReferenceImage(supplierAnchor)),
        role: "THE REAL PRODUCT. This defines its shape, proportions, colour, materials and surface pattern exactly.",
      });
    } catch {
      /* fidelity anchor is an improvement, not a dependency */
    }
  }

  // 2. ROUTE
  const forceRegen = plan.edit_type === "remove" || depth >= MAX_CHAIN_DEPTH;
  // The shot's CURRENT ratio wins over the ratio stored on the old job: UGC photos used to be
  // 9:16 ("story size") and old rows still say so, which kept re-edited UGC images tall.
  const aspectRatio = shot?.aspectRatio ?? (parent.aspect_ratio as string | null) ?? undefined;
  const regenPrompt = () =>
    `${(parent.prompt as string) ?? ""}\n\n[CLIENT EDIT REQUEST - the previous render was rejected. ` +
    `Apply exactly this change and nothing else: ${instruction}]`;

  let imageCalls = 0;
  let path: ConversationalEditResult["path"] = forceRegen ? "regen" : "edit";
  let candidate: { bytes: Uint8Array; mimeType: string } | null = null;
  let verdict: EditVerdict | null = null;

  const trace: Array<{ mode: string; verdict: EditVerdict | null }> = [];

  const generateCandidate = async (
    mode: "edit" | "regen",
    extraFeedback?: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string }> => {
    imageCalls++;
    const withFeedback = extraFeedback
      ? `${instruction} PREVIOUS ATTEMPT FAILED VERIFICATION: ${extraFeedback}. Fix that specifically.`
      : instruction;
    const img =
      mode === "regen"
        ? await generateBestOfN({
            prompt: extraFeedback ? `${regenPrompt()}\n[Also: ${extraFeedback}]` : regenPrompt(),
            referenceImages: references,
            n: 1,
            aspectRatio,
          })
        : await editImage({
            current: original,
            references,
            instruction: withFeedback,
            aspectRatio,
          });
    return { bytes: img.bytes, mimeType: img.mimeType };
  };

  // Verification costs a vision call, not an image generation - assessing an
  // ALREADY-GENERATED candidate is nearly free next to producing one.
  const assess = async (
    cand: { bytes: Uint8Array; mimeType: string },
    mode: "edit" | "regen",
  ): Promise<EditVerdict | null> => {
    const verd = await verifyEdit({
      original,
      edited: cand,
      instruction,
      questions: plan.questions,
    });
    // Deterministic backstop (REQ-105): arithmetic outranks opinion in both
    // directions, exactly like the texture check.
    const diff = await measureEditDiff(original.bytes, cand.bytes);
    if (diff && verd) {
      verd.diff_note = describeEditDiff(diff, plan.expected_scope);
      if (diff.noop && mode === "edit") verd.applied = false;
      if (plan.expected_scope === "local" && diff.exceedsLocal && mode === "edit") {
        verd.unprompted_changes = true;
      }
      if (diff.exceedsGlobal && mode === "edit") verd.unprompted_changes = true;
    }
    trace.push({ mode, verdict: verd });
    return verd;
  };

  const attemptOnce = async (
    mode: "edit" | "regen",
    extraFeedback?: string,
  ): Promise<{ cand: { bytes: Uint8Array; mimeType: string }; verd: EditVerdict | null }> => {
    const cand = await generateCandidate(mode, extraFeedback);
    const verd = await assess(cand, mode);
    return { cand, verd };
  };

  // 3+4. EXECUTE with the retry ladder. Cap is image CALLS, not loop turns.
  try {
    const failed = (v: EditVerdict | null) =>
      !v || !v.applied || v.unprompted_changes || !v.identity_intact;

    if (forceRegen) {
      ({ cand: candidate, verd: verdict } = await attemptOnce("regen"));
      if (failed(verdict) && imageCalls < MAX_IMAGE_CALLS && verdict) {
        path = "regen+retry";
        ({ cand: candidate, verd: verdict } = await attemptOnce("regen", verdict.feedback));
      }
    } else {
      // CR-001: RACE, don't ladder. Both candidates generate concurrently (2
      // calls); i2i is assessed first because it preserves composition, and
      // the regen candidate is a verify away - not an image call away - if
      // i2i fails. The old sequential ladder spent all 3 calls and ~2 minutes
      // on every live turn before landing exactly here.
      const [editCand, regenCand] = await Promise.all([
        generateCandidate("edit"),
        generateCandidate("regen"),
      ]);
      candidate = editCand;
      verdict = await assess(editCand, "edit");

      if (failed(verdict)) {
        path = "edit+regen-fallback";
        const regenVerdict = await assess(regenCand, "regen");
        if (!failed(regenVerdict)) {
          candidate = regenCand;
          verdict = regenVerdict;
        } else if (imageCalls < MAX_IMAGE_CALLS) {
          // Third and final call: retry the path whose verdict looked closer,
          // with both judges' feedback folded in.
          path = "edit+retry";
          const feedback = [verdict?.feedback, regenVerdict?.feedback]
            .filter(Boolean)
            .join(" Also: ");
          const retryMode = regenVerdict?.applied ? "regen" : "edit";
          ({ cand: candidate, verd: verdict } = await attemptOnce(retryMode, feedback));
        } else {
          // Cap reached: keep whichever candidate the judges disliked least.
          if (regenVerdict?.applied && !verdict?.applied) {
            candidate = regenCand;
            verdict = regenVerdict;
          }
        }
      }
    }
  } catch (e) {
    return { ok: false, attempts: imageCalls, path, error: (e as Error).message.slice(0, 300) };
  }
  if (!candidate) {
    return { ok: false, attempts: imageCalls, path, error: "no image produced" };
  }

  // Standard fidelity grade - an edit is not exempt from the QA bar (REQ-112).
  const chosen: { bytes: Uint8Array; mimeType: string } = candidate;
  const isTemplate = TEXT_COMPOSITED_SHOTS.has(parent.module as string);
  let grade: Awaited<ReturnType<typeof gradeHubImage>>;
  try {
    grade = await gradeHubImage({
      bytes: chosen.bytes,
      mimeType: chosen.mimeType,
      referenceImageUrls: supplierAnchor ? [supplierAnchor] : undefined,
      judgeHint: shot?.label,
      graphicTemplate: isTemplate,
      founderReferenceUrl: shot?.needsCharacter ? await getFounderReferenceUrl() : null,
    });
  } catch {
    grade = undefined;
  }

  const verified =
    !!verdict &&
    verdict.applied &&
    !verdict.unprompted_changes &&
    verdict.identity_intact;
  // Held unless BOTH the edit verification and the fidelity grade agree.
  // Unknown (either judge unavailable) is held, not passed (NFR-103).
  const qaPass: boolean | null =
    verified && grade ? grade.pass : verified && !grade ? null : false;

  // Persist as v+1 down the existing machinery (REQ-112).
  const encoded = await toJpeg(chosen.bytes, chosen.mimeType);
  const storage = await getHubStorage(opts.storeId);
  const version = ((parent.version as number) ?? 1) + 1;
  const filename = `${parent.module}-edit-v${version}-${opts.jobId.slice(0, 8)}.jpg`;
  const saved = await storage.save({
    sku: (product.sku as string | null) ?? (product.id as string),
    folder: "Generated",
    filename,
    bytes: encoded.bytes,
    mimeType: encoded.mimeType,
  });

  const now = new Date().toISOString();
  const qaBlob = grade
    ? { ...grade, edit_verdict: verdict, edit_instruction: instruction, edit_trace: trace }
    : { edit_verdict: verdict, edit_instruction: instruction, edit_trace: trace };
  const { data: inserted, error: insertError } = await supabaseAdmin
    .from("hub_generation_jobs")
    .insert({
      store_id: opts.storeId,
      product_id: parent.product_id,
      module: parent.module,
      colour_variant: parent.colour_variant,
      engine: parent.engine,
      scene_block_id: parent.scene_block_id,
      character_block_id: parent.character_block_id,
      template_block_id: parent.template_block_id,
      script: parent.script,
      aspect_ratio: parent.aspect_ratio,
      prompt: parent.prompt,
      version,
      parent_job_id: parent.parent_job_id || parent.id,
      status: "done",
      image_url: saved.url,
      image_path: saved.path,
      extra: JSON.stringify({
        edit_thread: {
          message: opts.message.slice(0, 500),
          instruction,
          verdict: verified ? "applied" : "held",
        },
      } satisfies EditExtra),
      qa: qaBlob,
      qa_pass: qaPass,
      qa_score: grade?.score ?? null,
      updated_at: now,
    })
    .select("id")
    .single();
  if (insertError) {
    return { ok: false, attempts: imageCalls, path, error: insertError.message };
  }

  // Memory distillation - only from a VERIFIED edit (REQ-109). A held edit
  // teaches nothing except that something went wrong.
  let memory: ConversationalEditResult["memory"];
  if (verified && plan.durable_rule) {
    const res = await rememberCorrection({
      storeId: opts.storeId,
      productId: product.id as string,
      rule: plan.durable_rule,
      scope: plan.rule_scope,
      shotId: plan.rule_scope === "product" ? (parent.module as string) : null,
      source: "edit",
    });
    memory = { action: res.action, rule: res.entry?.rule ?? plan.durable_rule, reason: res.reason };
  }

  return {
    ok: true,
    jobId: inserted.id as string,
    imageUrl: saved.url,
    version,
    verdict: verdict ?? undefined,
    qaScore: grade?.score,
    qaPass,
    memory,
    attempts: imageCalls,
    path,
  };
}
