/**
 * The standard output set — the "contract" from Product image system.pdf.
 *
 * Every product produces this fixed set of 20 images + 1 video, grouped into 5
 * groups. This catalog is the single source of truth for what a product should
 * have; generation enqueues one job per shot (see enqueueStandardSet).
 *
 * Each shot carries a `recipe` — the art-direction woven into the final prompt
 * alongside the Brand block, the product facts (1688 dimensions + Amazon copy),
 * and the real 1688 reference images.
 */

export type ShotGroupKey = "angles" | "details" | "humans" | "features" | "lifestyle";
export type ShotKind = "image" | "video";
export type ShotEngine = "nanobanana" | "higgsfield";

export type ShotSpec = {
  id: string;
  group: ShotGroupKey;
  label: string;
  kind: ShotKind;
  engine: ShotEngine;
  aspectRatio?: string;
  /** Founder/UGC person shots — need a Character block + Soul ID (Phase 2/M4). */
  needsCharacter?: boolean;
  /** Text-overlay ad graphics (stats/headlines) — Group 4 + some lifestyle. */
  needsText?: boolean;
  /**
   * Temporarily excluded from generation and from the UI count/grid (client asked
   * to "leave it for now"). Reversible: flip to false / remove. The recipe stays
   * so it can be switched back on without rebuilding it.
   */
  paused?: boolean;
  recipe: string;
};

// Client rule: show exactly ONE device per image by default — never a duplicated
// product. Set HUB_UNITS_PER_KIT>1 only if a genuine multi-unit kit is wanted.
export const KIT_UNITS = Math.max(1, Number(process.env.HUB_UNITS_PER_KIT) || 1);
const KIT_UNITS_PHRASE =
  KIT_UNITS === 1
    ? "ONE single unit of the product — exactly one device, never duplicated or shown twice"
    : `a kit of ${KIT_UNITS === 2 ? "TWO" : KIT_UNITS} complete units of the product`;
const KIT_SHOW =
  KIT_UNITS === 1 ? "Show exactly ONE device (never duplicate the product)" : `Show all ${KIT_UNITS} units`;

export const SHOT_GROUPS: { key: ShotGroupKey; label: string }[] = [
  { key: "angles", label: "Product Angles" },
  { key: "details", label: "Product Details" },
  { key: "humans", label: "Product & Humans" },
  { key: "features", label: "Product Features" },
  { key: "lifestyle", label: "Product Lifestyle" },
];

// Clean e-commerce studio base shared by the pure-product shots.
const STUDIO =
  "Clean studio product photography on a soft cream (#FCF6E8) seamless background, gentle natural soft-box lighting, " +
  "subtle contact shadow, product perfectly in focus. Reproduce the product EXACTLY as it appears in the reference " +
  "photos: identical colour, finish, materials, surface texture, markings and proportions. Do NOT recolour or " +
  "restyle the product. " +
  // Invent nothing that carries meaning. A fabricated brand name or care label
  // is a compliance problem, not an aesthetic one: it puts words on a product
  // the manufacturer never printed. If the reference does not show it, it is
  // not there.
  "Render ONLY the markings that are visible in the reference photographs. Do NOT invent or add any " +
  "logo, brand name, model number, care label, warning, certification mark or compliance text. A surface " +
  "the reference shows as unmarked stays unmarked. " +
  "No text, no props, no hands.";

export const SHOTS: ShotSpec[] = [
  // ── Group 1: Product Angles ────────────────────────────────────────────────
  { id: "angle_front", group: "angles", label: "Front View", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Straight-on front view, centred, the product's face/controls toward camera.` },
  { id: "angle_right", group: "angles", label: "Three-Quarter", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Three-quarter view rotated to the product's right, showing front and right side.` },
  // These two ask for views a supplier listing often does not photograph, which
  // is when the model stops copying and starts inventing — and inventing is
  // when fine repeating texture gets dropped. Both are now phrased as a
  // ROTATION OF THE OBJECT IN FRONT OF IT rather than as a new view to imagine,
  // and neither names parts (ports, clips, labels) that the product may not
  // have. Whether they run at all is decided by reference coverage; see
  // shotHasReferenceCoverage.
  // A true 90° profile is the right shot for a thick product and a nonsense one
  // for a flat product: end-on, a mat is very nearly a line, so the model
  // improvised and returned a warped mat with the spike field covering only its
  // middle. The SLOT's purpose is to show depth and edge construction, and a low
  // three-quarter view does that better for anything flat while still showing
  // the surface the product is bought for.
  { id: "angle_left", group: "angles", label: "Side Profile", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Take the product in the reference photograph and turn it to show its LEFT side and its depth. For a thick or upright product, rotate it 90° about its vertical axis for a true side profile. For a flat, thin or soft product such as a mat, pad, wrap or cushion, do NOT show it edge-on as a line: place it at a low three-quarter angle, camera slightly above and to the left, so the whole patterned top surface is still visible AND the edge, thickness, binding and seams read clearly along the near side. Keep the product lying flat and straight, with square corners and straight edges — never curled, warped, wavy, folded or draped unless the reference shows it that way. Same object, turned; not a different view imagined from scratch.` },
  { id: "angle_back", group: "angles", label: "Back View", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Take the product in the reference photograph and rotate it 180° about its vertical axis, keeping the same lighting, distance and framing, so its reverse faces the camera. Same object, turned. Reproduce the reverse exactly as the product facts describe it; if they do not describe it, render it as the plain continuation of the materials visible in the reference, with no invented labels, ports, clips, seams or printing.` },

  // ── Group 2: Product Details ───────────────────────────────────────────────
  // Retired once, restored for slot 03 "whats-included". A shopper deciding
  // whether a thing is worth their spoons wants to see what actually arrives
  // in the box before anything else, which is why the client put it third.
  // The client's "What's In The Box" inclusions CALLOUT: product + parts on a flat brand
  // background with labelled arrows. Text is drawn by the model from the locked template.
  { id: "detail_inclusions", group: "details", label: "Inclusions", kind: "image", engine: "higgsfield", needsText: true,
    recipe: `Flat, organised knolling of everything in the box — the product plus all included accessories, ` +
      `neatly arranged and evenly spaced on a soft off-white surface, top-down, soft even light. No text.` },
  { id: "detail_1", group: "details", label: "Detail #1", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Tight macro close-up of the product's primary control/interface detail, shallow depth of field.` },
  { id: "detail_2", group: "details", label: "Detail #2", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Macro close-up of a secondary functional detail (port, dial, connector, or texture), shallow depth of field.` },
  { id: "detail_3", group: "details", label: "Detail #3", kind: "image", engine: "higgsfield",
    recipe: `${STUDIO} Macro close-up of another distinctive detail (battery compartment, material finish, or branding), shallow depth of field.` },

  // ── Group 3: Product & Humans ──────────────────────────────────────────────
  { id: "human_founder", group: "humans", label: "Founders", kind: "image", engine: "higgsfield", needsCharacter: true,
    recipe: `A warm, authentic portrait of the founder holding/presenting the product to camera, natural window light, ` +
      `genuine friendly expression, soft neutral home-studio background. The product is clearly visible and true to scale.` },
  { id: "human_founder_blue", group: "humans", label: "Founder (blue)", kind: "image", engine: "higgsfield", needsCharacter: true,
    recipe: `The same founder portrait as the Founders shot but on a FLAT, SOLID pale sky-blue (#cbe4e8) studio background ` +
      `running edge to edge: she holds/presents the product to camera, warm genuine expression, soft even light. The product ` +
      `is clearly visible and true to scale. No props, no text, no logos.` },
  { id: "human_hands", group: "humans", label: "Human Hands", kind: "image", engine: "higgsfield",
    recipe: `A pair of natural human hands holding and using the product against a soft solid pastel background, ` +
      `clean editorial commercial style, product in sharp focus at believable real-world scale relative to the hands.` },
  { id: "human_flatlay", group: "humans", label: "Flat Lay", kind: "image", engine: "higgsfield",
    // Slot 05. Deliberately product-agnostic: a multi-part product lays out with
    // its real accessories, a one-piece product lays out alone. The spec's own
    // example is a TENS unit with pads and leads, but that is one product rather
    // than the definition of the slot.
    recipe: `Top-down lifestyle flat lay on a soft mint green (#cae8d4) surface with generous airy negative space and ` +
      `bright even light. ${KIT_UNITS_PHRASE}, laid out neatly and evenly spaced alongside ONLY the parts ` +
      `and accessories actually visible in the reference image(s) — if it is a single one-piece product, ` +
      `show it alone with nothing added. ${KIT_SHOW}. Clean and minimal: NO props, plants, foliage, cloth, ` +
      `food, bowls, cutlery or blankets, and nothing that competes with or duplicates the product. The ` +
      `product appears exactly as many times as the reference shows and no more. No text.` },
  { id: "human_reviews", group: "humans", label: "Reviews", kind: "image", engine: "higgsfield", needsText: true,
    recipe: `A soft pale-green (#cae8d4) to lavender gradient background. The product sits small and centred in the BOTTOM THIRD only; ` +
      `the entire TOP TWO-THIRDS is smooth, empty gradient. Soft even light. Absolutely NO text, letters, numbers, cards, or logos anywhere.` },

  { id: "hero_float", group: "humans", label: "Hero Float", kind: "image", engine: "higgsfield",
    recipe: `${KIT_UNITS_PHRASE} shown alone, floating and slightly tilted in the exact CENTRE of the frame with a soft, ` +
      `natural drop shadow beneath it, against a smooth vertical gradient from pale sky-blue (#cbe4e8) at the top to soft ` +
      `mint (#cae8d4) at the bottom. ${KIT_SHOW}. Generous even margins all round. Soft even light, product perfectly in ` +
      `focus and true to the reference. No hands, no props, no surface, no text, no logos.` },

  // ── Group 4: Product Features — recreations of the PDF's PeelKit templates.
  // The engine renders a flat pastel background with the real product in a set
  // position; all copy (fixed standard template text + stats) is composited in
  // code afterwards — see composite.ts. Recipes must render NO text.
  { id: "feat_benefits", group: "features", label: "Benefits", kind: "image", engine: "higgsfield", needsText: true,
    recipe: `A flat, solid pale sky-blue (#cbe4e8) studio background. A hand holds the product in the RIGHT third of the frame; ` +
      `the LEFT two-thirds is smooth, empty flat blue. Soft even light. Absolutely NO text, letters, numbers, icons, or logos anywhere.` },
  { id: "feat_stats", group: "features", label: "Stats", kind: "image", engine: "higgsfield", needsText: true,
    recipe: `A flat, solid warm-cream (#fcf6e8) studio background. A hand holds the product SMALL in the FAR LOWER-RIGHT corner only; the ` +
      `entire LEFT two-thirds and the TOP are smooth empty flat cream. Soft even light. Absolutely NO text, letters, numbers, or logos anywhere.` },
  { id: "feat_statement", group: "features", label: "Statement", kind: "image", engine: "higgsfield", needsText: true,
    recipe: `A soft pink-to-lavender vertical gradient studio background. ${KIT_UNITS_PHRASE}, shown EXACTLY as in the reference ` +
      `with no added case, box, cloth, tray or container of any kind, sitting small and centred in the BOTTOM HALF of the frame only; ` +
      `the ENTIRE TOP HALF is smooth empty gradient. Nothing but the product on the gradient. Absolutely NO text, letters, numbers, props, or logos anywhere.` },

  // ── Group 5: Product Lifestyle ─────────────────────────────────────────────
  // Sheet row 19 needs "1x product reference image + 1x Michelle model reference image": two quadrants are
  // the SAME person, so the founder photo must be sent (needsCharacter) and the person is identity-graded.
  { id: "life_4block", group: "lifestyle", label: "Lifestyle 4-block", kind: "image", engine: "higgsfield", needsText: true, needsCharacter: true,
    recipe: `A clean 2x2 grid collage. The TOP-RIGHT and BOTTOM-LEFT panels are authentic lifestyle photos of real people using the ` +
      `product in warm home/wellness settings. The TOP-LEFT panel is a solid flat blush (#ffc1d6) block and the BOTTOM-RIGHT panel is a ` +
      `solid flat lavender (#e5d2ee) block — both completely smooth and EMPTY. Absolutely NO text, letters, numbers, or logos anywhere.` },
  { id: "life_3block", group: "lifestyle", label: "Lifestyle 3-block", kind: "image", engine: "higgsfield", needsText: true, needsCharacter: true,
    recipe: `A solid flat pale-blue (#cbe4e8) band across the TOP 25% that is completely smooth and EMPTY, and below it THREE side-by-side ` +
      `lifestyle photos of the product in real use in warm home settings. Absolutely NO text, letters, numbers, captions, or logos anywhere.` },
  { id: "life_ugc1", group: "lifestyle", label: "UGC #1", kind: "image", engine: "higgsfield", needsCharacter: true, aspectRatio: "1:1",
    recipe: `Authentic UGC phone-photo: a real person naturally using the product at home on a sofa, candid, slightly imperfect ` +
      `framing, natural light — looks like a genuine customer photo, not a studio shot. Square 1:1 framing, the same size as every other image in the set.` },
  { id: "life_ugc2", group: "lifestyle", label: "UGC #2", kind: "image", engine: "higgsfield", needsCharacter: true, aspectRatio: "1:1",
    recipe: `Authentic UGC phone-photo from a different angle/setting: the same person using the product (e.g. at a desk or in ` +
      `bed), candid realism, natural light, believable everyday context. Square 1:1 framing, the same size as every other image in the set.` },
  { id: "life_ugc3", group: "lifestyle", label: "UGC #3", kind: "image", engine: "higgsfield", needsCharacter: true, aspectRatio: "1:1",
    recipe: `Authentic UGC phone-photo in a THIRD distinct setting from the other two: the same person using the product ` +
      `somewhere ordinary and unglamorous (e.g. on the kitchen bench mid-task, in a parked car, or on the edge of the bed ` +
      `getting ready). Candid realism, slightly imperfect framing, natural light. Square 1:1 framing, the same size as every other image in the set.` },
  { id: "life_ugc_title", group: "lifestyle", label: "UGC Title Card", kind: "image", engine: "higgsfield", needsText: true, aspectRatio: "1:1",
    recipe: `An authentic lifestyle photo of a real person using the product at home, framed so the TOP THIRD of the image ` +
      `is smooth, uncluttered and low-detail (a plain wall, a blurred background, or open space) with the person and product ` +
      `in the LOWER TWO-THIRDS. Natural light, candid feel. Absolutely NO text, letters, numbers, captions, or logos anywhere ` +
      `— the headline is composited in code afterwards. Square 1:1 framing, the same size as every other image in the set.` },

  // ── Video ──────────────────────────────────────────────────────────────────
  // PAUSED at the client's request ("leave that one for now"). It is excluded
  // from generation and from the product-page count/grid; the recipe is kept so
  // it can be switched back on by flipping `paused`.
  { id: "video_ugc", group: "lifestyle", label: "UGC Video", kind: "video", engine: "higgsfield", aspectRatio: "9:16", needsCharacter: true, paused: true,
    recipe: `A short vertical UGC talking-to-camera video. The person from the reference speaks warmly and directly to the ` +
      `camera in a natural home setting, handheld phone-video feel, soft natural light and gentle ambient room tone. ` +
      `They say ONE short, casual, genuine spoken sentence about the product's main real benefit — include the EXACT words ` +
      `as spoken dialogue (format: She looks at the camera and says: "..."). Keep it authentic and relatable, not scripted or ` +
      `salesy. Weave in the provided talking points if any. Natural lip-sync, clear friendly voice.` },
];

/**
 * The shots actually generated right now — SHOTS minus any `paused` ones (video
 * is currently paused). Use this for the enqueue set and the UI count/grid so a
 * paused shot never counts against "done" (otherwise progress sticks at 20/21).
 */
export const ACTIVE_SHOTS = SHOTS.filter((s) => !s.paused);

export const SHOT_COUNT = ACTIVE_SHOTS.length;

/**
 * Shots whose text is composited in code over a TEXT-FREE AI background — never
 * rendered by the image model (which can't spell). Their recipes leave a clear
 * region; composite.ts overlays the real, correctly-spelled copy there.
 */
export const TEXT_COMPOSITED_SHOTS = new Set<string>([
  "detail_inclusions",
  "feat_benefits",
  "feat_stats",
  "feat_statement",
  "human_reviews",
  "life_4block",
  "life_3block",
  "life_ugc_title",
]);

export function getShot(id: string | null | undefined): ShotSpec | undefined {
  if (!id) return undefined;
  return SHOTS.find((s) => s.id === id);
}

export function shotsByGroup(group: ShotGroupKey): ShotSpec[] {
  return SHOTS.filter((s) => s.group === group);
}
