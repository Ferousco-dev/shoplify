"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/components/ui/icon";
import type { HubGenJob } from "@/app/api/hub/jobs/route";
import type { HubProductDetail } from "@/app/api/hub/products/[id]/route";

/**
 * Client-facing showcase, the finished image set, presented like a lookbook
 * rather than a work queue. This is the "here is what we made" view: big
 * imagery, the brand's own palette as section colour, and a full-screen
 * lightbox. Read-only; editing lives on the product page.
 */

type Group = { key: string; label: string; tint: string; modules: string[] };

// The five delivered groups, each keyed to a brand pastel.
const GROUPS: Group[] = [
  { key: "angles", label: "The product", tint: "#CBE4E8", modules: ["angle_front", "angle_right", "angle_left", "angle_back"] },
  { key: "details", label: "Up close", tint: "#E5D2EE", modules: ["detail_1", "detail_2", "detail_3"] },
  { key: "people", label: "In real life", tint: "#FFC1D6", modules: ["human_founder", "human_hands", "human_flatlay", "human_reviews"] },
  { key: "features", label: "Why it helps", tint: "#CBE4E8", modules: ["feat_benefits", "feat_stats", "feat_statement"] },
  { key: "lifestyle", label: "At home", tint: "#E5D2EE", modules: ["life_4block", "life_3block", "life_ugc1", "life_ugc2", "video_ugc"] },
];

const SHOT_LABEL: Record<string, string> = {
  angle_front: "Front", angle_right: "Three-quarter", angle_left: "Side", angle_back: "Top-down",
  detail_1: "Detail I", detail_2: "Detail II", detail_3: "Detail III",
  human_founder: "Founder", human_hands: "In hand", human_flatlay: "Flat lay", human_reviews: "Reviews",
  feat_benefits: "Benefits", feat_stats: "Stats", feat_statement: "Statement",
  life_4block: "Lifestyle grid", life_3block: "Lifestyle trio", life_ugc1: "UGC I", life_ugc2: "UGC II",
  video_ugc: "UGC film",
};

type Shot = { module: string; label: string; url: string; isVideo: boolean };

export default function ShowcasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const productQ = useQuery<HubProductDetail>({
    queryKey: ["hub-product", id],
    queryFn: async () => {
      const res = await fetch(`/api/hub/products/${id}`);
      if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
      // The endpoint wraps the record as { product: {...} }.
      const body = await res.json();
      return (body.product ?? body) as HubProductDetail;
    },
  });

  const jobsQ = useQuery<{ jobs: HubGenJob[] }>({
    queryKey: ["hub-jobs", id],
    queryFn: async () => {
      const res = await fetch(`/api/hub/jobs?productId=${id}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: (q) => {
      const jobs = q.state.data?.jobs ?? [];
      const active = jobs.some((j) => j.status === "queued" || j.status === "generating");
      return active ? 12_000 : false;
    },
  });

  // Latest finished image per shot module.
  const byGroup = useMemo(() => {
    const jobs = jobsQ.data?.jobs ?? [];
    const latest = new Map<string, HubGenJob>();
    for (const j of jobs) {
      if (j.status !== "done" || !j.image_url) continue;
      const prev = latest.get(j.module);
      if (!prev || (j.version ?? 1) > (prev.version ?? 1)) latest.set(j.module, j);
    }
    return GROUPS.map((g) => ({
      ...g,
      shots: g.modules
        .map((m) => latest.get(m))
        .filter((j): j is HubGenJob => !!j)
        .map<Shot>((j) => ({
          module: j.module,
          label: SHOT_LABEL[j.module] ?? j.module,
          url: j.image_url!,
          isVideo: j.module === "video_ugc",
        })),
    })).filter((g) => g.shots.length > 0);
  }, [jobsQ.data]);

  const flatShots = useMemo(() => byGroup.flatMap((g) => g.shots), [byGroup]);
  const total = flatShots.length;
  const heroUrl = flatShots.find((s) => s.module === "angle_front")?.url ?? flatShots[0]?.url;

  const product = productQ.data;
  const sku = product?.sku ?? "";
  const supplier = product?.supplier as { dimensions?: { summary?: string } } | null | undefined;
  const dims = supplier?.dimensions?.summary ?? "";
  const generating = (jobsQ.data?.jobs ?? []).some((j) => j.status === "queued" || j.status === "generating");

  // Lightbox
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const close = useCallback(() => setOpenIndex(null), []);
  const step = useCallback(
    (d: number) => setOpenIndex((i) => (i === null ? i : (i + d + total) % total)),
    [total],
  );
  useEffect(() => {
    if (openIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [openIndex, close, step]);

  return (
    <div className="showcase flex flex-col gap-2xl -mt-md">
      {/* Hero */}
      <header className="showcase-hero relative overflow-hidden rounded-[2rem] px-lg sm:px-2xl py-2xl">
        <div className="showcase-wash" aria-hidden="true" />
        <div className="relative z-10 grid gap-xl lg:grid-cols-[1.1fr_0.9fr] items-center">
          <div className="flex flex-col gap-md">
            <Link
              href={`/dashboard/hub/${id}`}
              className="inline-flex items-center gap-xs self-start font-ui-label text-ui-label text-text-muted hover:text-primary transition-colors"
            >
              <Icon name="arrow_back" size={16} aria-hidden="true" /> Back to product
            </Link>
            <p className="font-ui-label text-[11.5px] uppercase tracking-[0.22em] text-primary/80">
              The finished set
            </p>
            <h1 className="showcase-title text-text-primary">
              {product?.title ?? "Your product"}
            </h1>
            <div className="flex flex-wrap items-center gap-x-lg gap-y-xs font-ui-label text-ui-label text-text-muted">
              {sku && (
                <span className="font-mono-data text-[12.5px]">SKU {sku}</span>
              )}
              {dims && <span>{dims}</span>}
              <span className="inline-flex items-center gap-xs">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-success" />
                {total} images {generating ? "· more landing" : "ready"}
              </span>
            </div>
          </div>

          {heroUrl && (
            <button
              type="button"
              onClick={() => setOpenIndex(0)}
              className="showcase-hero-frame group relative aspect-square w-full max-w-[26rem] justify-self-center lg:justify-self-end rounded-[1.5rem] overflow-hidden"
              aria-label="Open gallery"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={heroUrl} alt="" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
            </button>
          )}
        </div>
      </header>

      {/* Loading / empty */}
      {jobsQ.isLoading && (
        <p className="font-ui-label text-ui-label text-text-muted">Loading the set…</p>
      )}
      {!jobsQ.isLoading && total === 0 && (
        <div className="rounded-3xl border border-border/40 bg-warm-white p-2xl text-center">
          <p className="font-section-heading text-lg text-text-primary">Nothing to show yet</p>
          <p className="font-ui-label text-ui-label text-text-muted mt-xs">
            Images appear here as they finish generating.
          </p>
        </div>
      )}

      {/* Groups */}
      {byGroup.map((group, gi) => {
        // Running index across all shots, so the lightbox order matches reading order.
        const startIndex = byGroup.slice(0, gi).reduce((n, g) => n + g.shots.length, 0);
        return (
          <section key={group.key} className="flex flex-col gap-md">
            <div className="flex items-center gap-sm">
              <span className="inline-block w-8 h-1.5 rounded-full" style={{ background: group.tint }} aria-hidden="true" />
              <h2 className="font-section-heading text-xl text-text-primary">{group.label}</h2>
              <span className="font-mono-data text-[11.5px] text-text-muted mt-1">{group.shots.length}</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-sm sm:gap-md">
              {group.shots.map((shot, si) => {
                const index = startIndex + si;
                // Give the first shot of each group a wider, taller feature cell.
                const feature = si === 0;
                return (
                  <button
                    key={shot.module}
                    type="button"
                    onClick={() => setOpenIndex(index)}
                    className={
                      "showcase-cell group relative overflow-hidden rounded-2xl bg-surface-variant/40 " +
                      (feature ? "col-span-2 row-span-2 aspect-square md:aspect-auto" : "aspect-square")
                    }
                    style={{ ["--tint" as string]: group.tint }}
                    aria-label={`${group.label}, ${shot.label}`}
                  >
                    {shot.isVideo ? (
                      <video src={shot.url} muted loop playsInline className="w-full h-full object-cover" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={shot.url}
                        alt={shot.label}
                        loading="lazy"
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.05]"
                      />
                    )}
                    <span className="showcase-cap">
                      {shot.isVideo && <Icon name="play_circle" size={16} aria-hidden="true" />}
                      {shot.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      {/* Lightbox */}
      {openIndex !== null && flatShots[openIndex] && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-text-primary/85 backdrop-blur-sm p-md"
          onClick={close}
          role="dialog"
          aria-modal="true"
          aria-label="Image viewer"
        >
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-warm-white/15 text-warm-white hover:bg-warm-white/25 inline-flex items-center justify-center transition-colors"
          >
            <Icon name="close" size={24} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); step(-1); }}
            aria-label="Previous"
            className="absolute left-2 sm:left-6 w-11 h-11 rounded-full bg-warm-white/15 text-warm-white hover:bg-warm-white/25 inline-flex items-center justify-center transition-colors"
          >
            <Icon name="chevron_left" size={28} aria-hidden="true" />
          </button>

          <figure className="flex flex-col items-center gap-sm max-w-[92vw] max-h-[88vh]" onClick={(e) => e.stopPropagation()}>
            {flatShots[openIndex].isVideo ? (
              <video src={flatShots[openIndex].url} controls autoPlay loop className="max-w-full max-h-[80vh] rounded-xl" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={flatShots[openIndex].url} alt={flatShots[openIndex].label} className="max-w-full max-h-[80vh] rounded-xl object-contain shadow-2xl" />
            )}
            <figcaption className="font-ui-label text-ui-label text-warm-white/80">
              {flatShots[openIndex].label} · {openIndex + 1} of {total}
            </figcaption>
          </figure>

          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); step(1); }}
            aria-label="Next"
            className="absolute right-2 sm:right-6 w-11 h-11 rounded-full bg-warm-white/15 text-warm-white hover:bg-warm-white/25 inline-flex items-center justify-center transition-colors"
          >
            <Icon name="chevron_right" size={28} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
