# Research: conversational edit loop + correction memory
Phase 01/02 evidence. 2026-08-29. Sources searched: 10 query clusters, 12 primary sources read.

## Finding 1 - vague messages must be rewritten before editing
DocEdit-v2, Pix2Pix-OnTheFly and RefineEdit-Agent all interpose an LLM between the user's
message and the edit model: translate intent into a precise instruction, generate
before/after captions, ground ambiguous references. A raw "that pillow looks weird" fed
straight to an image model performs a random edit.
-> DESIGN: a Claude rewrite step produces {target, change, keep-clause, edit_type,
   verification questions} before any pixels move.

## Finding 2 - verification must see the ORIGINAL, the INSTRUCTION, and the RESULT
GIE-Bench scores edits on (a) functional correctness via auto-generated VQA-style
questions and (b) content preservation outside the target region. EditReward's human
annotators score exactly two dimensions: instruction following (semantic accuracy,
completeness, NO UNPROMPTED CHANGES) and visual quality. MLLM-judge pipelines show the
judge the source image + instruction + edited image together.
Our current editImage grades the edited image against supplier references only - it never
sees the pre-edit original or the instruction, so it cannot answer "did the edit happen"
or "did anything change that should not have".
-> DESIGN: verifyEdit(original, edited, instruction, questions) with three verdicts:
   applied / unprompted_changes / identity_intact.

## Finding 3 - a deterministic preservation check backs the judge
Post-hoc editing evaluation uses SSIM/PSNR/pixel-diff computed on the COMPLEMENT of the
edit region (grayscale, Gaussian blur first to kill JPEG noise, binarize, exclude the
edit box). Cheap, unarguable, and catches exactly what VLMs miss - global drift.
Mirrors our texture.ts pattern: signal processing convicts, model judges shape.
-> DESIGN: editDiff() in sharp; a "background only" edit that changed 80% of pixels
   fails before any model opines.

## Finding 4 - removal is the weak direction; route removals to regeneration
SmartEraser: mask-and-inpaint approaches "generate unintended objects within the masked
region... adding a new car rather than removing the original". DLEBench documents
replacement-instead-of-addition and wrong-action failures. Our own history: a "remove
the duplicate unit" edit TRIPLED the product (screen.ts comment).
-> DESIGN: edit_type=remove routes to regenerate-with-avoidance (our reliable path),
   not image-to-image editing.

## Finding 5 - Google's own edit phrasing pattern
The 2.5 Flash Image prompting guide's inpainting template: "change only the [element] to
[new]. Keep everything else in the image exactly the same, preserving the original style,
lighting, and composition." Multi-turn: small conversational deltas, one change at a
time; be explicit about aspect ratio or it drifts; after many iterative edits identity
drifts - restart from references with a full description.
-> DESIGN: instruction template uses the change-only phrasing; edit chains cap at 3
   generations deep, then regenerate fresh from supplier references with accumulated
   instructions folded in.

## Finding 6 - multi-turn needs the thread
Gemini's conversational editing works because prior turns stay in context. "A bit
warmer" is meaningless without the previous instruction.
-> DESIGN: per-shot edit thread stored on the job lineage; the rewrite step receives the
   last 3 turns.

## Finding 7 - memory is a two-phase pipeline (mem0 pattern)
Extract candidate facts from the exchange, then ADD/UPDATE/DELETE/NOOP against existing
memory via similarity + LLM arbitration; cap size; never silently delete. Multi-session
studies show remembered preferences cut correction turns roughly in half by session 3.
-> DESIGN: after a VERIFIED edit, distill a durable rule ("backgrounds warmer cream, not
   pink"), scoped product|store, arbitrated against existing rules, capped at 12/scope,
   claims-screened before storage, injected into all future prompt assembly as a
   [CLIENT CORRECTIONS] block, and user-visible/deletable.

## Sources
- Google: How to prompt Gemini 2.5 Flash Image (developers.googleblog.com)
- ai.google.dev/gemini-api/docs/image-generation (multi-turn editing, reference limits)
- GIE-Bench (arxiv 2505.11493, Apple) - VQA correctness + masked preservation
- EditReward (arxiv 2509.26346) - instruction following = accuracy + completeness + no
  unprompted changes
- Human-Aligned MLLM Judges for Image Editing (arxiv 2602.13028)
- SmartEraser (arxiv 2501.08279) - removal failure modes
- DLEBench (arxiv 2602.23622) - wrong-action / replacement failures
- DocEdit-v2 (arxiv 2410.16472), Pix2Pix-OnTheFly (arxiv 2403.08004),
  RefineEdit-Agent (arxiv 2508.17435) - LLM instruction reformulation
- CoCoEdit / ReVision (arxiv 2602.14068, 2602.19149) - out-of-region SSIM/pixel metrics
- Mem0 (arxiv 2504.19413) - two-phase extract/update memory with conflict arbitration
