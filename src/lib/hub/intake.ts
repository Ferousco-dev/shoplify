/**
 * Intake: the human checkpoint between "we scraped the listing" and "make 21 images".
 *
 * The client (21 Oct 2026): "have elements manual at the start so the rest of the funnel is good",
 * confirm sizing/photos, a yes/no on use, then generate the product from chosen angles, approve or
 * regenerate them, and only use the approved angles to make everything else.
 *
 * Stored on products.attributes.intake, so no schema migration is needed.
 *   setup  - scraped, waiting for the person to confirm photos, sizing and use
 *   angles - the chosen angle shots are generating / being approved
 *   ready  - angles approved and the rest of the set queued; later shots use ONLY the approved angles
 * A product with no `intake` is a legacy / auto product and behaves exactly as before.
 */

export const ANGLE_SHOT_IDS = ["angle_front", "angle_right", "angle_left", "angle_back"] as const;
export type AngleShotId = (typeof ANGLE_SHOT_IDS)[number];

export type IntakeStage = "setup" | "angles" | "ready";

export type Intake = {
  stage: IntakeStage;
  /** Source photos the person chose as the product's identity (supplier or uploaded). Empty = all. */
  photos?: string[];
  /** Photos the person uploaded themselves. */
  uploaded?: string[];
  /** The single best product photo, chosen once (by the person, or by a one-off vision pick) and reused. */
  primary?: string;
  /** Which angle shots to generate. */
  angles?: AngleShotId[];
  /** Yes/no: is the product worn or applied on the body? */
  wornOnBody?: boolean;
  /** Yes/no: does using it need hands (held, pressed, squeezed)? */
  handsOn?: boolean;
  /** The person ticked "this is the product's real size" over a size warning (see sizeWarnings). */
  sizeConfirmed?: boolean;
  /** The colour being sold, in English, when the listing offers several. Every image is drawn in it. */
  colour?: string;
  /** What the product is called, in English. The image prompts name the object to take from a photo. */
  productName?: string;
};

export function readIntake(attributes?: Record<string, unknown> | null): Intake | null {
  const raw = (attributes as { intake?: unknown } | null | undefined)?.intake;
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const stage = o.stage;
  if (stage !== "setup" && stage !== "angles" && stage !== "ready") return null;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : undefined);
  const angles = strs(o.angles)?.filter((a): a is AngleShotId => (ANGLE_SHOT_IDS as readonly string[]).includes(a));
  return {
    stage,
    photos: strs(o.photos),
    uploaded: strs(o.uploaded),
    primary: typeof o.primary === "string" && o.primary ? o.primary : undefined,
    angles,
    wornOnBody: typeof o.wornOnBody === "boolean" ? o.wornOnBody : undefined,
    handsOn: typeof o.handsOn === "boolean" ? o.handsOn : undefined,
    sizeConfirmed: typeof o.sizeConfirmed === "boolean" ? o.sizeConfirmed : undefined,
    colour: typeof o.colour === "string" && o.colour.trim() ? o.colour.trim() : undefined,
    productName: typeof o.productName === "string" && o.productName.trim() ? o.productName.trim() : undefined,
  };
}

/** A plain-English usage line from the two yes/no answers, fed to the model as the usage rule. */
export function usageFromIntake(i: Intake): string | undefined {
  const parts: string[] = [];
  if (i.wornOnBody === true) parts.push("This product is worn or applied directly on the body, exactly as the product photos show.");
  if (i.wornOnBody === false) parts.push("This product is NOT worn or applied on the body. Never show it on a person's body; show it resting, held or in its natural setting.");
  if (i.handsOn === true) parts.push("Using it involves the hands (held, pressed or squeezed).");
  if (i.handsOn === false) parts.push("Using it does not involve the hands; do not show someone gripping it.");
  return parts.length ? parts.join(" ") : undefined;
}

const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;

/**
 * Best English name for the product: the person's own (Setup), else the English
 * listing title cut to its first clause, else the subject of the saved English-facts
 * translation ("This is a grey U-shaped pregnancy pillow..."). "" when nothing
 * English exists, which leaves a 1688-only listing nameless until someone types one.
 */
export function guessProductName(src: {
  typed?: string | null;
  title?: string | null;
  englishTitle?: string | null;
  factsEn?: string | null;
}): string {
  if (src.typed?.trim()) return src.typed.trim();
  const t = [src.englishTitle, src.title].find((x) => x && x.trim() && !CJK.test(x));
  if (t) {
    const head = t.split(/[,|(\[–—]\s|\s-\s/)[0].trim();
    return head.length > 70 ? head.slice(0, 70).replace(/\s+\S*$/, "") : head;
  }
  const first = (src.factsEn ?? "").split(/[.;]/)[0] ?? "";
  const m = first.match(/\b(?:is|are)\s+(?:a|an|the)?\s*([^,]{4,70})/i);
  return m ? m[1].trim() : "";
}

/** Where guessProductName reads from, on a product row. */
export function productNameSources(product: { title?: string | null; attributes?: Record<string, unknown> | null }) {
  const a = (product.attributes ?? {}) as {
    supplier?: { copy?: { title?: string } | null };
    facts_en_cache?: { value?: string };
  };
  return {
    typed: readIntake(product.attributes)?.productName,
    title: product.title,
    englishTitle: a.supplier?.copy?.title,
    factsEn: a.facts_en_cache?.value,
  };
}
