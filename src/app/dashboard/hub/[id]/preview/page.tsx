"use client";

import { use, useMemo, useState } from "react";
import { thumbUrl } from "@/lib/hub/thumb";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { HubGenJob } from "@/app/api/hub/jobs/route";
import type { HubProductDetail } from "@/app/api/hub/products/[id]/route";
import { ALIVIO_SLOTS, jobSlotKey, slotFor } from "@/lib/hub/slots";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui";
import { DotsLoader } from "@/components/ui/dots-loader";

/**
 * The latest finished image per SLOT, in the spec's gallery order (01-24).
 *
 * Keyed by slot rather than by shot id, and ordered by slot number, so this
 * matches exactly what the push sends to Shopify, one shot can fill several
 * slots (human_hands produces hands-pink, hands-blue and hands-lilac), and
 * keying on the shot id would silently drop two of the three.
 */
function latestDone(jobs: HubGenJob[]): HubGenJob[] {
  const m = new Map<string, HubGenJob>();
  for (const j of jobs) {
    if (j.status !== "done" || !j.image_url) continue;
    const key = jobSlotKey(j);
    const prev = m.get(key);
    if (!prev || j.version > prev.version) m.set(key, j);
  }
  return ALIVIO_SLOTS.map((slot) =>
    m.get(jobSlotKey({ module: slot.shotId, colour_variant: slot.colourVariant ?? null })),
  ).filter((j): j is HubGenJob => !!j);
}

async function downloadImage(url: string, filename: string) {
  const res = await fetch(url);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export default function HubPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "warn"; text: string; link?: string } | null>(null);

  const productQ = useQuery<HubProductDetail | null>({
    queryKey: ["hub-product-detail", id],
    queryFn: async () => {
      const res = await fetch(`/api/hub/products/${id}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body.product as HubProductDetail;
    },
  });
  const jobsQ = useQuery<{ jobs: HubGenJob[] }>({
    queryKey: ["hub-jobs", id],
    queryFn: async () => {
      const res = await fetch(`/api/hub/jobs?productId=${id}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body as { jobs: HubGenJob[] };
    },
  });

  const product = productQ.data;
  const images = useMemo(() => latestDone(jobsQ.data?.jobs ?? []), [jobsQ.data?.jobs]);
  const stills = images.filter((j) => !j.image_url!.endsWith(".mp4"));
  const videos = images.filter((j) => j.image_url!.endsWith(".mp4"));
  const main = stills[Math.min(selected, Math.max(0, stills.length - 1))];
  const description = product?.supplier?.copy?.description ?? "";
  const price = product?.supplier?.copy && "price" in (product.supplier.copy as object)
    ? String((product.supplier.copy as { price?: string }).price ?? "")
    : "";

  async function pushTo(mode: "draft" | "publish") {
    setBusy(mode);
    setConfirmPublish(false);
    setResult(null);
    try {
      const res = await fetch(`/api/hub/products/${id}/push`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      const live = body.shopifyStatus === "ACTIVE";
      const heldNote =
        body.held > 0
          ? ` ${body.held} shot${body.held === 1 ? " was" : "s were"} held by the quality check and did not push - open them on the product page to approve individually or regenerate.`
          : "";
      setResult({
        tone: body.warning || body.held > 0 ? "warn" : "ok",
        text:
          (body.warning
            ? body.warning
            : live
              ? "Posted to Shopify - the product is LIVE."
              : "Saved to Shopify as a draft.") + heldNote,
      });
      await qc.invalidateQueries({ queryKey: ["hub-product-detail", id] });
    } catch (e) {
      setResult({ tone: "warn", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function downloadAll() {
    setBusy("download");
    try {
      for (const j of images) {
        // {sku}_{NN}_{slot}, the same names the push uses on Shopify and Drive.
        const slot = slotFor(j.module, j.colour_variant);
        const nn = String(slot?.nn ?? 99).padStart(2, "0");
        const ext = j.image_url!.split(".").pop()?.split("?")[0] || "png";
        await downloadImage(
          j.image_url!,
          `${product?.sku ?? "product"}_${nn}_${slot?.slot ?? j.module}.${ext}`,
        );
        await new Promise((r) => setTimeout(r, 350));
      }
    } finally {
      setBusy(null);
    }
  }

  if (productQ.isLoading || jobsQ.isLoading) {
    return (
      <div className="p-xl flex justify-center">
        <DotsLoader label="Building your preview…" />
      </div>
    );
  }
  if (!product) return <div className="p-lg text-text-muted">Product not found.</div>;

  const shopifyUrl =
    product.shopify_product_id && product.shop_domain
      ? `https://${product.shop_domain}/admin/products/${product.shopify_product_id}`
      : null;

  return (
    <div className="flex flex-col gap-lg">
      <header className="flex flex-col gap-sm">
        <Link
          href={`/dashboard/hub/${id}`}
          className="inline-flex items-center gap-xs text-ui-label text-text-muted hover:text-primary transition-colors w-fit"
        >
          <Icon name="arrow_back" size={16} /> Back to images
        </Link>
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-md">
          <h1 className="font-section-heading text-[1.5rem] text-text-primary leading-tight">
            Preview - how it will look on Shopify
          </h1>
          <div className="flex flex-wrap items-center gap-xs">
            <Button variant="secondary" onClick={downloadAll} disabled={busy !== null || images.length === 0}>
              <Icon name="download" size={16} />
              {busy === "download" ? "Downloading…" : `Download all (${images.length})`}
            </Button>
            <Button variant="secondary" onClick={() => pushTo("draft")} disabled={busy !== null}>
              <Icon name="edit_note" size={16} />
              {busy === "draft" ? "Saving draft…" : "Draft to Shopify"}
            </Button>
            <Button onClick={() => setConfirmPublish(true)} disabled={busy !== null}>
              <Icon name="rocket_launch" size={16} />
              {busy === "publish" ? "Posting…" : "Post to Shopify"}
            </Button>
          </div>
        </div>
        {confirmPublish && (
          <div className="rounded-2xl border border-badge-review-text/40 bg-badge-review-bg/40 px-lg py-md flex flex-col sm:flex-row sm:items-center gap-md">
            <div className="flex items-start gap-sm flex-1 min-w-0">
              <Icon name="warning" size={18} className="text-badge-review-text mt-0.5 flex-shrink-0" />
              <p className="font-ui-label text-ui-label text-text-primary">
                This makes <strong>{product?.title ?? "this product"}</strong> live on your public
                Shopify storefront right away. Use <strong>Draft to Shopify</strong> instead if you
                want to review it first.
              </p>
            </div>
            <div className="flex items-center gap-xs flex-shrink-0">
              <Button variant="secondary" onClick={() => setConfirmPublish(false)} disabled={busy !== null}>
                Cancel
              </Button>
              <Button onClick={() => pushTo("publish")} disabled={busy !== null}>
                <Icon name="rocket_launch" size={16} />
                {busy === "publish" ? "Posting…" : "Yes, post live"}
              </Button>
            </div>
          </div>
        )}
        {result && (
          <div
            className={
              "rounded-2xl border px-lg py-sm font-ui-label text-ui-label " +
              (result.tone === "ok"
                ? "border-badge-ready-text/30 bg-badge-ready-bg/40 text-text-primary"
                : "border-badge-review-text/40 bg-badge-review-bg/40 text-text-primary")
            }
          >
            {result.text}
            {shopifyUrl && (
              <>
                {" "}
                <a href={shopifyUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                  Open in Shopify
                </a>
              </>
            )}
          </div>
        )}
      </header>

      {/* Shopify-style PDP mock */}
      <div className="rounded-3xl border border-border/40 bg-white shadow-card p-lg md:p-xl">
        <div className="grid md:grid-cols-2 gap-xl">
          {/* Gallery */}
          <div className="flex flex-col gap-sm">
            <div className="aspect-square rounded-2xl border border-border/30 bg-surface-variant overflow-hidden">
              {main ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={main.image_url!} alt="preview" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-text-muted">No images yet</div>
              )}
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-8 gap-xs">
              {stills.map((j, i) => (
                <button
                  key={j.id}
                  onClick={() => setSelected(i)}
                  className={
                    "aspect-square rounded-lg overflow-hidden border transition-all " +
                    (i === selected ? "border-primary ring-2 ring-primary/30" : "border-border/40 hover:border-primary/50")
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumbUrl(j.image_url) ?? j.image_url!} alt={j.module} loading="lazy" decoding="async" onError={(e) => { const el = e.currentTarget; if (j.image_url && el.src !== j.image_url) el.src = j.image_url; }} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
            {videos.length > 0 && (
              <div className="flex flex-col gap-xs mt-sm">
                <span className="font-ui-label text-[12px] font-medium text-text-muted inline-flex items-center gap-1">
                  <Icon name="movie" size={14} /> UGC video
                </span>
                {videos.map((v) => (
                  <video
                    key={v.id}
                    src={v.image_url!}
                    controls
                    playsInline
                    className="w-full rounded-2xl border border-border/30 bg-black"
                  />
                ))}
              </div>
            )}
          </div>

          {/* Product info */}
          <div className="flex flex-col gap-md">
            <h2 className="font-section-heading text-[1.6rem] text-text-primary leading-tight">
              {product.title ?? "Untitled product"}
            </h2>
            <div className="flex items-center gap-sm">
              {price && <span className="text-xl font-bold text-text-primary">{price}</span>}
              <span className="inline-flex items-center px-sm py-0.5 rounded-full bg-badge-ready-bg text-badge-ready-text text-[11px] font-bold">
                {images.length} images ready
              </span>
              {product.sku && <span className="font-mono-data text-xs text-text-muted">SKU {product.sku}</span>}
            </div>
            <div className="h-px bg-border/40" />
            {description ? (
              <p className="font-ui-label text-[13px] leading-relaxed text-text-primary whitespace-pre-line line-clamp-[16]">
                {description}
              </p>
            ) : (
              <p className="font-ui-label text-ui-label text-text-muted">
                The full spoonie product copy (description, benefits, FAQ) is written for you , 
                review and edit it just below before you push.
              </p>
            )}
            <div className="mt-auto rounded-2xl bg-surface-variant/50 px-md py-sm font-ui-label text-[12px] text-text-muted">
              This is a preview. <strong className="text-text-primary">Draft to Shopify</strong> saves it in your store
              for review; <strong className="text-text-primary">Post to Shopify</strong> makes it live immediately.
            </div>
          </div>
        </div>
      </div>

      <ShopifyCopyPanel productId={id} />
    </div>
  );
}

/* ─── Shopify copy / SEO preview (editable) ──────────────────────────────── */

type CopyData = {
  title: string;
  copy: Record<string, unknown>;
  overrides: Record<string, string>;
  editable: string[];
  listing: {
    vendor: string;
    productType: string | null;
    tags: string[];
    status: string;
    seo: { title: string; description: string };
    descriptionHtml: string;
    handle: string;
    metafieldCount: number;
  } | null;
  claims?: {
    violations: Array<{
      field: string;
      severity: "block" | "warn";
      category: string;
      match: string;
      fix: string;
    }>;
    blocking: number;
  };
  ranges?: Array<{ field: string; kind: string; actual: number; min: number; max: number; message: string }>;
};

type CopyField = { key: string; label: string; big?: boolean; max?: number; hint?: string };

// Grouped so the panel reads like the listing itself rather than a flat form.
const COPY_GROUPS: { title: string; blurb: string; fields: CopyField[] }[] = [
  {
    title: "Search",
    blurb: "What Google and Shopify search show. Staying under the limits keeps it from being cut off.",
    fields: [
      { key: "seo_title", label: "SEO title", max: 60 },
      { key: "seo_description", label: "SEO description", big: true, max: 160 },
      // No "Image alt text". It was editable here and silently discarded: the
      // field is not in EDITABLE_COPY_FIELDS, it is a string[] rather than a
      // string (so the box always read empty), and nothing consumes it, the
      // alt text that ships is written per image at push time by
      // generateAltText. An edit box that saves nothing is worse than no box.
    ],
  },
  {
    title: "Top of the page",
    blurb: "The first thing a buyer reads.",
    fields: [
      { key: "title", label: "Product title" },
      { key: "product_subtitle", label: "Subtitle", max: 70 },
      { key: "hero_hook", label: "Hero hook", max: 90 },
      { key: "hero_description", label: "Hero description", big: true, max: 200 },
      { key: "what_it_is", label: "What it is", big: true },
      { key: "urgency_line", label: "Why now", max: 60 },
    ],
  },
  {
    title: "What it costs you",
    blurb: "The spoonie-specific facts nobody else puts on a product page.",
    fields: [
      // The spoon cost line. `max` was 50, which is shorter than the format can
      // physically be, so a correct line showed here as over-length. The field
      // is validated by FORMAT (hub/spoon-cost-format.ts), not by a character
      // cap, and the reviewer is told the shape instead.
      {
        key: "energy_cost",
        label: "Spoon cost",
        big: true,
        max: 110,
        hint: 'Two sentences: "Spoon cost {C}/10, spoons saved {S}/10." then a 65-70 character clause. Written after the benefits, from the benefits.',
      },
      { key: "setup_time", label: "Setup time", max: 45 },
      { key: "accessibility_notes", label: "Accessibility notes", big: true, max: 140 },
    ],
  },
  {
    title: "The four benefits",
    blurb: "These render as a grid, so the four must be similar lengths or it looks broken.",
    fields: [1, 2, 3, 4].flatMap((n) => [
      { key: `benefit${n}_title`, label: `Benefit ${n} title`, max: 24 },
      { key: `benefit${n}_body`, label: `Benefit ${n}`, big: true, max: 110 },
    ]),
  },
  {
    title: "Why it helps",
    blurb: "The case for the product, in the Alivio voice.",
    fields: [
      { key: "why_this_helps", label: "Why this helps", big: true, max: 450 },
      { key: "how_it_works", label: "How it works", big: true },
      { key: "how_to_use", label: "How to use it", big: true },
    ],
  },
  {
    title: "Reassurance",
    blurb: "What tips someone from interested to buying.",
    fields: [
      // No founder note and no spoonie-approved reason: both are human-only and
      // no longer generated. A person writes them, or the section hides.
      { key: "safety_note", label: "Safety note", big: true, hint: "Required for any device. Contraindications go here." },
    ],
  },
  {
    title: "FAQ",
    blurb: "Five questions, answered plainly.",
    fields: [1, 2, 3, 4, 5].flatMap((n) => [
      { key: `faq${n}_title`, label: `Question ${n}`, max: 55 },
      { key: `faq${n}_body`, label: `Answer ${n}`, big: true, max: 260 },
    ]),
  },
];

const COPY_FIELDS: CopyField[] = COPY_GROUPS.flatMap((g) => g.fields);

// Generated as lists/tables. Shown so nothing is invisible, but not editable
// here: an override is saved as a string, and writing one over an array would
// change its shape on the way to Shopify.
const READ_ONLY_SECTIONS: { key: string; label: string }[] = [
  { key: "use_cases", label: "Use cases" },
  { key: "what_spoonies_love", label: "What spoonies love" },
  // No "Spoonie approved": community proof is human-only and no longer generated.
  { key: "whats_included", label: "What's included" },
  { key: "vs_generic", label: "Compared with a generic one" },
  { key: "specs_table", label: "Specifications" },
];

/** Render any generated value, string, list, or list of objects, as readable lines. */
function readableLines(v: unknown): string[] {
  if (v == null) return [];
  if (typeof v === "string") return v.trim() ? [v.trim()] : [];
  if (Array.isArray(v)) {
    return v
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const o = item as Record<string, unknown>;
          const q = o.question ?? o.q ?? o.label ?? o.name ?? o.key;
          const a = o.answer ?? o.a ?? o.value ?? o.detail;
          if (q && a) return `${String(q)}, ${String(a)}`;
          return Object.values(o).filter(Boolean).map(String).join(", ");
        }
        return String(item);
      })
      .filter(Boolean);
  }
  if (typeof v === "object") {
    return Object.entries(v as Record<string, unknown>)
      .filter(([, val]) => val != null && String(val).trim())
      .map(([k, val]) => `${k.replace(/_/g, " ")}, ${String(val)}`);
  }
  return [String(v)];
}

function ShopifyCopyPanel({ productId }: { productId: string }) {
  const q = useQuery<CopyData>({
    queryKey: ["hub-copy", productId],
    queryFn: async () => {
      const res = await fetch(`/api/hub/products/${productId}/copy`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body as CopyData;
    },
  });
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const data = q.data;

  const base = (k: string): string => {
    if (k === "title") return data?.title ?? "";
    const v = data?.copy?.[k];
    return typeof v === "string" ? v : "";
  };
  const val = (k: string): string => edits[k] ?? data?.overrides?.[k] ?? base(k);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const overrides: Record<string, string> = {};
      for (const f of COPY_FIELDS) {
        const v = val(f.key);
        if (v.trim()) overrides[f.key] = v.trim();
      }
      const res = await fetch(`/api/hub/products/${productId}/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides }),
      });
      if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
      setMsg("Saved. These go to Shopify when you push.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-3xl border border-border/40 bg-white shadow-card p-lg md:p-xl flex flex-col gap-md">
      <div>
        <h2 className="font-section-heading text-lg text-text-primary">The words on your listing</h2>
        <p className="font-ui-label text-ui-label text-text-muted">
          This is the copy that posts to Shopify. Edit anything, then Save. It updates when you push.
        </p>
      </div>

      {q.isLoading ? (
        <p className="font-ui-label text-ui-label text-text-muted">Loading your copy…</p>
      ) : (
        <>
          {/* Google-style search preview */}
          <div className="rounded-2xl border border-border/40 bg-surface-variant/30 px-lg py-md">
            <p className="font-ui-label text-[11px] uppercase tracking-wider text-text-muted mb-xs">
              How it looks in search
            </p>
            <p className="text-[#1a0dab] text-[17px] leading-tight truncate">
              {val("seo_title") || val("title") || "Product title"}
            </p>
            <p className="text-[#006621] text-[12px]">yourstore.com › products</p>
            <p className="text-[13px] text-text-secondary leading-snug line-clamp-2">
              {val("seo_description") || val("hero_description") || "Product description…"}
            </p>
          </div>

          {/* Claim screen. Blocking findings stop the push, so the reviewer sees
              them here rather than discovering it when the push refuses. */}
          {!!data?.claims?.violations.length && (
            <div
              className={`rounded-2xl border px-lg py-md ${
                data.claims.blocking
                  ? "border-red-300 bg-red-50"
                  : "border-amber-300 bg-amber-50"
              }`}
            >
              <p className="font-ui-label text-ui-label text-text-primary mb-xs">
                {data.claims.blocking
                  ? `${data.claims.blocking} thing${data.claims.blocking === 1 ? "" : "s"} to fix before this can go to Shopify`
                  : "Worth a look before you push"}
              </p>
              <ul className="flex flex-col gap-xs">
                {data.claims.violations.map((v, i) => (
                  <li key={`${v.field}-${i}`} className="text-[13px] leading-snug text-text-secondary">
                    <span
                      className={`font-ui-label text-[11px] uppercase tracking-wider mr-xs ${
                        v.severity === "block" ? "text-red-700" : "text-amber-700"
                      }`}
                    >
                      {v.severity === "block" ? "must fix" : "check"}
                    </span>
                    <span className="text-text-primary">{v.field}</span>
                    {", "}
                    {v.fix}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Lengths and the benefit-grid balance rule. Advisory: these are
              quality problems, not legal ones, so they never block the push. */}
          {!!data?.ranges?.length && (
            <div className="rounded-2xl border border-border/40 bg-surface-variant/30 px-lg py-md">
              <p className="font-ui-label text-ui-label text-text-primary mb-xs">
                {data.ranges.length} length {data.ranges.length === 1 ? "issue" : "issues"}
              </p>
              <ul className="flex flex-col gap-xs">
                {data.ranges.map((r, i) => (
                  <li key={`${r.field}-${i}`} className="text-[13px] leading-snug text-text-secondary">
                    {r.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Editable fields, grouped like the listing */}
          {COPY_GROUPS.map((group) => (
            <section key={group.title} className="flex flex-col gap-sm">
              <div>
                <h3 className="font-section-heading text-base text-text-primary">{group.title}</h3>
                <p className="font-ui-label text-ui-label text-text-muted">{group.blurb}</p>
              </div>
              {group.fields.map((f) => {
                const v = val(f.key);
                const over = f.max ? v.length > f.max : false;
                return (
                  <div key={f.key} className="flex flex-col gap-xs">
                    <div className="flex items-center justify-between gap-sm">
                      <Label htmlFor={`c-${f.key}`}>{f.label}</Label>
                      {f.max && (
                        <span className={"text-[11px] " + (over ? "text-error" : "text-text-muted")}>
                          {v.length}/{f.max}
                          {over ? ", will be cut off" : ""}
                        </span>
                      )}
                    </div>
                    {f.big ? (
                      <textarea
                        id={`c-${f.key}`}
                        value={v}
                        onChange={(e) => setEdits((st) => ({ ...st, [f.key]: e.target.value }))}
                        rows={2}
                        className="w-full text-[13px] rounded-xl border border-border bg-warm-white p-2 leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                    ) : (
                      <Input
                        id={`c-${f.key}`}
                        value={v}
                        onChange={(e) => setEdits((st) => ({ ...st, [f.key]: e.target.value }))}
                      />
                    )}
                    {f.hint && (
                      <p className="font-ui-label text-[11.5px] text-text-muted">{f.hint}</p>
                    )}
                  </div>
                );
              })}
            </section>
          ))}

          {/* Everything else the generator wrote. Read-only here because these
              are lists/tables, see READ_ONLY_SECTIONS. */}
          {(() => {
            const sections = READ_ONLY_SECTIONS.map((sec) => ({
              ...sec,
              lines: readableLines(data?.copy?.[sec.key]),
            })).filter((sec) => sec.lines.length > 0);

            if (sections.length === 0) {
              return (
                <p className="rounded-xl bg-surface-variant/40 px-md py-sm font-ui-label text-ui-label text-text-muted">
                  The benefits, FAQ and specification sections haven&rsquo;t been written yet. They
                  generate with the product copy and will appear here once they do.
                </p>
              );
            }
            return (
              <div className="flex flex-col gap-md">
                <div>
                  <h3 className="font-section-heading text-base text-text-primary">
                    Also on the listing
                  </h3>
                  <p className="font-ui-label text-ui-label text-text-muted">
                    Written for you and pushed with everything else. Edit these in Airtable.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                  {sections.map((sec) => (
                    <div
                      key={sec.key}
                      className="rounded-2xl border border-border/40 bg-surface-variant/20 p-md"
                    >
                      <p className="font-ui-label text-ui-label font-medium text-text-primary mb-xs">
                        {sec.label}
                      </p>
                      <ul className="list-disc pl-5 text-[12.5px] text-text-secondary space-y-1">
                        {sec.lines.slice(0, 6).map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                      {sec.lines.length > 6 && (
                        <p className="font-ui-label text-[11.5px] text-text-muted mt-xs">
                          +{sec.lines.length - 6} more
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Exactly what gets created in Shopify, built from the same payload
              the push sends, so nothing is a surprise after publishing. */}
          {data?.listing && (
            <div className="flex flex-col gap-md">
              <div>
                <h3 className="font-section-heading text-base text-text-primary">
                  What gets created in Shopify
                </h3>
                <p className="font-ui-label text-ui-label text-text-muted">
                  The exact listing fields we send when you push.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                {[
                  ["Store URL", `/products/${data.listing.handle}`],
                  ["Vendor", data.listing.vendor],
                  ["Product type", data.listing.productType || "nil"],
                  ["Status on create", data.listing.status === "DRAFT" ? "Draft (not public yet)" : data.listing.status],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-border/40 bg-surface-variant/20 px-md py-sm">
                    <p className="font-ui-label text-[11px] uppercase tracking-wider text-text-muted">{k}</p>
                    <p className="font-ui-label text-[13px] text-text-primary break-words">{v}</p>
                  </div>
                ))}
              </div>

              <div>
                <p className="font-ui-label text-ui-label font-medium text-text-primary mb-xs">
                  Keywords &amp; tags{" "}
                  <span className="text-text-muted font-normal">
                    ({data.listing.tags.length}), how shoppers filter and find it
                  </span>
                </p>
                {data.listing.tags.length ? (
                  <div className="flex flex-wrap gap-xs">
                    {data.listing.tags.map((t) => (
                      <span
                        key={t}
                        className="rounded-full bg-primary/10 text-primary px-sm py-0.5 font-ui-label text-[12px]"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="font-ui-label text-ui-label text-text-muted">nil</p>
                )}
              </div>

              <div>
                <p className="font-ui-label text-ui-label font-medium text-text-primary mb-xs">
                  Product description, with its headings
                </p>
                <div
                  className="rounded-2xl border border-border/40 bg-white p-md text-[13px] leading-relaxed text-text-secondary
                             [&_h3]:font-section-heading [&_h3]:text-[15px] [&_h3]:text-text-primary [&_h3]:mt-md [&_h3]:mb-xs
                             [&_p]:mb-sm [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-sm [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-sm
                             [&_li]:mb-0.5 max-h-96 overflow-y-auto"
                  dangerouslySetInnerHTML={{ __html: data.listing.descriptionHtml }}
                />
                <p className="font-ui-label text-[11.5px] text-text-muted mt-xs">
                  Plus {data.listing.metafieldCount} structured fields (FAQ, specs, founder notes)
                  saved to the product for your theme to use.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-md">
            <Button onClick={save} disabled={busy}>
              {busy ? "Saving…" : "Save copy"}
            </Button>
            {msg && <span className="font-ui-label text-ui-label text-primary">{msg}</span>}
          </div>
        </>
      )}
    </div>
  );
}
