"use client";

import { use, useEffect, useMemo, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Label } from "@/components/ui";
import type { HubGenJob } from "@/app/api/hub/jobs/route";
import type { HubProduct } from "@/app/api/hub/products/route";
import type { HubProductDetail } from "@/app/api/hub/products/[id]/route";
// This page counts and renders the shots that actually generate, so it uses
// ACTIVE_SHOTS (SHOTS minus paused ones, e.g. the paused UGC video). Aliased to
// SHOTS so every count/grid reference below reflects the active set, a paused
// shot must not count against "done" or show an orphan card.
import { ACTIVE_SHOTS as SHOTS, SHOT_GROUPS, type ShotSpec } from "@/lib/hub/shots";
import { HUB_STATUS_META, VIDEO_ASPECT_RATIOS, type HubStatus } from "@/lib/hub/constants";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { DotsLoader } from "@/components/ui/dots-loader";
import { Skeleton, ProductDetailSkeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select } from "@/components/ui/Select";
import { jobSlotKey, slotFor, variantsForShot } from "@/lib/hub/slots";
import SetupPanel from "@/components/hub/SetupPanel";
import { thumbUrl } from "@/lib/hub/thumb";
import type { Intake } from "@/lib/hub/intake";

/**
 * Latest job (highest version) per SLOT.
 *
 * Keyed by slot rather than by shot id, because one shot can fill several of
 * the spec's 24 slots: human_hands produces hands-pink, hands-blue and
 * hands-lilac, which differ only by colour variant. Keying on the shot id would
 * show one card where there are three images.
 */
function latestByShot(jobs: HubGenJob[]): Map<string, HubGenJob> {
  const m = new Map<string, HubGenJob>();
  for (const j of jobs) {
    const key = jobSlotKey(j);
    const prev = m.get(key);
    if (
      !prev ||
      j.version > prev.version ||
      (j.version === prev.version && j.created_at > prev.created_at)
    ) {
      m.set(key, j);
    }
  }
  return m;
}

/**
 * One entry per SLOT the product should end up with, in spec order.
 *
 * The grid renders this rather than the shot catalogue, so a shot that fills
 * three slots shows three cards and the "done" count is out of 24 rather than
 * out of the number of recipes.
 */
type SlotCard = { key: string; shot: ShotSpec; variant: string | null; label: string; nn: number };

function slotCards(shots: ShotSpec[]): SlotCard[] {
  const cards: SlotCard[] = [];
  for (const shot of shots) {
    for (const variant of variantsForShot(shot.id)) {
      const slot = slotFor(shot.id, variant);
      cards.push({
        key: jobSlotKey({ module: shot.id, colour_variant: variant }),
        shot,
        variant,
        // Prefer the spec's slot name: it is what the filename, the gallery
        // position and the client's own document all call this image.
        label: slot ? slot.slot.replace(/-/g, " ") : shot.label,
        nn: slot?.nn ?? 99,
      });
    }
  }
  return cards.sort((a, b) => a.nn - b.nn);
}

async function downloadImage(url: string, filename: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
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

function extOf(url: string) {
  return url.split(".").pop()?.split("?")[0] || "png";
}

export default function HubProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const router = useRouter();

  const productQ = useQuery<HubProductDetail | null>({
    queryKey: ["hub-product-detail", id],
    queryFn: async () => {
      const res = await fetch(`/api/hub/products/${id}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body.product as HubProductDetail;
    },
    initialData: () => {
      const cachedList = qc.getQueryData<{ products: HubProduct[] }>(["hub-products"])?.products;
      const found = cachedList?.find((p) => p.id === id);
      if (!found) return undefined;
      return {
        ...found,
        jobs: [],
        copy: null,
        attributes: {},
      } as unknown as HubProductDetail;
    },
    initialDataUpdatedAt: () => qc.getQueryState(["hub-products"])?.dataUpdatedAt,
  });

  const jobsQ = useQuery<{ jobs: HubGenJob[] }>({
    queryKey: ["hub-jobs", id],
    queryFn: async () => {
      const res = await fetch(`/api/hub/jobs?productId=${id}&latest=1`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body as { jobs: HubGenJob[] };
    },
    refetchInterval: (q) => {
      const jobs = q.state.data?.jobs ?? [];
      return jobs.some(
        (j) => j.status === "queued" || j.status === "generating"
      )
        ? 4000
        : 20000;
    },
  });

  const jobs = jobsQ.data?.jobs ?? [];
  const byShot = useMemo(() => latestByShot(jobs), [jobs]);
  // One card per SLOT (24 of them), not per recipe, human_hands fills three.
  const cards = useMemo(() => slotCards(SHOTS), []);
  const product = productQ.data;
  const supplier = product?.supplier;

  // Setup checkpoint: null = no checkpoint (legacy / finished product), otherwise the stage.
  const [intakeStage, setIntakeStage] = useState<Intake["stage"] | null>(null);
  const angleCards = cards.filter((c) => c.shot.group === "angles");
  const angleJobs = angleCards.map((c) => byShot.get(c.key)).filter((j): j is HubGenJob => !!j);
  const angleDone = angleJobs.filter((j) => j.status === "done").length;
  const angleApproved = angleJobs.filter((j) => j.status === "done" && j.approved).length;
  const angleActive = angleJobs.filter((j) => j.status === "queued" || j.status === "generating").length;

  const doneCount = cards.filter(
    (c) => byShot.get(c.key)?.status === "done"
  ).length;
  const activeCount = jobs.filter(
    (j) => j.status === "queued" || j.status === "generating"
  ).length;
  // Watchdog: a runner kick can be dropped (the server cuts long waits), which left a
  // regenerate sitting on "Queued" for up to an hour. If a job has been queued for over
  // 60s and nothing is generating, ask the server to re-kick the runner (at most once
  // per 90s). The server re-checks and the runner's atomic claim prevents double runs.
  const lastKickRef = useRef(0);
  useEffect(() => {
    const queued = jobs.filter((j) => j.status === "queued");
    if (!queued.length || jobs.some((j) => j.status === "generating")) return;
    const oldest = Math.min(...queued.map((j) => new Date(j.created_at).getTime()));
    const now = Date.now();
    if (now - oldest < 60_000 || now - lastKickRef.current < 90_000) return;
    lastKickRef.current = now;
    void post("/api/hub/jobs/kick", { productId: id }).catch(() => {});
  }, [jobs, id]);
  const approvableCount = [...byShot.values()].filter(
    (j) => j.status === "done" && !j.approved
  ).length;
  const shopifyUrl =
    product?.shopify_product_id && product?.shop_domain
      ? `https://${product.shop_domain}/admin/products/${product.shopify_product_id}`
      : null;

  async function post(url: string, body?: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const parsed = await res.json().catch(async () => {
      const text = await res.text().catch(() => "");
      if (!res.ok) throw new Error(text.slice(0, 200) || `HTTP ${res.status}`);
      return {};
    });
    if (!res.ok) throw new Error((parsed as { error?: string }).error || `HTTP ${res.status}`);
    return parsed;
  }

  async function deleteProduct() {
    setBusy("delete");
    try {
      const res = await fetch(`/api/hub/products/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      router.push("/dashboard/hub");
    } catch (e) {
      alert((e as Error).message);
      setBusy(null);
    }
  }

  async function generate(
    opts: { groups?: string[]; only?: string[]; script?: string; aspectRatio?: string },
    key: string
  ) {
    setBusy(key);
    try {
      await post("/api/hub/generate-standard", { productId: id, ...opts });
      await qc.invalidateQueries({ queryKey: ["hub-jobs", id] });
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runAction(fn: () => Promise<unknown>, key: string) {
    setBusy(key);
    try {
      await fn();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["hub-jobs", id] }),
        qc.invalidateQueries({ queryKey: ["hub-product-detail", id] }),
      ]);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function downloadBrief() {
    setBusy("brief");
    try {
      const res = await fetch(`/api/hub/products/${id}/brief`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      const blob = new Blob([body.brief ?? ""], { type: "text/plain" });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `${product?.sku ?? "product"}-designer-brief.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function downloadAll() {
    const items = cards
      .map((c) => ({ card: c, job: byShot.get(c.key) }))
      .filter((x): x is { card: SlotCard; job: HubGenJob } =>
        !!x.job && x.job.status === "done" && !!x.job.image_url
      );
    setBusy("download");
    let failed = 0;
    try {
      for (const { card, job } of items) {
        // Same {sku}_{NN}_{slot} convention the pipeline pushes under, so a
        // downloaded set matches what is on Shopify.
        const nn = String(card.nn).padStart(2, "0");
        try {
          await downloadImage(
            job.image_url!,
            `${product?.sku ?? "product"}_${nn}_${card.label.replace(/ /g, "-")}.${extOf(job.image_url!)}`
          );
        } catch {
          // One bad image must not silently abort the rest of the set.
          failed++;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
    } finally {
      setBusy(null);
    }
    if (failed) alert(`${failed} image(s) could not be downloaded. Try again, or download them individually.`);
  }

  // Source (supplier) photos come from hosts that send no CORS headers, so they are fetched by
  // the server and returned as attachments (see the source-image route).
  async function downloadSourceImages() {
    const n = supplier?.images?.length ?? 0;
    if (!n) return;
    setBusy("source-dl");
    try {
      for (let i = 0; i < n; i++) {
        const a = document.createElement("a");
        a.href = `/api/hub/products/${id}/source-image?i=${i}`;
        a.download = "";
        document.body.appendChild(a);
        a.click();
        a.remove();
        await new Promise((r) => setTimeout(r, 700));
      }
    } finally {
      setBusy(null);
    }
  }

  if (productQ.isLoading) {
    return <ProductDetailSkeleton />;
  }
  if (!product)
    return <div className="p-lg text-text-muted">Product not found.</div>;

  return (
    <div className="flex flex-col gap-lg">
      {/* Header */}
      <header className="flex flex-col gap-sm">
        <Link
          href="/dashboard/hub"
          className="inline-flex items-center gap-xs text-ui-label text-text-muted hover:text-primary transition-colors w-fit"
        >
          <Icon name="arrow_back" size={16} /> Product
        </Link>
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-md">
          <div>
            <h1 className="font-section-heading text-[1.6rem] sm:text-section-heading text-text-primary leading-tight">
              {product.title ?? "Untitled product"}
            </h1>
            <div className="flex flex-wrap items-center gap-sm mt-xs font-ui-label text-ui-label text-text-muted">
              {product.sku && (
                <span className="font-mono-data text-xs">
                  SKU {product.sku}
                </span>
              )}
              <DimensionsChip dimensions={supplier?.dimensions} />
              {!!supplier?.colours?.length && (
                <span>· {supplier.colours.length} colours</span>
              )}
              <StatusPill status={product.hub_status} />
            </div>
          </div>
          <div className="flex items-center gap-xs flex-shrink-0">
            {approvableCount > 0 && (
              <Button
                variant="secondary"
                onClick={() =>
                  runAction(async () => {
                    const r = (await post("/api/hub/jobs/approve-all", { productId: id })) as {
                      approved?: number;
                      held?: Array<{ shot?: string }>;
                    };
                    if (r.held?.length) {
                      alert(
                        `${r.approved ?? 0} approved. ${r.held.length} held by the quality check` +
                        ` (${r.held.map((h) => h.shot).filter(Boolean).join(", ")}).` +
                        ` Open a held shot and approve it individually to override, or regenerate it.`,
                      );
                    }
                    return r;
                  }, "approve-all")
                }
                disabled={busy === "approve-all"}
              >
                <Icon name="done_all" size={16} />
                {busy === "approve-all" ? "Approving…" : `Approve all (${approvableCount})`}
              </Button>
            )}
            {/* One clear next step */}
            <Link href={`/dashboard/hub/${id}/preview`}>
              <Button disabled={doneCount === 0}>
                Next: preview <Icon name="arrow_forward" size={16} />
              </Button>
            </Link>
            <div className="relative">
              <Button variant="secondary" onClick={() => setMoreOpen((v) => !v)}>
                <Icon name="more_horiz" size={18} /> More
              </Button>
              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMoreOpen(false)} />
                  <div className="absolute right-0 mt-xs z-20 w-56 rounded-2xl border border-border/50 bg-warm-white shadow-card p-xs flex flex-col">
                    {doneCount > 0 && (
                      <MenuItem
                        icon="photo_library"
                        label="Showcase lookbook"
                        onClick={() => { setMoreOpen(false); router.push(`/dashboard/hub/${id}/showcase`); }}
                      />
                    )}
                    <MenuItem
                      icon="download"
                      label={`Download all (${doneCount})`}
                      disabled={doneCount === 0}
                      onClick={() => { setMoreOpen(false); downloadAll(); }}
                    />
                    <MenuItem
                      icon="description"
                      label={busy === "brief" ? "Building…" : "Designer brief"}
                      onClick={() => { setMoreOpen(false); downloadBrief(); }}
                    />
                    <MenuItem
                      icon="refresh"
                      label={busy === "all" ? "Regenerating…" : "Regenerate all"}
                      onClick={() => { setMoreOpen(false); generate({}, "all"); }}
                    />
                    {product.shopify_product_id && (
                      <MenuItem
                        icon="sync"
                        label={busy === "resync" ? "Re-syncing…" : "Re-sync from Shopify"}
                        onClick={() => { setMoreOpen(false); runAction(() => post(`/api/hub/products/${id}/resync`), "resync"); }}
                      />
                    )}
                    {shopifyUrl && (
                      <MenuItem
                        icon="open_in_new"
                        label="Open in Shopify"
                        onClick={() => { setMoreOpen(false); window.open(shopifyUrl, "_blank"); }}
                      />
                    )}
                    {activeCount > 0 && (
                      <MenuItem
                        icon="stop_circle"
                        label={busy === "stop" ? "Stopping…" : `Stop generating (${activeCount})`}
                        onClick={() => { setMoreOpen(false); runAction(() => post(`/api/hub/products/${id}/stop`), "stop"); }}
                      />
                    )}
                    <div className="h-px bg-border/50 my-xs" />
                    <MenuItem
                      icon="delete"
                      label="Delete product"
                      danger
                      onClick={() => { setMoreOpen(false); setConfirmDelete(true); }}
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        <ConfirmDialog
          open={confirmDelete}
          title={`Delete ${product.title ?? "this product"}?`}
          description="This removes the product and all its generated images from the Hub and Airtable. Anything already pushed to Shopify stays on your store. This cannot be undone."
          confirmLabel="Delete product"
          tone="danger"
          busy={busy === "delete"}
          onClose={() => setConfirmDelete(false)}
          onConfirm={deleteProduct}
        />
        {/* progress */}
        <div className="flex items-center gap-sm">
          <div className="h-2 flex-1 rounded-full bg-surface-variant overflow-hidden">
            <div
              className="h-full bg-primary transition-all"
              style={{
                width: `${Math.round((doneCount / cards.length) * 100)}%`,
              }}
            />
          </div>
          <span className="font-ui-label text-ui-label text-text-muted whitespace-nowrap">
            {doneCount}/{cards.length} done
            {activeCount ? ` · ${activeCount} running` : ""}
          </span>
        </div>
      </header>

      {/* Image generation is refused by Google (no image quota / billing). Say so plainly: the
          cards below may still show OLD images, and new ones cannot be made until it is fixed. */}
      {[...byShot.values()].some((j) => j.status === "failed" && (j.error ?? "").startsWith("Image generation is blocked")) && (
        <div role="alert" className="rounded-2xl border border-error/40 bg-error-container/40 px-md py-sm text-text-primary">
          <p className="font-ui-label text-ui-label font-semibold">Image generation is blocked by Google</p>
          <p className="text-[13px] mt-xs">
            The Gemini key has no image quota (free tier, limit 0), so every new image is refused. Images you see
            below may be older ones. Enable billing on the Google project behind the Gemini key, then press Retry on
            the failed cards. Nothing is wrong with this product.
          </p>
        </div>
      )}

      {/* Where this product is in the pipeline. */}
      <PipelineStepper status={product.hub_status} />

      {/* Change detected in Shopify - resolve it (backend: /change). */}
      {/* WHAT IS HAPPENING, in one sentence. The page below offers dozens of
          controls; this line is the signpost that says which one matters right
          now. Same META text as the pills and Airtable, so the vocabulary can
          never fork. */}
      <div
        className={
          "rounded-2xl border px-lg py-md font-ui-label text-ui-label " +
          (product.hub_status === "generating" || product.hub_status === "live"
            ? "border-badge-running-bg bg-badge-running-bg/40 text-badge-running-text"
            : product.hub_status === "image_review"
              ? "border-primary/30 bg-primary/5 text-text-primary"
              : product.hub_status === "change_detected"
                ? "border-error/30 bg-error-container/30 text-on-error-container"
                : "border-border/40 bg-warm-white text-text-muted")
        }
      >
        {intakeStage === "setup"
          ? "Nothing is generated yet. Check the product below, then create its angles."
          : intakeStage === "angles" && product.hub_status !== "generating" && angleActive === 0
            ? "Angles are ready to review. Approve the ones that match the real product."
          : product.hub_status === "generating"
          ? `Creating images: ${doneCount} of ${cards.length} done so far. A few minutes each; you can leave this page and come back.`
          : product.hub_status === "image_review"
            ? `${doneCount === cards.length ? `All ${doneCount}` : `${doneCount} of ${cards.length}`} images are ready. Look through them below, message any shot you want changed, then press Approve all.`
            : HUB_STATUS_META[product.hub_status as HubStatus]?.description ?? ""}
      </div>

            {product.hub_status === "change_detected" && (
        <div className="rounded-2xl border border-badge-review-text/40 bg-badge-review-bg/40 px-lg py-md flex flex-col gap-sm">
          <div className="flex items-center gap-sm">
            <Icon name="sync_problem" size={20} className="text-badge-review-text" />
            <p className="font-section-heading text-base text-text-primary">
              This product changed in Shopify
            </p>
          </div>
          {product.change_summary.length > 0 && (
            <ul className="font-ui-label text-ui-label text-text-muted list-disc pl-lg">
              {product.change_summary.map((c, i) => (
                <li key={i}>
                  <span className="font-medium text-text-primary">{c.field}</span>
                  : {c.old || "-"} → {c.new || "-"}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-xs">
            <Button
              onClick={() =>
                runAction(
                  () => post(`/api/hub/products/${id}/change`, { action: "update_copy" }),
                  "chg-copy"
                )
              }
              disabled={busy === "chg-copy"}
            >
              {busy === "chg-copy" ? "Updating…" : "Update copy only"}
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                runAction(
                  () => post(`/api/hub/products/${id}/change`, { action: "regenerate" }),
                  "chg-regen"
                )
              }
              disabled={busy === "chg-regen"}
            >
              {busy === "chg-regen" ? "Queuing…" : "Regenerate images"}
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                runAction(
                  () => post(`/api/hub/products/${id}/change`, { action: "dismiss" }),
                  "chg-dismiss"
                )
              }
              disabled={busy === "chg-dismiss"}
            >
              {busy === "chg-dismiss" ? "Dismissing…" : "Dismiss"}
            </Button>
          </div>
        </div>
      )}

      {/* Finish line - one unmistakable final action once images exist. */}
      {doneCount > 0 && activeCount === 0 && (
        <div
          className={
            "rounded-2xl border px-lg py-md flex flex-col sm:flex-row sm:items-center gap-md " +
            (doneCount === cards.length
              ? "border-badge-ready-text/30 bg-badge-ready-bg/40"
              : "border-border/50 bg-warm-white")
          }
        >
          <span className="w-11 h-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center flex-shrink-0">
            <Icon name={doneCount === cards.length ? "check_circle" : "download"} size={24} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="font-section-heading text-base text-text-primary">
              {doneCount === cards.length
                ? "Your product set is ready"
                : `${doneCount} of ${cards.length} images ready`}
            </p>
            <p className="font-ui-label text-ui-label text-text-muted">
              {doneCount === cards.length
                ? "See the Shopify preview, then download, draft, or post it live."
                : "Download what's ready now, or generate the rest above."}
            </p>
          </div>
          {doneCount === cards.length ? (
            <Link href={`/dashboard/hub/${id}/preview`} className="flex-shrink-0">
              <Button>
                Next <Icon name="arrow_forward" size={16} />
              </Button>
            </Link>
          ) : (
            <Button onClick={downloadAll} className="flex-shrink-0">
              <Icon name="download" size={16} /> Download all ({doneCount})
            </Button>
          )}
        </div>
      )}

      {/* Source images */}
      {!!supplier?.images?.length && (
        <details className="rounded-2xl border border-border/40 bg-warm-white px-md py-sm">
          <summary className="cursor-pointer font-ui-label text-ui-label text-text-primary flex items-center justify-between gap-sm">
            <span>
              {supplier.images.length} source images ({supplier.imagesSource ?? "supplier"})
            </span>
            <button
              type="button"
              className="inline-flex items-center gap-xs rounded-full border border-border/60 px-sm py-1 text-[12px] hover:bg-surface-variant disabled:opacity-50"
              disabled={busy === "source-dl"}
              onClick={(e) => {
                // Inside <summary>: do not toggle the section when clicking the button.
                e.preventDefault();
                e.stopPropagation();
                void downloadSourceImages();
              }}
            >
              <Icon name="download" size={14} />
              {busy === "source-dl" ? "Downloading…" : `Download all (${supplier.images.length})`}
            </button>
          </summary>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-xs mt-sm">
            {supplier.images.map((src, idx) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`${src}-${idx}`}
                src={src}
                alt="source"
                className="w-full aspect-square object-cover rounded-lg border border-border/40 bg-surface-variant"
              />
            ))}
          </div>
        </details>
      )}

      <SetupPanel
        productId={id}
        photos={supplier?.images ?? []}
        found={{
          length_cm: supplier?.dimensions?.length_cm,
          width_cm: supplier?.dimensions?.width_cm,
          height_cm: supplier?.dimensions?.height_cm,
          weight_g: supplier?.dimensions?.weight_g,
          basis: supplier?.dimensions?.basis,
        }}
        angleDone={angleDone}
        angleApproved={angleApproved}
        angleActive={angleActive}
        onStage={setIntakeStage}
        onAfterAction={() => {
          void qc.invalidateQueries({ queryKey: ["hub-jobs", id] });
          void qc.invalidateQueries({ queryKey: ["hub-product-detail", id] });
        }}
      />

      <ManualVarsPanel productId={id} />
      <MemoryPanel productId={id} />

      {/* Groups */}
      {SHOT_GROUPS.filter((g) =>
        intakeStage === "setup" ? false : intakeStage === "angles" ? g.key === "angles" : true,
      ).map((g) => {
        const groupCards = cards.filter((c) => c.shot.group === g.key);
        return (
          <section key={g.key} className="flex flex-col gap-sm">
            <h2 className="font-section-heading text-lg text-text-primary">{g.label}</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-md">
              {groupCards.map((card) => (
                <ShotCard
                  key={card.key}
                  shot={card.shot}
                  slotLabel={card.label}
                  job={byShot.get(card.key)}
                  sku={product.sku}
                  runAction={runAction}
                  post={post}
                  onGenerate={(extra) =>
                    generate({ only: [card.shot.id], ...extra }, `s-${card.shot.id}`)
                  }
                  busyKey={busy}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  disabled,
  danger,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={
        "flex items-center gap-sm px-md py-2 rounded-xl text-left font-ui-label text-ui-label disabled:opacity-40 transition-colors " +
        (danger
          ? "text-error hover:bg-error-container/30"
          : "text-text-primary hover:bg-surface-variant/50")
      }
    >
      <Icon name={icon} size={17} className={danger ? "text-error" : "text-text-muted"} />
      {label}
    </button>
  );
}

/**
 * Size readout for the header. The generator turns scraped L×W×H into a hard
 * "render at this real size" instruction; when the scrape misses the size the
 * model invents the scale (mats came out looking like small cloths). Weight
 * alone does NOT count as size, surface a clear warning so the operator can
 * catch a size-less product BEFORE spending a generation on a wrong scale.
 */
function DimensionsChip({
  dimensions,
}: {
  dimensions?: { length_cm?: number; width_cm?: number; height_cm?: number; summary?: string } | null;
}) {
  const hasLwh =
    dimensions?.length_cm != null &&
    dimensions?.width_cm != null &&
    dimensions?.height_cm != null;

  if (hasLwh) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-surface-variant/50 px-2 py-0.5 text-xs text-text-muted"
        title="Real size, sent to the AI as a scale instruction"
      >
        <Icon name="straighten" size={13} className="text-text-muted" />
        {dimensions!.summary}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-badge-running-bg px-2 py-0.5 text-xs text-badge-running-text"
      title="No length x width x height scraped. The AI has no real size to honour and will guess the scale. Re-scrape or add the size before generating."
    >
      <Icon name="warning" size={13} className="text-badge-running-text" />
      No size scraped, AI will guess scale
    </span>
  );
}

type ManualVars = {
  lifestyle_usage_rules?: string;
  micro_focus_1?: string;
  micro_focus_2?: string;
  micro_focus_3?: string;
  accent_colour?: string;
  length?: string;
  width?: string;
  height?: string;
};

const MV_FIELDS: { key: keyof ManualVars; label: string; placeholder: string; big?: boolean }[] = [
  {
    key: "lifestyle_usage_rules",
    label: "Lifestyle usage rules",
    placeholder:
      "Exactly how it's worn/applied on the body, e.g. 'Electrode pads placed directly on the bare skin of the lower back; wires run to the unit clipped at the waistband; pads sit under lifted clothing against skin.'",
    big: true,
  },
  { key: "micro_focus_1", label: "Micro-focus 1 (detail #1)", placeholder: "e.g. LCD display and control buttons" },
  { key: "micro_focus_2", label: "Micro-focus 2 (detail #2)", placeholder: "e.g. electrode pad and cable connector port" },
  { key: "micro_focus_3", label: "Micro-focus 3 (detail #3)", placeholder: "e.g. branding label, grip edge, build texture" },
  { key: "accent_colour", label: "Brand accent colour (backgrounds)", placeholder: "e.g. soft sage green (#CAE8D4) - the exact brand hex for lifestyle/UGC backgrounds" },
  { key: "length", label: "Length (required if supplier listing has no measurements)", placeholder: "e.g. 63.5 cm - needed so images render the product at the correct scale" },
  { key: "width", label: "Width", placeholder: "e.g. 12 cm" },
  { key: "height", label: "Height", placeholder: "e.g. 8 cm" },
];

/** Manual per-product variables - the golds' "Manual per product" fields that
 *  steer UGC placement (usage rules) and the close-up shots (micro-focus). */
function ManualVarsPanel({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false);
  const [vars, setVars] = useState<ManualVars>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/hub/products/${productId}/manual-vars`)
      .then((r) => r.json())
      .then((b) => { if (b.manualVars) setVars(b.manualVars); })
      .catch(() => {});
  }, [productId]);

  const filled = MV_FIELDS.filter((f) => (vars[f.key] ?? "").trim()).length;

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/hub/products/${productId}/manual-vars`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(vars),
      });
      const b = await res.json();
      if (!res.ok) throw new Error(b.error || `HTTP ${res.status}`);
      setMsg("Saved - applies on the next generate/regenerate.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-border/40 bg-warm-white shadow-sm">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-sm px-lg py-md text-left"
      >
        <Icon name="tune" size={18} className="text-primary" />
        <span className="font-section-heading text-base text-text-primary">Per-product variables</span>
        {filled > 0 && (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-badge-ready-bg text-badge-ready-text">
            {filled} set
          </span>
        )}
        <span className="ml-auto text-text-muted">
          <Icon name={open ? "expand_less" : "expand_more"} size={20} />
        </span>
      </button>
      {open && (
        <div className="px-lg pb-lg flex flex-col gap-md">
          <p className="font-ui-label text-ui-label text-text-muted -mt-xs">
            Optional manual overrides. Usage rules fix how the product sits on the body in lifestyle/UGC
            shots (on skin, under clothing); micro-focus picks exactly what each close-up frames.
          </p>
          {MV_FIELDS.map((f) => (
            <div key={f.key} className="flex flex-col gap-xs">
              <Label htmlFor={`mv-${f.key}`}>{f.label}</Label>
              <textarea
                id={`mv-${f.key}`}
                value={vars[f.key] ?? ""}
                onChange={(e) => setVars((v) => ({ ...v, [f.key]: e.target.value }))}
                rows={f.big ? 3 : 2}
                placeholder={f.placeholder}
                className="w-full text-[13px] rounded-xl border border-border bg-surface-container-low p-2 leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          ))}
          <div className="flex items-center gap-md">
            <Button onClick={save} disabled={busy}>
              {busy ? "Saving…" : "Save variables"}
            </Button>
            {msg && <span className="font-ui-label text-ui-label text-primary">{msg}</span>}
          </div>
        </div>
      )}
    </section>
  );
}

function ShotCard({
  shot,
  slotLabel,
  job,
  sku,
  runAction,
  post,
  onGenerate,
  busyKey,
}: {
  shot: ShotSpec;
  /** The spec slot name this card represents, e.g. "hands pink". */
  slotLabel?: string;
  job?: HubGenJob;
  sku: string | null;
  runAction: (fn: () => Promise<unknown>, key: string) => Promise<void>;
  post: (url: string, body?: unknown) => Promise<unknown>;
  onGenerate: (extra?: { script?: string; aspectRatio?: string }) => void;
  busyKey: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [prompt, setPrompt] = useState(job?.prompt ?? "");
  const isVideo = shot.kind === "video";
  const [script, setScript] = useState(job?.script ?? "");
  const [aspect, setAspect] = useState<string>(job?.aspect_ratio ?? shot.aspectRatio ?? "9:16");
  const status = job?.status;

  return (
    <div className="rounded-2xl border border-border/40 bg-warm-white shadow-sm overflow-hidden flex flex-col">
      <div className="relative aspect-square bg-surface-variant flex items-center justify-center">
        {job?.image_url && status === "done" ? (
          shot.kind === "video" ? (
            <video
              src={job.image_url}
              controls
              className="w-full h-full object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumbUrl(job.image_url)}
              alt={slotLabel ?? shot.label}
              className="w-full h-full object-cover"
              loading="lazy"
              decoding="async"
              onError={(e) => {
                // No thumbnail for this image (older, or Drive): fall back to the full image once.
                const el = e.currentTarget;
                if (job.image_url && el.src !== job.image_url) el.src = job.image_url;
              }}
            />
          )
        ) : status === "queued" || status === "generating" ? (
          <DotsLoader
            label={status === "generating" ? "Generating…" : "Queued"}
          />
        ) : status === "failed" ? (
          <div className="flex flex-col items-center gap-xs text-on-error-container p-sm text-center">
            <Icon name="error" size={22} />
            <span className="text-[11px] leading-tight line-clamp-3">
              {job?.error ?? "Failed"}
            </span>
          </div>
        ) : status === "rejected" ? (
          <div className="flex flex-col items-center gap-xs text-text-muted p-sm text-center">
            <Icon name="cancel" size={22} />
            <span className="text-[11px]">Rejected - regenerate</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-xs text-text-muted">
            <Icon name="image" size={22} />
            <span className="text-[11px]">Not generated</span>
          </div>
        )}
        {job?.approved && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-badge-ready-bg text-badge-ready-text text-[10px] font-bold">
            <Icon name="check" size={11} /> Approved
          </span>
        )}
      </div>

      <div className="p-sm flex flex-col gap-xs">
        <div className="flex items-center justify-between">
          <span className="font-ui-label text-[12px] font-medium text-text-primary truncate">
            {slotLabel ?? shot.label}
          </span>
          <span className="flex items-center gap-1">
            {shot.needsText && (
              <Icon name="title" size={13} className="text-text-muted" />
            )}
            {shot.needsCharacter && (
              <Icon name="person" size={13} className="text-text-muted" />
            )}
          </span>
        </div>

        <div className="flex items-center gap-1 flex-wrap min-h-[28px]">
          {status === "done" && job?.image_url && (
            <>
              {!job.approved && (
                <IconBtn
                  title="Approve"
                  name="check_circle"
                  disabled={busyKey === `ap-${shot.id}`}
                  onClick={() => runAction(() => post(`/api/hub/jobs/${job.id}/approve`), `ap-${shot.id}`)}
                />
              )}
              {!job.approved && (
                <IconBtn
                  title="Reject (mark for regeneration)"
                  name="close"
                  disabled={busyKey === `rj-${shot.id}`}
                  onClick={() => runAction(() => post(`/api/hub/jobs/${job.id}/reject`), `rj-${shot.id}`)}
                />
              )}
              {/* The screen graded this image and flagged it. Surfacing the
                  verdict is the difference between approving a shot with
                  garbled text and catching it. */}
              {job?.qa && job.qa.pass === false && (
                <div className="w-full mb-xs rounded-lg bg-badge-review-bg/50 border border-warn/30 px-2 py-1.5">
                  <p className="text-[11px] font-medium text-badge-review-text flex items-center gap-1">
                    <Icon name="rule" size={13} aria-hidden="true" />
                    Needs a look, scored {job.qa.score}/10
                  </p>
                  {!!job.qa.problems?.length && (
                    <ul className="mt-0.5 list-disc pl-4 text-[10.5px] text-text-secondary space-y-0.5">
                      {job.qa.problems.slice(0, 2).map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <IconBtn
                title="Edit the prompt"
                name="edit"
                onClick={() => {
                  // The list no longer carries prompts (they made every poll heavy); load this one on demand.
                  if (!editing) {
                    void fetch(`/api/hub/jobs/${job.id}/prompt`)
                      .then((r) => (r.ok ? r.json() : null))
                      .then((b) => {
                        if (b) { setPrompt(b.prompt ?? ""); if (b.script) setScript(b.script); }
                      })
                      .catch(() => undefined);
                  }
                  setEditing((v) => !v);
                }}
              />
              <IconBtn
                title="Regenerate"
                name="refresh"
                disabled={busyKey === `rg-${shot.id}`}
                onClick={() => runAction(() => post(`/api/hub/jobs/${job.id}/regenerate`, {}), `rg-${shot.id}`)}
              />
            </>
          )}
          {status === "failed" && job && (
            <IconBtn
              title="Retry"
              name="refresh"
              disabled={busyKey === `rt-${shot.id}`}
              onClick={() =>
                runAction(
                  () => post(`/api/hub/jobs/${job.id}/retry`),
                  `rt-${shot.id}`
                )
              }
            />
          )}
          {!isVideo && (!job || status === "rejected") && (
            <button
              onClick={() => onGenerate()}
              disabled={busyKey === `s-${shot.id}`}
              className="text-[12px] text-primary hover:underline disabled:opacity-50"
            >
              {busyKey === `s-${shot.id}`
                ? "Queuing…"
                : status === "rejected"
                ? "Regenerate"
                : "Generate"}
            </button>
          )}
        </div>

        {isVideo && (
          <div className="flex flex-col gap-xs border-t border-border/30 pt-xs">
            <label className="text-[11px] font-medium text-text-muted">Script / talking points</label>
            <textarea
              value={script}
              onChange={(e) => setScript(e.target.value)}
              rows={3}
              placeholder="What the person says to camera, e.g. 'This heat belt is the only thing that gets me through a flare…'"
              className="w-full text-[11px] rounded-lg border border-border bg-surface-container-low p-2"
            />
            <label className="text-[11px] font-medium text-text-muted">Aspect ratio</label>
            <Select
              value={aspect}
              onValueChange={setAspect}
              size="sm"
              rounded="md"
              options={VIDEO_ASPECT_RATIOS}
              className="w-full"
            />
            <button
              onClick={() => onGenerate({ script, aspectRatio: aspect })}
              disabled={busyKey === `s-${shot.id}`}
              className="text-[12px] text-primary hover:underline self-start disabled:opacity-50"
            >
              {busyKey === `s-${shot.id}`
                ? "Queuing…"
                : job?.image_url
                ? "Regenerate video"
                : "Generate video"}
            </button>
          </div>
        )}

        {editing && job && (
          <div className="flex flex-col gap-sm">
            {/* Describe-a-change is the everyday path: it edits THIS image
                (image-to-image) and keeps the original as a previous version to
                compare against, instead of rolling a brand new render. */}
            {job.image_url && (
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor={`ed-${shot.id}`}
                  className="text-[11px] font-medium text-text-primary"
                >
                  Describe a change
                </label>
                <textarea
                  id={`ed-${shot.id}`}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  rows={2}
                  placeholder="e.g. make the background warmer, remove the sticker"
                  className="w-full text-[11px] rounded-lg border border-border bg-surface-container-low p-2"
                />
                <button
                  disabled={!instruction.trim() || busyKey === `ed-${shot.id}`}
                  onClick={() =>
                    runAction(async () => {
                      const r = (await post(`/api/hub/jobs/${job.id}/edit`, {
                        message: instruction.trim(),
                      })) as {
                        verdict?: { applied: boolean; unprompted_changes: boolean; identity_intact: boolean; feedback: string };
                        qaPass?: boolean | null;
                        memory?: { action: string; rule?: string };
                        attempts?: number;
                      };
                      setInstruction("");
                      setEditing(false);
                      const v = r.verdict;
                      const held = !v || !v.applied || v.unprompted_changes || !v.identity_intact || r.qaPass === false;
                      const memoryNote =
                        r.memory && (r.memory.action === "added" || r.memory.action === "updated")
                          ? ` Remembered for next time: "${r.memory.rule}".`
                          : "";
                      alert(
                        held
                          ? `Edit made but HELD by the check: ${v?.feedback ?? "could not be verified"}. It is saved as a new version - open it and approve it yourself if it looks right, or send another message.`
                          : `Edit applied and verified${r.attempts && r.attempts > 1 ? ` (took ${r.attempts} tries)` : ""}.${memoryNote}`,
                      );
                    }, `ed-${shot.id}`)
                  }
                  className="inline-flex items-center gap-1.5 self-start rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busyKey === `ed-${shot.id}` ? (
                    <>
                      <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      Applying…
                    </>
                  ) : (
                    <>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <line x1="22" y1="2" x2="11" y2="13" />
                        <polygon points="22 2 15 22 11 13 2 9 22 2" />
                      </svg>
                      Send &amp; apply
                    </>
                  )}
                </button>
                <p className="text-[10.5px] text-text-muted">
                  Takes about a minute: the change is made, then checked against the
                  original before you see it. The original is kept so you can compare.
                </p>
              </div>
            )}

            <details>
              <summary className="text-[11px] text-text-muted cursor-pointer">
                Edit the full prompt instead
              </summary>
              <div className="flex flex-col gap-xs mt-xs">
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={4}
                  className="w-full text-[11px] rounded-lg border border-border bg-surface-container-low p-2"
                />
                <button
                  onClick={() =>
                    runAction(async () => {
                      await post(`/api/hub/jobs/${job.id}/regenerate`, { prompt });
                      setEditing(false);
                    }, `rg-${shot.id}`)
                  }
                  className="text-[12px] text-primary hover:underline self-start"
                >
                  Regenerate from scratch with this prompt
                </button>
              </div>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}

function IconBtn({
  title,
  name,
  onClick,
  disabled,
}: {
  title: string;
  name: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-text-muted hover:text-primary hover:bg-surface-variant/50 transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <Icon name={name} size={15} aria-hidden="true" />
    </button>
  );
}

function StatusPill({ status }: { status: HubStatus }) {
  const meta = HUB_STATUS_META[status];
  return (
    <span className="inline-flex items-center px-sm py-0.5 rounded-full bg-surface-variant text-[11px] font-bold text-text-primary">
      {meta?.label ?? status}
    </span>
  );
}

/**
 * Pipeline stepper - shows exactly where this product is in the flow, so a
 * non-technical user always knows what's happening and what comes next.
 */
const PIPELINE_STAGES: Array<{ key: HubStatus[]; label: string; icon: string }> = [
  { key: ["draft", "live"], label: "Product found", icon: "inventory_2" },
  { key: ["generating"], label: "Creating images", icon: "auto_awesome" },
  { key: ["image_review"], label: "Review", icon: "visibility" },
  { key: ["approved"], label: "Approved", icon: "check_circle" },
  { key: ["completed"], label: "On Shopify", icon: "storefront" },
];

function PipelineStepper({ status }: { status: HubStatus }) {
  const current = Math.max(
    0,
    PIPELINE_STAGES.findIndex((s) => s.key.includes(status)),
  );
  const changed = status === "change_detected";
  return (
    <ol className="flex items-center gap-xs sm:gap-sm flex-wrap rounded-2xl border border-border/40 bg-warm-white px-md py-sm">
      {PIPELINE_STAGES.map((s, i) => {
        const done = !changed && i < current;
        const active = !changed && i === current;
        return (
          <li key={s.label} className="flex items-center gap-xs sm:gap-sm">
            <span
              className={
                "inline-flex items-center gap-1.5 px-sm py-1 rounded-full text-[11px] font-bold transition-colors " +
                (active
                  ? "bg-primary text-white"
                  : done
                    ? "bg-badge-ready-bg text-badge-ready-text"
                    : "bg-surface-variant text-text-muted")
              }
            >
              <Icon name={done ? "check" : s.icon} size={13} />
              {s.label}
            </span>
            {i < PIPELINE_STAGES.length - 1 && (
              <Icon name="chevron_right" size={14} className="text-text-muted/50" />
            )}
          </li>
        );
      })}
      {changed && (
        <li className="inline-flex items-center gap-1.5 px-sm py-1 rounded-full bg-badge-review-bg text-badge-review-text text-[11px] font-bold">
          <Icon name="sync_problem" size={13} /> Changed in Shopify - action needed below
        </li>
      )}
    </ol>
  );
}

type MemoryEntry = {
  id: string;
  rule: string;
  scope: "product" | "store";
  shot_id: string | null;
  source: string;
  created_at: string;
};

/** What the pipeline has learned from the client's edits. DES-110 / REQ-111.
 *  Every rule here is injected into future generations for its scope, so the
 *  client can SEE what will be applied and delete anything she no longer
 *  wants. A memory that changes silently is a memory nobody trusts. */
function MemoryPanel({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [newRule, setNewRule] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch(`/api/hub/memory?productId=${productId}`)
      .then((r) => r.json())
      .then((b) => setEntries([...(b.store ?? []), ...(b.product ?? [])]))
      .catch(() => {});
  }, [productId]);

  useEffect(() => { load(); }, [load]);

  async function addRule() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/hub/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, rule: newRule.trim() }),
      });
      const b = await res.json();
      if (!res.ok) throw new Error(b.error || `HTTP ${res.status}`);
      setNewRule("");
      setMsg(b.action === "updated" ? "Updated an existing rule." : "Remembered.");
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally { setBusy(false); }
  }

  async function forget(entryId: string) {
    setBusy(true);
    try {
      await fetch("/api/hub/memory", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, entryId }),
      });
      load();
    } finally { setBusy(false); }
  }

  return (
    <section className="rounded-2xl border border-border/40 bg-warm-white shadow-sm">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-sm px-lg py-md text-left"
      >
        <Icon name="psychology" size={18} className="text-primary" />
        <span className="font-section-heading text-base text-text-primary">What I have learned</span>
        {entries.length > 0 && (
          <span className="rounded-full bg-surface-variant/60 px-2 py-0.5 text-xs text-text-muted">
            {entries.length} rule{entries.length !== 1 ? "s" : ""}
          </span>
        )}
        <span className="ml-auto"><Icon name={open ? "expand_less" : "expand_more"} size={18} className="text-text-muted" /></span>
      </button>
      {open && (
        <div className="px-lg pb-lg flex flex-col gap-sm">
          <p className="text-[11px] text-text-muted">
            Corrections you have asked for, applied to every future image. Delete
            anything you no longer want.
          </p>
          {entries.length === 0 && (
            <p className="text-[11.5px] text-text-muted">
              Nothing yet. When you edit a shot and the change sticks, the lasting
              part is remembered here.
            </p>
          )}
          {entries.map((e) => (
            <div key={e.id} className="flex items-start gap-sm rounded-xl border border-border/40 bg-surface-container-low p-sm">
              <span className={`mt-0.5 rounded-full px-2 py-0.5 text-[10px] font-medium ${e.scope === "store" ? "bg-badge-running-bg text-badge-running-text" : "bg-surface-variant/60 text-text-muted"}`}>
                {e.scope === "store" ? "all products" : e.shot_id ? e.shot_id.replace(/_/g, " ") : "this product"}
              </span>
              <span className="flex-1 text-[12px] text-text-primary">{e.rule}</span>
              <button
                onClick={() => forget(e.id)}
                disabled={busy}
                title="Forget this rule"
                className="text-text-muted hover:text-error"
              >
                <Icon name="close" size={15} />
              </button>
            </div>
          ))}
          <div className="flex gap-sm">
            <input
              value={newRule}
              onChange={(e) => setNewRule(e.target.value)}
              placeholder="Add a rule by hand, e.g. backgrounds always warm cream"
              className="flex-1 text-[12px] rounded-lg border border-border bg-surface-container-low px-2 py-1.5"
            />
            <button
              onClick={addRule}
              disabled={busy || newRule.trim().length < 8}
              className="rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40"
            >
              Remember
            </button>
          </div>
          {msg && <p className="text-[11px] text-text-muted">{msg}</p>}
        </div>
      )}
    </section>
  );
}
