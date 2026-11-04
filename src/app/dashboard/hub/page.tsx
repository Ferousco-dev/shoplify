"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { HubProduct } from "@/app/api/hub/products/route";
import {
  HUB_STATUSES,
  HUB_STATUS_META,
  type HubStatus,
} from "@/lib/hub/constants";
import { Icon } from "@/components/ui/icon";
import ImportProgress from "@/components/hub/ImportProgress";
import { Input } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { AppleSpinner } from "@/components/ui/apple-spinner";
import { ProductGridSkeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyClipboard } from "@/components/brand/empty-clipboard";
import { ProductThumbnail } from "@/components/brand/product-thumbnail";
import { AnalyserCard } from "@/components/hub/AnalyserCard";
import { ChromaGrid, type ChromaItem } from "@/components/ui/ChromaGrid/ChromaGrid";
import { cn } from "@/lib/cn";

type StatusFilter = "all" | HubStatus;

const PILL_TONE: Record<HubStatus, string> = {
  draft: "bg-surface-variant text-text-muted",
  live: "bg-badge-running-bg text-badge-running-text",
  generating: "bg-badge-running-bg text-badge-running-text",
  image_review: "bg-primary-container text-on-primary-container",
  approved: "bg-badge-ready-bg text-badge-ready-text",
  completed: "bg-badge-ready-bg text-badge-ready-text",
  change_detected: "bg-error-container text-on-error-container",
};

function isAuthOrStoreError(err: unknown): boolean {
  if (!err) return false;
  const msg = (err as Error)?.message || String(err);
  return (
    msg.includes("Store record not found") ||
    msg.includes("Not connected") ||
    msg.includes("401") ||
    msg.includes("403") ||
    msg.includes("store") ||
    msg.includes("session")
  );
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export default function ContentHubPage() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [confirmTarget, setConfirmTarget] = useState<HubProduct | null>(null);
  const [analyserOpen, setAnalyserOpen] = useState(false);
  const qc = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/hub/products/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hub-products"] });
      setConfirmTarget(null);
    },
  });

  const query = useQuery<{ products: HubProduct[]; migrated: boolean }>({
    queryKey: ["hub-products"],
    queryFn: async () => {
      const res = await fetch("/api/hub/products");
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body as { products: HubProduct[]; migrated: boolean };
    },
    refetchInterval: (q) => {
      const data = q.state.data?.products ?? [];
      const active = data.some(
        (p) => p.hub_status === "generating" || p.hub_status === "live"
      );
      return active ? 5_000 : 30_000;
    },
  });

  const products = query.data?.products ?? [];

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of products) c[p.hub_status] = (c[p.hub_status] ?? 0) + 1;
    return c;
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (filter !== "all" && p.hub_status !== filter) return false;
      if (!q) return true;
      return `${p.sku ?? ""} ${p.title ?? ""}`.toLowerCase().includes(q);
    });
  }, [products, search, filter]);

  const chromaItems: ChromaItem[] = useMemo(() => {
    return filtered.map((p) => ({
      id: p.id,
      url: `/dashboard/hub/${p.id}`,
      image:
        p.hero_url ||
        "https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=800&q=80&auto=format&fit=crop",
      title: p.title ?? "Untitled product",
      subtitle: `${p.sku ? `SKU: ${p.sku} · ` : ""}${timeAgo(p.updated_at)}`,
      accent: "#1b4332",
      product: p,
    }));
  }, [filtered]);

  return (
    <div className="flex flex-col gap-lg">
      {/* A running import lives on the server, so it keeps going after the tab
          closes. Surfacing it here is what makes that visible on return. */}
      <ImportProgress />

      <header>
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-md mt-xs">
          <div>
            <h1 className="font-section-heading text-[1.75rem] sm:text-section-heading text-text-primary leading-tight">
              Products
            </h1>
            <p className="font-ui-label text-ui-label text-text-muted mt-xs max-w-xl">
              Every product you&rsquo;ve added. Open one to review and download its
              images, or add a new product from a supplier link.
            </p>
          </div>
          <div className="flex items-center gap-xs">
            <button
              type="button"
              onClick={() => setAnalyserOpen((v) => !v)}
              className="inline-flex items-center gap-xs h-10 px-lg rounded-full border border-border-strong text-text-primary font-ui-label text-ui-label font-medium hover:bg-surface-variant/40 transition w-fit"
            >
              <Icon name={analyserOpen ? "close" : "auto_fix_high"} size={16} />
              {analyserOpen ? "Close analyser" : "Upload & analyse image"}
            </button>
            <Link
              href="/dashboard/hub/new"
              className="inline-flex items-center gap-xs h-10 px-lg rounded-full bg-primary text-on-primary font-ui-label text-ui-label font-medium hover:opacity-90 transition-opacity w-fit"
            >
              <Icon name="add" size={16} />
              Add product
            </Link>
          </div>
        </div>
      </header>

      {analyserOpen && (
        <AnalyserCard
          compact
          onSaved={() => qc.invalidateQueries({ queryKey: ["hub-blocks"] })}
        />
      )}

      {query.data && query.data.migrated === false && (
        <div className="rounded-2xl border border-warn/30 bg-badge-running-bg/40 px-md py-sm flex items-start gap-sm">
          <Icon
            name="info"
            size={18}
            className="text-badge-running-text mt-0.5 flex-shrink-0"
          />
          <p className="font-ui-label text-ui-label text-text-primary">
            Hub database columns aren&apos;t live yet. Run the{" "}
            <code className="font-mono-data text-xs">
              20260703_hub_foundation.sql
            </code>{" "}
            migration to enable SKU and Hub Status. Showing derived statuses for
            now.
          </p>
        </div>
      )}

      {/* Search */}
      <div className="relative">
        <Icon
          name="search"
          size={18}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
        />
        <Input
          type="text"
          placeholder="Search by SKU or product name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-10 h-11"
        />
      </div>

      {/* Status filter chips. Only once there is something to filter, and only
          the statuses that actually occur: a first-time user used to meet
          eight zero-count chips of pipeline vocabulary before their first
          product existed. */}
      {products.length > 0 && (
        <div className="flex gap-xs flex-wrap">
          <FilterChip
            active={filter === "all"}
            onClick={() => setFilter("all")}
            label="All"
            count={products.length}
          />
          {HUB_STATUSES.filter((s) => (counts[s] ?? 0) > 0).map((s) => (
            <FilterChip
              key={s}
              active={filter === s}
              onClick={() => setFilter(s)}
              label={HUB_STATUS_META[s].label}
              count={counts[s] ?? 0}
            />
          ))}
        </div>
      )}

      {query.isLoading ? (
        <ProductGridSkeleton count={6} />
      ) : query.error && !isAuthOrStoreError(query.error) ? (
        <div className="rounded-2xl p-lg text-on-error-container bg-error-container/40">
          {(query.error as Error).message}
        </div>
      ) : (filtered.length === 0 || query.error) ? (
        <div className="rounded-3xl border border-border/40 bg-warm-white shadow-card p-xl flex flex-col items-center text-center gap-sm">
          <EmptyClipboard className="w-32 h-32" />
          <p className="font-section-heading text-base text-text-primary">
            {products.length ? "No products match" : "No products yet"}
          </p>
          <p className="font-ui-label text-ui-label text-text-muted max-w-sm">
            {products.length
              ? "Try a different SKU, name, or status filter."
              : "Paste a supplier link and everything else happens on its own: the photos, the copy, the Shopify draft."}
          </p>
          <Link href="/dashboard/hub/new">
            <Button>
              <Icon name="add" size={18} /> Add your first product
            </Button>
          </Link>
        </div>
      ) : (
        <ChromaGrid
          items={chromaItems}
          columns={3}
          minCardWidth={240}
          gap={18}
          cardRadius={22}
          aspectRatio="4 / 3"
          frame={false}
          theme="light"
          reveal="card"
          grayscale={0}
          dim={0}
          glow={0.15}
          borderGlow={0.3}
          renderTopRight={(item) => {
            const p = item.product as HubProduct;
            return (
              <button
                type="button"
                aria-label={`Delete ${p.title ?? "product"}`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setConfirmTarget(p);
                }}
                className="flex size-8 items-center justify-center rounded-full bg-white/95 backdrop-blur-md border border-black/[0.12] text-[#4d5952] hover:text-red-600 hover:border-red-300 hover:bg-white shadow-sm transition-all"
                title="Delete product"
              >
                <Icon name="delete" size={15} />
              </button>
            );
          }}
          renderBottom={(item) => {
            const p = item.product as HubProduct;
            return <StatusPill status={p.hub_status} />;
          }}
          onItemClick={(item) => {
            router.push(`/dashboard/hub/${item.id}`);
          }}
        />
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        title={confirmTarget ? `Delete ${confirmTarget.title ?? "this product"}?` : "Delete product?"}
        description="This removes the product and all its generated images from the Hub and Airtable. Anything already pushed to Shopify stays on your store. This cannot be undone."
        confirmLabel="Delete product"
        tone="danger"
        busy={deleteMutation.isPending}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() => { if (confirmTarget) deleteMutation.mutate(confirmTarget.id); }}
      />
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "px-md py-2 rounded-full font-ui-label text-ui-label transition-colors inline-flex items-center gap-xs",
        active
          ? "bg-primary text-on-primary shadow-sm"
          : "bg-warm-white text-text-muted border border-border hover:bg-surface-variant/40"
      )}
    >
      {label}
      <span className={cn("text-xs", active ? "opacity-90" : "opacity-60")}>
        {count}
      </span>
    </button>
  );
}

function StatusPill({ status }: { status: HubStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center px-sm py-1 rounded-full text-[12px] font-bold",
        PILL_TONE[status]
      )}
      title={HUB_STATUS_META[status].description}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70 mr-1.5" />
      {HUB_STATUS_META[status].label}
    </span>
  );
}
