# LAUNCH sheet plan: what we do once the new sheet arrives

Status: waiting on the client's current LAUNCH tab (CSV export).
Written 5 Oct 2026, after Michelle's 4 Oct image-generation complaints.

## 0. Standing approval

The owner has given 100% approval for **testing and calls to any server they supply**
(Supabase, Gemini, Claude vision, Shopify test store, Vercel logs, etc). Do not stop to
ask before running live tests or read/diagnostic server calls. Still ask before anything
destructive or outward-facing (deleting data, pushing to the live store, messaging the
client) and never enter credentials into pages.

## 1. What we already know (baseline from `docs/higgsfield-launch-prompts.csv`, 11 Jul export)

The CSV is an older export of the same LAUNCH tab. It is the baseline to diff against.

| CSV row | Template | Ratio | Our shot id | Finding |
|---|---|---|---|---|
| 2-5 | ecommerce turntable (front/left/right/back) | square | `angle_*` | in `buyer-prompts.json` |
| 6-8 | macro detail | square | `detail_1..3` | in `buyer-prompts.json` |
| 9-11 | hands close-up purple / blue / pink | 1:1 | `human_hands` x3 | one template, accent filled per job |
| 12 | kit flat-lay purple | 1:1 | `human_flatlay` | **no locked prompt in `buyer-prompts.json`** |
| 13 | founder portrait **blue** (#CBE4E8) | 1:1 | `human_founder_blue` | **bundled `human_founder` holds THIS blue prompt; `human_founder_blue` has none** |
| 14 | founder portrait **pink** (#FFC1D6) | 1:1 | `human_founder` | **pink prompt missing from the bundle** |
| 15 | hero floating gradient | 1:1 | `hero_float` | **no locked prompt in bundle** |
| 16-18 | survey stacked / benefit map pink / blue | 1:1 | `feat_stats`, `feat_benefits` | in bundle |
| 19-21 | grid lifestyle, feature trio | 1:1 | `life_4block`, `life_3block` | in bundle |
| 22-23 | UCG in-use lifestyle | **"Square 2000x2000"** | `life_ugc1/2` | **code sets 9:16, sheet says square** |

Open items this explains:
- Founder blue generating strangers: no locked prompt, plus (fixed 5 Oct) the grader never
  checked identity and the edit loop never sent her photo.
- Founder prompts mis-keyed: pink and blue are swapped/missing in `buyer-prompts.json`.
- UGC "not at the right ratio": probable cause is 9:16 in `shots.ts` vs square in the sheet.
- `hero_float`, `human_flatlay`, `human_reviews`, `life_ugc3`, `life_ugc_title` have no locked
  prompt and fall back to the recipe path.

## 1b. Confirmed by comparing the July CSV with `buyer-prompts.json` (5 Oct)

The bundled JSON is a derived copy ("the brand accent" generalised in), and **several keys
hold the wrong template**. Each row below was matched by text similarity and by the CSV's
own template name/usage field.

| Shot / slot | Bundle currently holds | It should hold | Effect on the client |
|---|---|---|---|
| `feat_benefits` (slot 2) | row 17, pink, usage "What's In The Box, Inclusions Callout" | **row 18**, blue, `feature_showcase_hand_held_v1` (headline + icon bullets) | Michelle: "Benefit one is generating to the style of what's in the box. It should look like the blue one." **This is bug 9.** |
| `detail_inclusions` (slot 3) | row 12, the kit **flat-lay** | **row 17** (inclusions callout), or row 21 (purple kit variant) | "What's included" shows a flat-lay, not the callout template |
| `feat_features` | row 18 (the correct benefits template) | n/a | Unused by any of the 25 slots, so the right template is never rendered |
| `feat_statement` (slot 19) | row 15, the **hero floating gradient** | its own headline template | Headline slot renders a hero image |
| `human_founder` (slot 20, pink) | text derived from row 13 (**blue**, #CBE4E8) | **row 14** (pink, #FFC1D6) | Pink founder slot gets the blue prompt |
| `human_founder_blue` (slot 21) | nothing | **row 13** | No locked prompt, so strangers (with the grader fixes already made) |
| `hero_float` (slot 16) | nothing (row 15 sits under `feat_statement`) | **row 15** | No locked prompt |
| `human_flatlay` (slot 14) | nothing (row 12 sits under `detail_inclusions`) | **row 12** | No locked prompt |
| `life_ugc1/2` | rows 22/23, 73% text-similar | rows 22/23, verbatim | Ratio: both rows say **"Square 2000x2000"**; `shots.ts` sets **9:16**. **This is bug 4.** |

Rows 5, 10, 11, 13 and 21 are not matched by any bundled key (rows 10/11 are the blue/pink
hands variants of the one hands template, so only 5, 13 and 21 are real gaps; row 5 is the
fourth turntable angle).

Still unmatched in the bundle: `human_reviews`, `life_ugc3`, `life_ugc_title` have no CSV row at all.
Ask Michelle (or check the new sheet) whether they have prompts.

## 1c. Done on 5 Oct from the July CSV (not committed)

- `buyer-prompts.json` re-keyed: `feat_benefits` = row 18 (blue), `detail_inclusions` = row 17
  (inclusions callout), `hero_float` = row 15, `human_founder` = row 14 (pink),
  `human_founder_blue` = row 13. Both founder prompts rebuilt cleanly (the old blue one had
  garbled search-and-replace text). Orphan `feat_statement` and `feat_features` keys removed
  (`feat_statement` now uses its recipe plus code-drawn headline).
- NOT re-keyed: `human_flatlay` (row 12 is purple; current design is mint and product-agnostic,
  wait for the new sheet). `human_reviews`, `life_ugc3`, `life_ugc_title` have no CSV row.
- UGC photos `life_ugc1..3` set to 1:1. `life_ugc_title` left at 9:16 pending the sheet.
- `detail_inclusions` is now a text/callout shot (`needsText`, in `TEXT_COMPOSITED_SHOTS`), gets
  the real kit list, and is told to draw exactly those items. The "no arrows/icons" text rule now
  allows the arrows and icons a template itself specifies; the grader exempts them too.
- Live check (`scripts/live-shot-check.ts`, product: Tengyue lumbar pillow): benefits, inclusions,
  founder pink, founder blue (Michelle's face), hero float, UGC 1 all pass; hero float needs the
  production 2 correction rounds (failed `texture_absent` at 1 round). Inclusions initially
  invented a loose foam core and rolled strip; fixed by passing the kit list.
- Known remaining: product silhouette still varies between shots (inclusions shows a half-moon
  bolster, others the bone shape); `whats_included` copy is shorter than its 300-char minimum.

## 1d. Bug 6 (sizing) and bug 8 (regenerate does nothing), 5 Oct

**Bug 8 root cause (measured, not guessed).** Michelle's `angle_back v6` and `human_hands v2`
regenerates (created 09:41 UTC, about 11:41 her time) sat at `attempt 0`, never claimed, for 51 and 64
minutes. The runner kick that should start them is fired from `after()` and waits for the whole
multi-minute run, on routes (regenerate, retry, generate) with NO `maxDuration`, so the kick was cut
off; the only backstop is a once-a-day cron (3 AM). `enqueueStandardSet` (Generate all) also awaited
the whole run inline. Fixes: one `scheduleHubRunnerKick()` helper (after(), with fallback) used by all
kickers, `maxDuration = 300` on those routes, new `POST /api/hub/jobs/kick`, and a product-page
watchdog (queued > 60 s and nothing generating => re-kick, at most every 90 s).
Verified locally: a job queued for 3 min with no kick was picked up by the runner within seconds of
opening the page (`POST /api/hub/jobs/kick 200`, job left `queued`). Not yet exercised on Vercel.
Also noted: `/api/hub/jobs` returns every version incl. the 10 KB prompt (84% of the payload); fine at
75 rows (0.94 MB) but would hit Vercel's 4.5 MB response cap near 350 rows.

**Bug 6 (sizing).** The size data reaches the model correctly (46x23x11 cm, plus "about a laptop, as wide
as your shoulders"). An audit of every generated person/hands shot found all in range (0.78-0.98 of true
size), but only ONE product exists in the database, so Michelle's case (probably a small device or a
kit whose scraped dimensions are the packed box) could not be reproduced. The real gap: the grader
could not judge size (given a true, a false 15 cm and a false 120 cm size it scored 10/10 for all
three). New `src/lib/hub/scale-check.ts`: a dedicated vision call measures the product against the
person (hand 18 cm, head 23 cm, shoulders 40 cm), median of 3 readings, and CODE compares it with the real
size; outside 0.6-1.6x => `scale_wrong`, fail, and the correction round gets a "render at true size"
instruction. Verification: true size passes, 15 cm and 120 cm claims fail, across founder, UGC and hands
shots. `scripts/scale-audit.ts` re-runs the audit.

## 1e. Bug 5 (floating elements) and the "different product" shots, 5-7 Oct

**Bug 5.** Michelle's 11:32 screenshot shows a faint pale-blue smear (a ghost of a label) floating in the
empty cream background of an angle shot. It is far below the framing step's product threshold (60) and
easy for the grader to miss. New `src/lib/hub/stray.ts` (angle shots only, runs before framing): local
background model, chroma cue (blue minus red; background noise <= 7, the smear reads 9-19), blobs that
are small (<= 12% of the product), faint (almost no high-contrast pixels, so real product parts are never
touched) and not touching the product's contact-shadow band are painted out with the surrounding
background. Verified on her screenshot (smear gone, product untouched) and run over all 15 angle images in
the database: nothing removed from the 14 generated ones. First version corrupted the lower half of the
image (mask channel stride bug); caught by looking at the output, fixed. Dark/high-contrast stray marks
are deliberately left to the grader.

**"The other two look like different products" (Michelle, 5-6 Oct).** Every supplier photo (Amazon A0, A5,
A7, 1688 C0) shows ONE product: a bean-shaped ("ingot waist") pillow with LARGE visible perforations.
Person shots rendered it correctly; benefits, hero float and inclusions rendered a fine-mesh half-moon.
References were correct for all of them. Cause: the `[PRODUCT APPEARANCE: ...]` line, written by a
text model from the listing copy (never the photos): "a rectangular lumbar pillow ... gray textured 4D
mesh". The model obeyed it over the photos. A/B on hero_float: with the line = wrong product, without =
the bean-shaped big-hole pillow. Now OFF by default (`HUB_APPEARANCE_TEXT=1` re-enables). Note the
grader did not catch the wrong product (it scored the fine-mesh hero 10/10 on the second run), so hole
size/shape drift is still a grader blind spot.

**Dependencies.** Groq and Mistral were never npm packages; they were a Claude -> Mistral -> Groq ->
Gemini text fallback in `src/lib/claude.ts`. Removed; the chain is Claude -> Gemini. `GROQ_*` and
`MISTRAL_*` lines remain in the (untouched) local `.env` / `.env.local`.

## 1f. Wrong-product shots: what is and is not fixed (7 Oct)

Fixed and seen in real generations: hero_float (bean-shaped, large holes; fixed by turning the text
`[PRODUCT APPEARANCE]` line off), founder shots (correct). Benefits improved: large holes now
render, outline still unclear (product cropped). NOT fixed: detail_inclusions (fine mesh again, and it
invents a black strap and a separate cover although the kit is pillow + pre-fitted cover).
Also changed: text shots now get the surface-and-silhouette lock and the macro reference (they had
neither), and the lock's silhouette wording is neutral (it used to forbid "bone or peanut" shapes,
written for an older product). Dead ends, so nobody retries them: an all-in-one grader item and a
dedicated "same product?" vision call both say "same product" for the wrong pillow (2 of 4 correct),
and a generic kit instruction did not stop the invented strap. The grader scored every wrong image 10/10.
Open question for the client: for a ONE-PIECE product, should "What's included" be a callout
graphic at all? The template has four callout slots and the model fills spare ones with invented items.

## 1g. Bug 7, "no button to download all source images" (7 Oct)

The source-photo section had thumbnails (first 16 only) and no download. Supplier hosts send no CORS
headers, so the browser cannot fetch them; new route `GET /api/hub/products/[id]/source-image?i=N`
fetches the product's OWN stored photo server-side and returns it as an attachment (index-based, never a
caller-supplied URL), and the section now has a visible "Download all (N)" button. Verified locally with
real Amazon and Alibaba photos: 200 + attachment headers, 404 for an out-of-range index, 400 for a bad
one, and the button click made one request per image. Browsers may ask once to allow multiple downloads.

## 2. Steps when the new sheet arrives

1. **Save it** as `docs/launch-prompts-2026-10.csv` (keep the July file for diffing).
2. **Diff** new vs July per row: which prompts changed, which rows are new. List the changes
   before touching code.
3. **Rebuild `buyer-prompts.json`** from the sheet, keyed by shot id, using the mapping table
   above. Fix the founder pink/blue keys. Add `hero_float`, `human_flatlay`,
   `human_founder_blue`, and any of `human_reviews`, `life_ugc3`, `life_ugc_title` the sheet has.
   Prompts go in verbatim. Never paraphrase.
4. **Aspect ratios**: read each row's canvas spec and set `aspectRatio` in `shots.ts` from the
   sheet, not from assumption. Confirm UGC (square vs 9:16) and the title card with Michelle if
   the sheet is ambiguous.
5. **Template placeholders**: check every `{{Airtable.*}}` and `{{copy.*}}` slot in the new
   prompts is filled by `fillBuyerTemplate` / `generateBuyerCopy`; add any new keys.
6. **Hard-coded colours**: the founder prompt hard-codes #CBE4E8. Make the accent come from the
   job variant so pink and blue use one template if the sheet intends that.
7. **Static checks**: `npx tsc --noEmit`, `npx tsx --tsconfig tsconfig.json scripts/selftest.ts`,
   `npm run slots:check`, `npx next build`.
8. **Live checks (pre-approved)**: generate one of each changed shot on a real product and
   grade it. Confirm: ratio, background colour is the locked hex, product texture and scale
   match the reference, the person is Michelle (identity grade passes), no stray text or boxes.
9. **Commit and push** per the saved preference (separate commits: fixes, cleanup, sheet sync).

## 3. The 12 reported bugs as milestones

| M | Michelle's report | Status 5 Oct | Needs the sheet? |
|---|---|---|---|
| M1 | Not keeping the real product / brief (1, 2, 3) | Verbatim prompts, seed+temperature, identity grading, edit loop sends founder photo. Done, tested on stored jobs | No (fresh-generation test pending) |
| M2 | Box/background colours change each iteration (12) | Seed + temperature + verbatim done | Yes: locked hexes per shot |
| M3 | Founder generates other people (11) | Grader + edit loop fixed; prompt keys wrong | **Yes** |
| M4 | UGC wrong ratio (4) | Not fixed | **Yes** (probably 1:1) |
| M5 | Benefit one should look like the blue one (9) | Not started | **Yes** (row 18 vs 17) |
| M6 | Floating elements (5) | Not identified | Partly (reference image needed) |
| M7 | Sizing wrong in people shots (6) | Not reproduced; check `sizeScaleContext` and dimension locks | Partly |
| M8 | Regenerate does nothing (8) | Needs Vercel logs / live repro | No |
| M9 | Download all source images (7) | Header button added; supplier-image download not built | No |
| M10 | Turn off status pop-up (10) | Done (per-image pushes off) | No |
| M11 | Text boxes (□□□), Chinese text | Font bundled, Chinese rule added; verify on Vercel preview | No |
| M12 | Cleanup | Tier 1 done; `frontend-dev2` and `../backup` pending | No |

## 4. Verification checklist per shot

- Correct ratio and canvas (checked from the file, not the prompt).
- Background is the exact brand hex, flat, no gradient (except `hero_float`).
- Product matches the reference: shape, perforation/texture, colour, one unit only.
- Scale believable against hands and body (size from the product dimensions).
- Person is the founder (identity grade passes), one person only.
- Text, if any, is English only, correctly spelled, rendered in Nunito, no em dashes.
- Re-running the same version reproduces; Regenerate gives a visibly new roll.
