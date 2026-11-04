# SRS: conversational edit loop + correction memory
alivio-hub. Rigour 3. 2026-08-29. Evidence: docs/research-edit-loop.md.

## Scope
The client messages any generated shot in plain language; the system performs the edit
well, proves it did, and remembers durable preferences so the mistake is not repeated on
future generations or products. Out of scope: video shots, editing supplier photographs,
multi-image edits in one message.

## Functional requirements
REQ-101  The client can send a free-text message on any done image and receive a new,
         edited version of that shot (as version+1, original untouched).
REQ-102  Before editing, the message is rewritten into a precise instruction: target
         element, the change, an explicit keep-clause, and an edit type
         (adjust|add|remove|restyle). Ambiguous references resolve against the image.
REQ-103  A remove-type instruction is executed by regeneration-with-avoidance, never by
         image-to-image editing.
REQ-104  Every edit is verified against the ORIGINAL image + the instruction by a vision
         judge answering generated check questions: (a) was the change applied,
         (b) did anything change that was not asked for, (c) is the product's identity
         intact. The verdict is stored on the job.
REQ-105  A deterministic pixel-difference check between original and edited image backs
         the judge: an edit whose changed-pixel fraction wildly exceeds its expected
         footprint fails as unprompted change, whatever the judge says.
REQ-106  A failed verification retries ONCE with the judge's feedback appended; a second
         failure falls back to full regeneration from supplier references with the
         instruction folded into the prompt. Hard cap: 3 image-model calls per message.
REQ-107  Edits are threaded per shot: a follow-up message resolves against the last 3
         turns of that shot's thread ("a bit warmer" means warmer than the last result).
REQ-108  After an edit chain reaches 3 image-to-image generations deep, the next edit
         regenerates fresh from supplier references with the thread's accumulated
         instructions, to stop cumulative identity drift.
REQ-109  A verified-passed edit's durable preference is distilled into correction
         memory, scoped product or store, arbitrated against existing entries
         (add/update/noop - never silent delete), capped at 12 entries per scope.
REQ-110  Correction memory is injected into every future prompt assembly for its scope
         as a [CLIENT CORRECTIONS] block, including regenerations and new products
         (store scope).
REQ-111  The client can view and delete correction-memory entries in the UI, and sees
         each edit's verification status (applied / held and why) on the shot.
REQ-112  Edited versions flow through the existing QA gate, approval and push machinery
         unchanged (supersede, reorder, re-pin, alt text).

## Non-functional requirements
NFR-101  One edit message completes inside the 300 s function wall; typical <= 90 s.
NFR-102  Model spend per message is bounded by REQ-106's cap of 3 image calls plus at
         most 3 text/vision calls (rewrite, verify, verify-retry).
NFR-103  Fail closed: an edit whose verification cannot run is held (qa_pass NULL),
         never auto-approved, never pushed.
NFR-104  All client-visible text and all stored memory text carries no em or en dashes.

## Domain requirements
DOM-101  Rewritten instructions and correction-memory text pass the claims screen before
         use or storage; a blocked phrase is rejected with the screen's explanation.
DOM-102  Correction memory never stores personal data; entries are product-styling rules
         only, and the extraction prompt forbids anything about a person.

## Priorities (MoSCoW)
Must: REQ-101..106, 112, NFR-101..103, DOM-101.  Should: REQ-107, 109, 110, 111, NFR-104,
DOM-102.  Could: REQ-108.  Won't (this cycle): multi-image edits, video edits.

## Acceptance
The client, during the 5-product run, edits shots by message alone with no developer
intervention; edits verify as applied on the first or second try; a preference stated
once is visibly honoured on the next generation.
