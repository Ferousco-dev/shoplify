import { NextResponse, after } from "next/server";
import { requireStore } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { enqueueStandardSet } from "@/lib/hub/generate-standard";
import { ACTIVE_SHOTS } from "@/lib/hub/shots";
import { ANGLE_SHOT_IDS, readIntake, usageFromIntake, guessProductName, productNameSources, type Intake } from "@/lib/hub/intake";
import { readManualVars } from "@/lib/hub/manual-vars";
import { updateAttrs } from "@/lib/hub/product-attrs";
import { classifyReferences } from "@/lib/hub/reference-roles";
import { englishFactWords, MIN_ENGLISH_FACT_WORDS } from "@/lib/hub/brand-copy";
import { getSupplierData } from "@/lib/hub/shot-prompt";
import { effectiveSizeWarnings, englishColours } from "@/lib/hub/supplier-parse";
import { aiPreflight } from "@/lib/hub/ai-preflight";

export const runtime = "nodejs";
export const maxDuration = 120;

async function loadProduct(storeId: string, id: string) {
  const { data } = await supabaseAdmin
    .from("products")
    .select("id, title, attributes")
    .eq("id", id)
    .eq("store_id", storeId)
    .maybeSingle();
  return data as { id: string; title: string | null; attributes: Record<string, unknown> | null } | null;
}

/** Merge only the fields that are actually set, so a stale copy can never blank a fresher value. */
function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

async function saveAttrs(storeId: string, id: string, mutate: (attrs: Record<string, unknown>) => Record<string, unknown>) {
  const ok = await updateAttrs(id, mutate, { storeId });
  if (!ok) throw new Error("Could not save the product settings (it was being updated by something else). Please try again.");
}

/** Current intake state plus the angle images made so far. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;
  const product = await loadProduct(auth.storeId, id);
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  // Photo roles for the setup screen's default selection (marketing collages left unticked). This used to
  // run the vision classifier inside the request, so the screen sat blank for 15-20 seconds. Now: use the
  // cached result if there is one; otherwise start classifying in the background and answer immediately.
  // The screen asks again a few seconds later.
  let roles: Array<{ url: string; role: string; note: string }> = [];
  try {
    const supplier = getSupplierData(product as never);
    const urls = (supplier?.images ?? []).filter(Boolean).slice(0, 8);
    const cached = (product.attributes as { reference_roles?: typeof roles } | null)?.reference_roles;
    if (urls.length && cached?.length === urls.length && cached.every((c, i) => c.url === urls[i])) {
      roles = cached;
    } else if (urls.length) {
      after(async () => {
        try { await classifyReferences({ productId: id, imageUrls: urls }); } catch { /* best effort */ }
      });
    }
  } catch {
    roles = [];
  }
  return NextResponse.json({
    intake: readIntake(product.attributes),
    manualVars: readManualVars(product.attributes),
    roles,
    factWords: englishFactWords(product as never, String((product.attributes as { facts_en_cache?: { value?: string } } | null)?.facts_en_cache?.value ?? "")),
    minFactWords: MIN_ENGLISH_FACT_WORDS,
    // Setup's colour choice and the prefilled English name (what the image prompts will call the product).
    colours: englishColours(getSupplierData(product as never)?.colours),
    nameGuess: guessProductName({ ...productNameSources(product), typed: undefined }),
  });
}

/**
 * POST { action: "save" | "angles" | "approve", ... }
 *  save    - store photos, sizing, the two yes/no answers and the angle choice (stage stays "setup")
 *  angles  - queue ONLY the chosen angle shots (stage "angles")
 *  approve - require at least one approved angle, then queue the rest of the set (stage "ready")
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;
  const product = await loadProduct(auth.storeId, id);
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = body.action;
  const attrs = (product.attributes ?? {}) as Record<string, unknown>;
  const current: Intake = readIntake(attrs) ?? { stage: "setup" };

  try {
    if (action === "setup") {
      const next: Intake = { ...current, stage: "setup" };
      await saveAttrs(auth.storeId, id, (a) => ({
        ...a,
        intake: { ...(readIntake(a) ?? { stage: "setup" as const }), stage: "setup" as const },
      }));
      return NextResponse.json({ ok: true, intake: next });
    }

    if (action === "save") {
      const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : undefined);
      const angles = strs(body.angles)?.filter((a) => (ANGLE_SHOT_IDS as readonly string[]).includes(a)) as Intake["angles"];
      const next: Intake = {
        ...current,
        photos: strs(body.photos) ?? current.photos,
        uploaded: strs(body.uploaded) ?? current.uploaded,
        angles: angles ?? current.angles,
        wornOnBody: typeof body.wornOnBody === "boolean" ? body.wornOnBody : current.wornOnBody,
        handsOn: typeof body.handsOn === "boolean" ? body.handsOn : current.handsOn,
        sizeConfirmed: typeof body.sizeConfirmed === "boolean" ? body.sizeConfirmed : current.sizeConfirmed,
        colour: typeof body.colour === "string" ? body.colour.trim() || undefined : current.colour,
        productName: typeof body.productName === "string" ? body.productName.trim() || undefined : current.productName,
      };
      // Sizing + usage go into the existing manual variables, which the prompt builder already reads.
      const mv = { ...readManualVars(attrs) } as Record<string, string>;
      for (const k of ["length", "width", "height", "lifestyle_usage_rules", "product_notes"] as const) {
        const v = body[k];
        if (typeof v === "string") {
          if (v.trim()) mv[k] = v.trim();
          else delete mv[k];
        }
      }
      if (!mv.lifestyle_usage_rules) {
        const auto = usageFromIntake(next);
        if (auto) mv.lifestyle_usage_rules = auto;
      }
      const patch = definedOnly({
        photos: strs(body.photos), uploaded: strs(body.uploaded), angles,
        wornOnBody: typeof body.wornOnBody === "boolean" ? body.wornOnBody : undefined,
        handsOn: typeof body.handsOn === "boolean" ? body.handsOn : undefined,
        sizeConfirmed: typeof body.sizeConfirmed === "boolean" ? body.sizeConfirmed : undefined,
        // An emptied box is stored as "", which readIntake reads back as unset.
        colour: typeof body.colour === "string" ? body.colour.trim() : undefined,
        productName: typeof body.productName === "string" ? body.productName.trim() : undefined,
      });
      await saveAttrs(auth.storeId, id, (a) => ({
        ...a,
        intake: { ...(readIntake(a) ?? { stage: "setup" as const }), ...patch },
        manual_vars: { ...readManualVars(a), ...mv },
      }));
      return NextResponse.json({ ok: true, intake: next });
    }

    if (action === "angles") {
      const angles = current.angles?.length ? current.angles : [...ANGLE_SHOT_IDS].slice(0, 3);
      const next: Intake = { ...current, stage: "angles", angles };
      await saveAttrs(auth.storeId, id, (a) => ({ ...a, intake: { ...(readIntake(a) ?? { stage: "setup" as const }), stage: "angles" as const, angles } }));
      const res = await enqueueStandardSet(auth.storeId, id, { only: angles });
      return NextResponse.json({ ok: true, queued: res.queued, intake: next });
    }

    if (action === "approve") {
      const { data: approved } = await supabaseAdmin
        .from("hub_generation_jobs")
        .select("module")
        .eq("store_id", auth.storeId)
        .eq("product_id", id)
        .eq("approved", true)
        .eq("status", "done")
        .in("module", [...ANGLE_SHOT_IDS]);
      if (!approved?.length) {
        return NextResponse.json({ error: "Approve at least one angle image first." }, { status: 409 });
      }
      // Everything after the angles is drawn at this size, and a product that came in through an
      // import never saw the Setup form's size warning. Check it here, where it cannot be skipped.
      const mv = readManualVars(attrs);
      const warnings = effectiveSizeWarnings(getSupplierData(product as never)?.dimensions, mv);
      if (warnings.length && !current.sizeConfirmed) {
        return NextResponse.json(
          { error: `Check the size before generating everything: ${warnings.join(" ")} Go back to product setup to fix it or confirm it.` },
          { status: 409 },
        );
      }
      // The rest is queued after the response, where a failure would only reach the log.
      const pf = await aiPreflight();
      if (!pf.ok) return NextResponse.json({ error: pf.reason }, { status: 503 });
      const next: Intake = { ...current, stage: "ready" };
      await saveAttrs(auth.storeId, id, (a) => ({ ...a, intake: { ...(readIntake(a) ?? { stage: "setup" as const }), stage: "ready" as const } }));
      const rest = ACTIVE_SHOTS.map((s) => s.id).filter((s) => !(ANGLE_SHOT_IDS as readonly string[]).includes(s));
      after(async () => {
        try {
          await enqueueStandardSet(auth.storeId, id, { only: rest });
        } catch (e) {
          console.error("[intake] queue rest failed:", (e as Error).message);
        }
      });
      return NextResponse.json({ ok: true, queuing: rest.length, intake: next });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
