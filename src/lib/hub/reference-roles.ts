import { geminiJsonVision } from "@/lib/gemini";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Work out what each supplier photograph is good FOR, then give each shot the
 * right ones.
 *
 * WHY THIS EXISTS. This product's Amazon listing carries six photographs and
 * the pipeline only ever used the first. The other five were not filler: one
 * contained a macro inset of a single acupressure disc showing its exact
 * flower geometry, and another showed the mat beside a person at true scale.
 * Every failure we spent the day chasing — the spike pattern rendered plain,
 * then rendered black on black, then rendered as flat printed circles, and the
 * mat coming out hand-towel sized — was a question those photographs already
 * answered. The model was not guessing because it is weak. It was guessing
 * because we never showed it.
 *
 * Passing all six is not the fix either, and that was tried: unlabelled
 * references compete to define the same thing and the model resolves that by
 * drawing the product twice or tiling the views into a collage. So each photo
 * is classified once, cached on the product, and then a shot takes only the
 * ones it needs, each carrying a label saying what it is for.
 */

export type ReferenceRole =
  /** The product alone, cleanly lit, ideally on white. Defines identity. */
  | "clean_product"
  /** A close crop showing what the surface texture actually looks like. */
  | "surface_macro"
  /** The product with a person, establishing true real-world size. */
  | "scale_with_person"
  /** Another camera angle of the product: side, back, underside. */
  | "alternate_angle"
  /** The full kit laid out, for what-is-in-the-box shots. */
  | "kit_layout"
  /** Marketing collage, heavy overlaid text, packaging. Not useful as a reference. */
  | "marketing";

export type ClassifiedReference = {
  url: string;
  role: ReferenceRole;
  /** What the classifier saw, kept for debugging a bad pick. */
  note: string;
};

/** The instruction that goes to the image model alongside each role. */
const ROLE_LABEL: Record<ReferenceRole, string> = {
  clean_product:
    "THE REAL PRODUCT. This defines its shape, proportions, colour, materials and surface pattern exactly. Reproduce this product.",
  surface_macro:
    "SURFACE DETAIL, a close-up of the product's repeating pattern. Use it ONLY to get that pattern's shape, relief, colour and contrast right. Do NOT copy this framing or draw a close-up.",
  scale_with_person:
    "SIZE REFERENCE, showing the product beside a person. Use it ONLY to judge how big the product really is. Do NOT copy this scene, and do NOT add a person unless the shot asks for one.",
  alternate_angle:
    "THE SAME PRODUCT FROM ANOTHER ANGLE. Use it to understand the product's form in three dimensions. Do NOT draw both views.",
  kit_layout:
    "THE FULL KIT, showing every item that comes in the box. Use it for what is included, not for framing.",
  marketing: "MARKETING IMAGE. Ignore its layout, text and props entirely.",
};

/**
 * For a product that is WORN (cap, mask, brace), the only photos that show its real outline are
 * pictures of someone wearing it. Used when no clean product-only photo exists, so the shape has
 * somewhere to come from instead of being improvised (a migraine cap with a nose notch was drawn
 * as a plain beanie, an eye mask and a balaclava in the same set).
 */
export const WORN_LABEL =
  "THE REAL PRODUCT, SHOWN WORN. This defines the product's exact outline and shape, its cut-outs and notches, " +
  "its seams, panels and its colour. Reproduce THIS product exactly. Do NOT copy the person, their face, their pose " +
  "or the scene, and do not draw anyone wearing it unless the shot asks for a person.";

/** A "clean product" photo whose own description says a person is in it is not a clean product shot. */
function looksWorn(note: string | undefined): boolean {
  return /\b(worn|wearing|on (a |the )?(face|head|person|model|body)|person|model|woman|man)\b/i.test(note ?? "");
}

const CLASSIFY_PROMPT = `You are sorting a product listing's photographs by what each one is USEFUL FOR when
generating new product photography.

For EACH image, choose exactly one role:
  clean_product     - the product alone, clearly lit, little or no overlaid text. Best for defining what it looks like.
  surface_macro     - a close-up or inset showing the product's surface texture or a single repeating element in detail.
  scale_with_person - the product shown with a person or body part, so its real size is readable.
  alternate_angle   - the product from a different angle (side, back, underside, folded, rolled).
  kit_layout        - everything that comes in the box, laid out together.
  marketing         - heavy overlaid text, collage, packaging, lifestyle scene where the product is small or unclear.

An image can only have ONE role: pick what it is BEST for. An image with a macro inset AND a person
is surface_macro, because the macro is the rarer and more useful thing.

Return STRICT JSON only:
{"images":[{"index":1,"role":"clean_product","note":"<six words on what it shows>"}]}`;

/**
 * Classify a product's supplier photographs, once, and cache on the product.
 *
 * Cached because it costs a vision call and the photographs do not change. A
 * failure returns an empty list rather than throwing: the caller falls back to
 * the old single-reference behaviour, which is worse but still works.
 */
export async function classifyReferences(opts: {
  productId: string;
  imageUrls: string[];
  force?: boolean;
}): Promise<ClassifiedReference[]> {
  const urls = opts.imageUrls.filter(Boolean).slice(0, 8);
  if (!urls.length) return [];

  const { data: product } = await supabaseAdmin
    .from("products").select("attributes").eq("id", opts.productId).maybeSingle();

  const cached = (product?.attributes as { reference_roles?: ClassifiedReference[] } | null)
    ?.reference_roles;
  if (!opts.force && cached?.length) {
    // Only trust the cache if it still describes the photographs we have.
    const same = cached.length === urls.length && cached.every((c, i) => c.url === urls[i]);
    if (same) return cached;
  }

  let classified: ClassifiedReference[] = [];
  try {
    const images = await Promise.all(
      urls.map(async (u) => ({
        bytes: new Uint8Array(await (await fetch(u)).arrayBuffer()),
        mimeType: /\.png($|\?)/i.test(u) ? "image/png" : "image/jpeg",
      })),
    );
    const out = await geminiJsonVision<{
      images?: Array<{ index?: number; role?: string; note?: string }>;
    }>({ prompt: CLASSIFY_PROMPT, images });

    const valid = new Set<ReferenceRole>([
      "clean_product", "surface_macro", "scale_with_person",
      "alternate_angle", "kit_layout", "marketing",
    ]);
    classified = (out.images ?? [])
      .map((r) => {
        const i = Number(r.index) - 1;
        const role = String(r.role ?? "").trim() as ReferenceRole;
        if (!urls[i] || !valid.has(role)) return null;
        return { url: urls[i], role, note: String(r.note ?? "").slice(0, 80) };
      })
      .filter(Boolean) as ClassifiedReference[];
  } catch {
    return [];
  }

  if (classified.length) {
    await supabaseAdmin
      .from("products")
      .update({
        attributes: { ...(product?.attributes as object ?? {}), reference_roles: classified },
      })
      .eq("id", opts.productId);
  }
  return classified;
}

/**
 * Pick the references for one shot, in order, each with its label.
 *
 * Deliberately conservative about count. Identity always leads. A supporting
 * reference is added only where it answers a question the shot actually has,
 * because every extra image is another thing competing to define the product.
 */
export function referencesForShot(opts: {
  classified: ClassifiedReference[];
  shotId: string;
  needsCharacter?: boolean;
  needsText?: boolean;
}): Array<{ url: string; role: string }> {
  const byRole = (r: ReferenceRole) => opts.classified.filter((c) => c.role === r);
  const cleanFirst = byRole("clean_product")[0] ?? byRole("alternate_angle")[0];
  // Worn-product mode: there is no clean product-only photo (or the "clean" one has a person in it),
  // and the listing's photos show the product on people. Those photos are the only source of the
  // product's real outline, so use the best two as the identity instead of improvising from one.
  const worn = byRole("scale_with_person");
  const wornMode = worn.length > 0 && (!cleanFirst || looksWorn(cleanFirst.note));
  if (wornMode) {
    // Prefer one that shows more than one view ("front and side"), then the rest in order.
    const ranked = [...worn].sort((a, b) => Number(/side|front|angle|view/i.test(b.note)) - Number(/side|front|angle|view/i.test(a.note)));
    const wornOut: Array<{ url: string; role: string }> = ranked.slice(0, 2).map((c) => ({ url: c.url, role: WORN_LABEL }));
    const macro = byRole("surface_macro")[0];
    if (macro) wornOut.push({ url: macro.url, role: ROLE_LABEL[macro.role] });
    return wornOut.slice(0, 3);
  }
  const identity = cleanFirst ?? opts.classified[0];
  if (!identity) return [];

  const out: Array<{ url: string; role: string }> = [
    { url: identity.url, role: ROLE_LABEL[identity.role] ?? ROLE_LABEL.clean_product },
  ];

  const add = (c?: ClassifiedReference) => {
    if (c && !out.some((o) => o.url === c.url)) out.push({ url: c.url, role: ROLE_LABEL[c.role] });
  };

  // The kit shot is the one place a second product-layout view earns its place.
  if (opts.shotId === "human_flatlay") add(byRole("kit_layout")[0]);

  // A person in frame is the only ruler an image really has, so shots WITH a
  // person get the scale reference. Studio shots do not: there is no body to
  // measure against, and the extra image only invites a second product.
  if (opts.needsCharacter) add(byRole("scale_with_person")[0]);

  // The macro answers the question we kept getting wrong: what the repeating
  // pattern actually looks like.
  //
  // It was originally given only to studio angles and close-ups, on the theory
  // that a person shot is dominated by the person. That theory was wrong. Once
  // the angles had the macro they passed, and the shots holding the product in
  // someone's hands became the worst group in the set: spikes "rendered as
  // linear ribs", "severely simplified", surface "completely wrong". A product
  // in a person's hands still fills a good part of the frame, and its surface is
  // the thing a buyer looks at.
  //
  // Text/marketing shots get it too (changed 7 Oct 2026). It used to be withheld on the
  // theory that the pattern cannot resolve in a panel that shows the product small. But the
  // pattern's SCALE and the product's silhouette are its identity even at small size, and a
  // text shot given only the (arrow-covered) Amazon marketing photo drew a generic fine-mesh
  // half-moon pillow instead of the real bean-shaped, large-hole one; the client called
  // those shots "different products". The label already tells the model not to copy the
  // macro's framing, so it cannot turn the panel into a close-up.
  add(byRole("surface_macro")[0]);

  return out.slice(0, 3);
}
