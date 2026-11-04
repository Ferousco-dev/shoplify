# Design: conversational edit loop + correction memory
Owner: architect. 2026-08-29. Satisfies docs/srs-edit-loop.md. Research: docs/research-edit-loop.md.

## Placement
Two new modules beside the existing generation stack; one rewired route; no schema
migration (thread rides on job lineage + `extra`; memory rides on attributes/config JSONB).

```
edit message -> [DES-102 rewrite (Claude)] -> claims screen
    -> route: remove? --------------------------- [DES-103a regen-with-avoidance]
              else --------------------------------[DES-103b editImage i2i]
    -> [DES-104 verifyEdit: judge sees ORIGINAL + EDITED + instruction + questions]
    -> [DES-105 editDiff: deterministic %-changed-pixels vs expected footprint]
    -> fail: retry once with judge feedback -> fail again: regen fallback (cap 3 calls)
    -> pass: v+1 job (existing QA/approve/push machinery) [REQ-112]
    -> [DES-107 distill durable rule -> correction memory (mem0 add/update/noop)]
```

## Elements
DES-101  src/lib/hub/edit-loop.ts - conversationalEdit() orchestrator; owns the retry
         ladder and the spend cap.                              [REQ-101,103,106; NFR-101..103]
DES-102  rewriteEditMessage() in edit-loop.ts - claudeJson turning {message, thread,
         product facts, memory} into {target, change, keep_clause, edit_type,
         expected_scope local|global, questions[3], durable_rule|null}. Rewritten
         instruction passes screenText before use.              [REQ-102,107; DOM-101]
DES-103  execution paths: (a) remove-type -> generateBestOfN with avoidance feedback
         (the reliable direction per SmartEraser + our own tripled-product history);
         (b) other types -> best-of.editImage with Google's change-only phrasing and
         explicit keep-clause + aspect ratio.                   [REQ-103]
DES-104  verifyEdit() in edit-loop.ts - geminiJsonVision(ORIGINAL, EDITED, instruction,
         questions) -> {applied, unprompted_changes, identity_intact, feedback}. Combined
         with the standard gradeHubImage fidelity verdict: pass = grade.pass AND applied
         AND NOT unprompted AND identity.                       [REQ-104; NFR-103]
DES-105  src/lib/hub/edit-diff.ts - sharp pipeline (gray, blur, absdiff, threshold,
         changed-fraction). local edit > EDIT_DIFF_LOCAL_MAX (default 0.45) or global >
         0.90 -> unprompted-change fail regardless of the judge. Env-tunable.
                                                               [REQ-105]
DES-106  thread = job lineage. Each edit job stores {message, instruction} JSON in its
         `extra`; rewrite walks parent_job_id up to 3 ancestors. Chain depth >= 3
         i2i edits -> force regen path (drift cap).             [REQ-107,108]
DES-107  src/lib/hub/correction-memory.ts - entries {id, rule, scope product|store,
         shot_id?, created_at, source}. Product scope in products.attributes
         .correction_memory; store scope in hub_settings.config.correction_memory.
         distillCorrection(): claudeJson arbitration add|update|noop vs existing (never
         silent delete), cap 12/scope, screenText + no-personal-data guard before write.
         correctionContext(): "[CLIENT CORRECTIONS - ...]" block.
                                                               [REQ-109; DOM-101,102]
DES-108  injection: buildJobPrompt prepends correctionContext(product, shotId) with the
         other locks (post-assembly, paraphrase-proof - the lesson the surface lock
         taught); the rewrite step also receives memory so edits do not contradict it.
                                                               [REQ-110]
DES-109  route /api/hub/jobs/[id]/edit rewired to conversationalEdit; response carries
         {verdict, memoryAction}. New /api/hub/memory GET/DELETE (store-auth).
                                                               [REQ-101,111]
DES-110  UI: shot card shows verdict chip (Applied / Held: reason); product page gains a
         "What I've learned" panel listing memory entries with delete. No em dashes.
                                                               [REQ-111; NFR-104]

## Risks
RSK-101  Judge false-negatives hold good edits -> mitigation: retry with feedback, and
         the human per-image approve override (existing) remains the escape hatch.
RSK-102  Memory poisoning with a claims phrase -> screenText gate + user-visible delete.
RSK-103  Spend runaway -> hard cap 3 image calls per message (DES-101), logged.

## Explicitly not building
Masks/regions UI, multi-image edits, video edits, store-wide memory auto-promotion
(product rules promote to store scope only when the client repeats them - future CR).
