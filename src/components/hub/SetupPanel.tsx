"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { ANGLE_SHOT_IDS, type AngleShotId, type Intake } from "@/lib/hub/intake";
import { sizeWarnings } from "@/lib/hub/supplier-parse";

/** "46", "46 cm", "460mm", "18 in" → centimetres (0 when unreadable). */
function toCm(v: string): number {
  const m = v.match(/([\d.]+)\s*(cm|mm|in\b|inch|")?/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const u = (m[2] ?? "cm").toLowerCase();
  return !isFinite(n) ? 0 : u === "mm" ? n / 10 : u.startsWith("in") || u === '"' ? n * 2.54 : n;
}

const ANGLE_LABEL: Record<AngleShotId, string> = {
  angle_front: "Front",
  angle_right: "Three-quarter",
  angle_left: "Side",
  angle_back: "Back",
};

type Sizing = { length: string; width: string; height: string };

/**
 * Setup checkpoint. Shown after a link is scraped and before any image is made:
 * confirm which photos define the product, its size, two yes/no use answers, and which angles to make.
 * Then "Create angles" → approve/regenerate each → "Approve & generate everything".
 */
export default function SetupPanel(props: {
  productId: string;
  photos: string[];
  /** Dimensions found by the scrape, used to prefill sizing. */
  found?: { length_cm?: number; width_cm?: number; height_cm?: number; weight_g?: number; basis?: "product" | "package" };
  angleDone: number;
  angleApproved: number;
  angleActive: number;
  onStage: (stage: Intake["stage"] | null) => void;
  onAfterAction: () => void;
}) {
  const { productId, found, onStage, onAfterAction } = props;
  const [intake, setIntake] = useState<Intake | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [marketing, setMarketing] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [factWords, setFactWords] = useState(0);
  const [minWords, setMinWords] = useState(30);
  const touched = useRef(false);
  const rolesTries = useRef(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [angles, setAngles] = useState<AngleShotId[]>(["angle_front", "angle_right", "angle_left"]);
  const [worn, setWorn] = useState<boolean | undefined>();
  const [hands, setHands] = useState<boolean | undefined>();
  const [usage, setUsage] = useState("");
  const [size, setSize] = useState<Sizing>({ length: "", width: "", height: "" });
  // The size the form opened with, so "came from the shipping box" stops showing once it is edited.
  const [openedWith, setOpenedWith] = useState<Sizing | null>(null);
  const [sizeChecked, setSizeChecked] = useState(false);
  const [colourOptions, setColourOptions] = useState<string[]>([]);
  const [colour, setColour] = useState("");
  const [productName, setProductName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/hub/products/${productId}/intake`);
    if (!res.ok) { setLoaded(true); return; }
    const body = (await res.json()) as {
      intake: Intake | null;
      manualVars: Record<string, string>;
      roles?: Array<{ url: string; role: string }>;
      factWords?: number;
      minFactWords?: number;
      colours?: string[];
      nameGuess?: string;
    };
    setColourOptions(body.colours ?? []);
    setFactWords(body.factWords ?? 0);
    setMinWords(body.minFactWords ?? 30);
    // Marketing collages (text, icons, factory shots) are not the product. Leave them unticked by default.
    const mk = (body.roles ?? []).filter((r) => r.role === "marketing").map((r) => r.url);
    setMarketing(mk);
    // Classification runs in the background on the server: ask again shortly until it has landed.
    if (!(body.roles ?? []).length && props.photos.length && rolesTries.current < 6) {
      rolesTries.current += 1;
      setTimeout(() => { void load(); }, 6000);
    }
    setIntake(body.intake);
    onStage(body.intake?.stage ?? null);
    if (body.intake) {
      const real = props.photos.filter((u) => !mk.includes(u));
      if (!touched.current) setSelected(body.intake.photos?.length ? body.intake.photos : real.length ? real : props.photos);
      setUploaded(body.intake.uploaded ?? []);
      if (body.intake.angles?.length) setAngles(body.intake.angles);
      setWorn(body.intake.wornOnBody);
      setSizeChecked(!!body.intake.sizeConfirmed);
      if (!touched.current) {
        setColour(body.intake.colour ?? "");
        setProductName(body.intake.productName ?? body.nameGuess ?? "");
      }
      setHands(body.intake.handsOn);
    }
    const mv = body.manualVars ?? {};
    if (!touched.current) { setUsage(mv.lifestyle_usage_rules ?? ""); setNotes(mv.product_notes ?? ""); }
    const cm = (n?: number) => (n ? `${n} cm` : "");
    const initial = {
      length: mv.length ?? cm(found?.length_cm),
      width: mv.width ?? cm(found?.width_cm),
      height: mv.height ?? cm(found?.height_cm),
    };
    setSize(initial);
    // A size someone already saved has been looked at; only the raw scrape is suspect.
    setOpenedWith(mv.length || mv.width || mv.height ? null : initial);
    setLoaded(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  useEffect(() => { void load(); }, [load]);

  if (!loaded || !intake || intake.stage === "ready") return null;

  const allPhotos = [...props.photos, ...uploaded.filter((u) => !props.photos.includes(u))];
  const sizingMissing = !size.length.trim() && !size.width.trim() && !size.height.trim();
  const untouched = !!openedWith && openedWith.length === size.length && openedWith.width === size.width && openedWith.height === size.height;
  const warnings = sizingMissing
    ? []
    : sizeWarnings({
        length_cm: toCm(size.length) || undefined,
        width_cm: toCm(size.width) || undefined,
        height_cm: toCm(size.height) || undefined,
        // The scraped weight only describes the scraped size; once the size is edited it no longer applies.
        weight_g: untouched ? found?.weight_g : undefined,
        basis: untouched ? found?.basis : undefined,
      });
  const sizeBlocked = sizingMissing || (warnings.length > 0 && !sizeChecked);

  async function call(action: string, extra: Record<string, unknown> = {}) {
    setErr(null);
    setBusy(action);
    try {
      const res = await fetch(`/api/hub/products/${productId}/intake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (body.intake) { setIntake(body.intake); onStage(body.intake.stage); }
      onAfterAction();
      return body;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }

  const saveBody = () => ({
    photos: selected,
    uploaded,
    angles,
    wornOnBody: worn,
    handsOn: hands,
    lifestyle_usage_rules: usage,
    product_notes: notes,
    length: size.length,
    width: size.width,
    height: size.height,
    sizeConfirmed: warnings.length > 0 ? sizeChecked : undefined,
    colour,
    productName,
  });

  async function upload(file: File) {
    setErr(null);
    setBusy("upload");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/hub/products/${productId}/intake/upload`, { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setUploaded((u) => [...u, body.url]);
      setSelected((s) => [...s, body.url]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const toggle = (u: string) => { touched.current = true; setSelected((s) => (s.includes(u) ? s.filter((x) => x !== u) : [...s, u])); };
  const toggleAngle = (a: AngleShotId) =>
    setAngles((s) => (s.includes(a) ? s.filter((x) => x !== a) : [...s, a]));

  const YesNo = ({ label, value, set }: { label: string; value: boolean | undefined; set: (v: boolean) => void }) => (
    <div className="flex items-center justify-between gap-md flex-wrap">
      <span className="font-ui-label text-ui-label text-text-primary">{label}</span>
      <span className="inline-flex rounded-full border border-border/60 overflow-hidden">
        {[true, false].map((v) => (
          <button
            key={String(v)}
            type="button"
            onClick={() => set(v)}
            className={
              "px-md py-1 text-[13px] " +
              (value === v ? "bg-primary text-on-primary" : "bg-warm-white text-text-muted hover:bg-surface-variant")
            }
          >
            {v ? "Yes" : "No"}
          </button>
        ))}
      </span>
    </div>
  );

  const inAngles = intake.stage === "angles";

  return (
    <section className="rounded-3xl border border-primary/30 bg-warm-white shadow-card p-lg flex flex-col gap-md">
      <header>
        <p className="font-ui-label text-[12px] uppercase tracking-wide text-primary">
          {inAngles ? "Step 2 of 2 · Approve the product angles" : "Step 1 of 2 · Check the product"}
        </p>
        <h2 className="font-section-heading text-lg text-text-primary">
          {inAngles ? "Approve the angles that look right" : "Confirm what goes into the model"}
        </h2>
        <p className="font-ui-label text-ui-label text-text-muted mt-xs max-w-xl">
          {inAngles
            ? "Approve each angle that matches the real product, or regenerate the ones that don't. Every other image is built only from the angles you approve."
            : "Nothing is generated until you continue. Pick the photos that show the real product, check the size, and answer two quick questions."}
        </p>
      </header>

      {!inAngles && (
        <>
          <div className="flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <span className="font-ui-label text-ui-label text-text-primary">
                Photos that show the real product ({selected.length} selected)
              </span>
              <span className="flex gap-xs">
                <button type="button" className="text-[12px] text-primary underline" onClick={() => { touched.current = true; setSelected(allPhotos); }}>Select all</button>
                <button type="button" className="text-[12px] text-text-muted underline" onClick={() => { touched.current = true; setSelected([]); }}>None</button>
                <button
                  type="button"
                  disabled={busy === "upload"}
                  className="inline-flex items-center gap-xs rounded-full border border-border/60 px-sm py-1 text-[12px] hover:bg-surface-variant disabled:opacity-50"
                  onClick={() => fileRef.current?.click()}
                >
                  <Icon name="upload" size={14} /> {busy === "upload" ? "Uploading…" : "Upload a photo"}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }}
                />
              </span>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-6 gap-xs">
              {allPhotos.map((u, i) => {
                const on = selected.includes(u);
                return (
                  <button
                    type="button"
                    key={`${u}-${i}`}
                    onClick={() => toggle(u)}
                    className={"relative rounded-lg overflow-hidden border-2 " + (on ? "border-primary" : "border-border/40 opacity-60")}
                    aria-pressed={on}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt="source" className="w-full aspect-square object-cover bg-surface-variant" />
                    {marketing.includes(u) && (
                      <span className="absolute bottom-1 left-1 rounded bg-black/60 text-white text-[10px] px-1">ad / collage</span>
                    )}
                    {on && (
                      <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-primary text-on-primary flex items-center justify-center">
                        <Icon name="check" size={14} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {allPhotos.length === 0 && (
              <p className="text-ui-label text-text-muted">No photos were found. Upload at least one.</p>
            )}
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-ui-label text-ui-label text-text-primary">
              Real size {sizingMissing && <span className="text-error">(not found, please add it so scale is right)</span>}
            </span>
            <div className="grid grid-cols-3 gap-sm">
              {(["length", "width", "height"] as const).map((k) => (
                <input
                  key={k}
                  value={size[k]}
                  onChange={(e) => setSize((s) => ({ ...s, [k]: e.target.value }))}
                  placeholder={`${k[0].toUpperCase()}${k.slice(1)} e.g. 20 cm`}
                  className="rounded-xl border border-border/60 bg-warm-white px-sm py-2 text-ui-label"
                />
              ))}
            </div>
            {warnings.length > 0 && (
              <div className="flex flex-col gap-xs rounded-xl border border-error/40 bg-error/5 px-sm py-2">
                {warnings.map((w) => (
                  <p key={w} className="text-ui-label text-error">{w}</p>
                ))}
                <label className="flex items-center gap-xs text-ui-label text-text-primary">
                  <input type="checkbox" checked={sizeChecked} onChange={(e) => setSizeChecked(e.target.checked)} />
                  I have checked: this is the product&apos;s real size
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-ui-label text-ui-label text-text-primary">Product name in English</span>
            <input
              value={productName}
              onChange={(e) => { touched.current = true; setProductName(e.target.value); }}
              placeholder="e.g. U-shaped pregnancy pillow"
              className="rounded-xl border border-border/60 bg-warm-white px-sm py-2 text-ui-label"
            />
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-ui-label text-ui-label text-text-primary">
              Colour you are selling {colourOptions.length > 1 && <span className="text-text-muted">(the listing has {colourOptions.length})</span>}
            </span>
            {colourOptions.length > 0 && (
              <div className="flex flex-wrap gap-xs">
                {colourOptions.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => { touched.current = true; setColour(colour === c ? "" : c); }}
                    className={
                      "rounded-full border px-sm py-1 text-ui-label transition-colors " +
                      (colour === c ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-text-muted")
                    }
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
            <input
              value={colour}
              onChange={(e) => { touched.current = true; setColour(e.target.value); }}
              placeholder="e.g. grey (leave empty to copy the photos)"
              className="rounded-xl border border-border/60 bg-warm-white px-sm py-2 text-ui-label"
            />
          </div>

          <div className="flex flex-col gap-sm">
            <YesNo label="Is it worn or applied on the body?" value={worn} set={setWorn} />
            <YesNo label="Does using it need hands (held, pressed, squeezed)?" value={hands} set={setHands} />
            <textarea
              value={usage}
              onChange={(e) => setUsage(e.target.value)}
              rows={2}
              placeholder="Optional: how it is really used, in your own words. This overrides the yes/no answers."
              className="rounded-xl border border-border/60 bg-warm-white px-sm py-2 text-ui-label"
            />
          </div>

          <div className="flex flex-col gap-xs">
            {(() => {
              const total = factWords + (notes.match(/[A-Za-z]{3,}/g) ?? []).length;
              const thin = total < minWords;
              return (
                <>
                  <span className="font-ui-label text-ui-label text-text-primary">
                    Describe the product in your own words{" "}
                    <span className={thin ? "text-error" : "text-text-muted"}>
                      {thin
                        ? `(the listing has too little English to write accurate page copy: add a sentence or two, ${total}/${minWords} words)`
                        : "(optional)"}
                    </span>
                  </span>
                  <textarea
                    value={notes}
                    onChange={(e) => { touched.current = true; setNotes(e.target.value); }}
                    rows={3}
                    placeholder="e.g. A 7-day pill organiser with 4 compartments per day (morning, noon, night, backup). Clear lids, fits in a bag."
                    className="rounded-xl border border-border/60 bg-warm-white px-sm py-2 text-ui-label"
                  />
                </>
              );
            })()}
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-ui-label text-ui-label text-text-primary">Angles to create</span>
            <div className="flex flex-wrap gap-xs">
              {ANGLE_SHOT_IDS.map((a) => (
                <button
                  type="button"
                  key={a}
                  onClick={() => toggleAngle(a)}
                  aria-pressed={angles.includes(a)}
                  className={
                    "rounded-full border px-md py-1 text-[13px] " +
                    (angles.includes(a) ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-text-muted")
                  }
                >
                  {ANGLE_LABEL[a]}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {err && <p className="rounded-xl px-md py-sm text-on-error-container bg-error-container/40 text-ui-label">{err}</p>}

      <div className="flex items-center gap-md flex-wrap">
        {!inAngles && sizingMissing && (
          <span className="text-ui-label text-error">Add the real size above first: it is needed to draw the product at the right scale.</span>
        )}
        {!inAngles && !sizingMissing && sizeBlocked && (
          <span className="text-ui-label text-error">Check the size warning above, fix the numbers or tick the box.</span>
        )}
        {!inAngles ? (
          <Button
            disabled={busy !== null || selected.length === 0 || angles.length === 0 || sizeBlocked}
            onClick={async () => {
              const saved = await call("save", saveBody());
              if (saved) await call("angles");
            }}
          >
            <Icon name="auto_awesome" size={16} /> {busy ? "Working…" : "Create angles"}
          </Button>
        ) : (
          <>
            {props.angleDone === 0 && props.angleActive === 0 ? (
              <Button
                disabled={busy !== null}
                onClick={() => call("angles")}
              >
                <Icon name="auto_awesome" size={16} /> {busy === "angles" ? "Starting angle generation…" : "Generate product angles"}
              </Button>
            ) : (
              <Button
                disabled={busy !== null || props.angleApproved === 0 || (warnings.length > 0 && !intake.sizeConfirmed)}
                onClick={() => call("approve")}
              >
                <Icon name="check_circle" size={16} /> {busy === "approve" ? "Starting…" : `Approve & generate everything (${props.angleApproved} approved)`}
              </Button>
            )}
            {warnings.length > 0 && !intake.sizeConfirmed && (
              <span className="text-ui-label text-error">
                The size needs checking before everything is generated: {warnings[0]} Go back to product setup to fix or confirm it.
              </span>
            )}
            <span className="text-ui-label text-text-muted">
              {props.angleActive > 0
                ? `${props.angleActive} angle${props.angleActive > 1 ? "s" : ""} still generating…`
                : props.angleDone === 0
                  ? "Click 'Generate product angles' to create the base views."
                  : "Approve the good ones below, regenerate any that are off."}
            </span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => call("setup")}
              className="text-[12px] text-text-muted hover:text-text-primary underline ml-auto transition-colors"
            >
              ← Back to product setup
            </button>
          </>
        )}
      </div>
    </section>
  );
}
