"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Plus,
  ShoppingBag,
  Sparkles,
  ArrowRight,
  ChevronRight,
  Store,
  Database,
  CheckCircle2,
  Clock,
  Layers,
  Link2,
  ShieldCheck,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import type { HubProduct } from "@/app/api/hub/products/route";
import type { DashboardStats } from "@/app/api/stats/route";
import type { HubStatus } from "@/lib/hub/constants";
import { ProductThumbnail } from "@/components/brand/product-thumbnail";
import { Skeleton } from "@/components/ui/skeleton";
import { ICON } from "@/components/ui/iconProps";
import { cn } from "@/lib/cn";

type StatusMeta = {
  label: string;
  tone: "ready" | "running" | "error" | "sand" | "muted";
  action?: string;
  attention?: boolean;
  rank: number;
};

const STATUS: Record<string, StatusMeta> = {
  change_detected: { label: "Changes to review", tone: "error", action: "Review", attention: true, rank: 0 },
  image_review: { label: "Images ready", tone: "running", action: "Review", attention: true, rank: 1 },
  live: { label: "Ready to push", tone: "sand", action: "Review", rank: 2 },
  generating: { label: "Generating…", tone: "running", rank: 3 },
  approved: { label: "Approved", tone: "ready", action: "View", rank: 4 },
  completed: { label: "Live on Store", tone: "ready", action: "View", rank: 5 },
  draft: { label: "Draft intake", tone: "muted", action: "Configure", rank: 6 },
};

function meta(status: HubStatus | string): StatusMeta {
  return STATUS[status] ?? { label: String(status), tone: "muted", rank: 9 };
}

const todayFormatted = () => {
  const d = new Date();
  return d
    .toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", year: "numeric" })
    .toUpperCase();
};

export default function DashboardHome({
  shopName,
  shopDomain,
}: {
  shopName: string;
  shopDomain: string;
}) {
  const router = useRouter();
  const [quickUrl, setQuickUrl] = useState("");

  const productsQuery = useQuery<{ products: HubProduct[]; migrated: boolean }>({
    queryKey: ["hub-products"],
    queryFn: async () => {
      const res = await fetch("/api/hub/products");
      if (!res.ok) return { products: [], migrated: false };
      const body = await res.json().catch(() => ({}));
      return (body ?? { products: [], migrated: false }) as { products: HubProduct[]; migrated: boolean };
    },
  });

  const statsQuery = useQuery<DashboardStats>({
    queryKey: ["dashboard-stats"],
    queryFn: async () => {
      const res = await fetch("/api/stats");
      if (!res.ok) return { productsGenerated: 0, imagesCreated: 0, draftsPublished: 0 };
      const body = await res.json().catch(() => ({}));
      return (body ?? { productsGenerated: 0, imagesCreated: 0, draftsPublished: 0 }) as DashboardStats;
    },
  });

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    router.push(`/dashboard/hub/new?url=${encodeURIComponent(quickUrl.trim())}`);
  };

  const products = (productsQuery.data?.products ?? [])
    .slice()
    .sort((a, b) => meta(a.hub_status).rank - meta(b.hub_status).rank);

  const needsAttention = products.filter((p) => meta(p.hub_status).attention);
  const readyToPush = products.filter((p) => p.hub_status === "live" || p.hub_status === "approved");
  const generatingCount = products.filter((p) => p.hub_status === "generating").length;
  const publishedCount = statsQuery.data?.draftsPublished ?? products.filter((p) => p.hub_status === "completed").length;
  const totalProducts = statsQuery.data?.productsGenerated ?? products.length;
  const totalImages = statsQuery.data?.imagesCreated ?? 0;

  const completionPct = totalProducts > 0 ? Math.round((publishedCount / totalProducts) * 100) : 0;

  return (
    <div className="flex flex-col gap-6 max-w-6xl mx-auto w-full pb-12">
      {/* ── 1. Masthead ── */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div>
          <p className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73]">
            TODAY &middot; {todayFormatted()}
          </p>
          <h1 className="mt-1 font-heading text-[1.85rem] sm:text-[2.25rem] font-extrabold tracking-tight text-[#1b4332] leading-[1.1]">
            <span className="block font-normal text-[#6f7a73] text-[1.2rem] sm:text-[1.35rem]">
              Where your studio stands,
            </span>
            <span className="block truncate">{shopName || shopDomain || "Alivio Studio"}.</span>
          </h1>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            href="/dashboard/hub"
            className="flex h-10 items-center gap-2 rounded-full border border-black/[0.08] bg-white px-4 text-[13.5px] font-medium text-[#3d4a43] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:bg-black/[0.04]"
          >
            <ShoppingBag size={16} strokeWidth={1.5} className="text-[#6f7a73]" />
            <span>Catalog</span>
          </Link>
          <Link
            href="/dashboard/hub/new"
            className="flex h-10 items-center gap-2 rounded-full bg-[#1b4332] px-4.5 text-[13.5px] font-semibold text-white shadow-sm transition-all hover:bg-[#1b4332]/90 hover:shadow"
          >
            <Plus size={16} strokeWidth={2} />
            <span>Add Product</span>
          </Link>
        </div>
      </header>

      {/* ── 2. Quick Intake Input Card ── */}
      <section className="rounded-[22px] border border-black/[0.06] bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
        <form onSubmit={handleQuickSubmit} className="flex flex-col sm:flex-row items-center gap-3">
          <div className="relative flex-1 w-full">
            <Link2
              size={17}
              strokeWidth={1.5}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6f7a73] pointer-events-none"
            />
            <input
              type="url"
              value={quickUrl}
              onChange={(e) => setQuickUrl(e.target.value)}
              placeholder="Paste a 1688, Amazon, or Taobao link to generate full image set..."
              className="h-11 w-full rounded-[14px] border border-black/[0.08] bg-[#fafaf8] pl-10 pr-4 text-[14px] text-[#1c2621] placeholder:text-[#6f7a73] focus:border-[#1b4332] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1b4332]/15 transition-all"
            />
          </div>
          <button
            type="submit"
            disabled={!quickUrl.trim()}
            className="flex h-11 w-full sm:w-auto items-center justify-center gap-2 rounded-[14px] bg-[#1b4332] px-5 text-[14px] font-semibold text-white transition-opacity disabled:opacity-40 disabled:pointer-events-none shrink-0"
          >
            <Sparkles size={16} strokeWidth={1.5} />
            <span>Generate Set</span>
          </button>
        </form>
      </section>

      {/* ── 3. Production Ledger Sheet (Hero) ── */}
      <section className="overflow-hidden rounded-[22px] border border-black/[0.06] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] divide-y divide-black/[0.06]">
        {/* Ledger Header & Big Figure */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 p-6 sm:p-8 bg-gradient-to-b from-[#fafaf8]/50 to-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex size-2 rounded-full bg-[#4a35f0] animate-pulse" />
              <h2 className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73]">
                Catalog Readiness Ledger
              </h2>
            </div>

            <div className="mt-3 flex items-baseline gap-3">
              <p className="font-heading text-[3.8rem] sm:text-[4.5rem] font-extrabold leading-none tracking-[-0.04em] text-[#1b4332]">
                {completionPct}%
              </p>
              <span className="text-[14px] font-medium text-[#6f7a73]">
                ready &middot; {publishedCount} of {totalProducts} live
              </span>
            </div>

            {/* Micro progress meter */}
            <div className="mt-4 h-2 w-full max-w-md rounded-full bg-black/[0.05] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#1b4332] transition-all duration-500 ease-out"
                style={{ width: `${Math.max(completionPct, 4)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Ruled Rows */}
        <div className="divide-y divide-black/[0.06]">
          {/* Row 1: Ready to Push */}
          <Link
            href="/dashboard/hub?status=ready"
            className="flex min-h-14 items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-black/[0.02]"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--brand-lavender)]/70 text-[var(--brand-indigo)] font-bold text-xs">
                {readyToPush.length}
              </span>
              <div className="min-w-0">
                <span className="block text-[14.5px] font-semibold text-[#1c2621]">
                  Approved & Ready to Push
                </span>
                <span className="block text-[12px] text-[#6f7a73]">
                  {readyToPush.length > 0
                    ? `${readyToPush.length} product${readyToPush.length > 1 ? "s" : ""} waiting for Shopify live push`
                    : "No products awaiting push"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#4a35f0] shrink-0">
              <span>View</span>
              <ChevronRight size={16} strokeWidth={1.5} className="text-[#6f7a73]" />
            </div>
          </Link>

          {/* Row 2: In Generation Queue */}
          <Link
            href="/dashboard/hub?status=generating"
            className="flex min-h-14 items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-black/[0.02]"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-black/[0.04] text-[#1c2621] font-bold text-xs">
                {generatingCount}
              </span>
              <div className="min-w-0">
                <span className="block text-[14.5px] font-semibold text-[#1c2621]">
                  Active In-Progress Generations
                </span>
                <span className="block text-[12px] text-[#6f7a73]">
                  {generatingCount > 0
                    ? `${generatingCount} product${generatingCount > 1 ? "s" : ""} rendering on AI engines`
                    : "Queue idle &mdash; zero background compute overhead"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#4a35f0] shrink-0">
              <span>Queue</span>
              <ChevronRight size={16} strokeWidth={1.5} className="text-[#6f7a73]" />
            </div>
          </Link>

          {/* Row 3: Live on Shopify */}
          <Link
            href="/dashboard/hub?status=completed"
            className="flex min-h-14 items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-black/[0.02]"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 font-bold text-xs">
                {publishedCount}
              </span>
              <div className="min-w-0">
                <span className="block text-[14.5px] font-semibold text-[#1c2621]">
                  Synchronized to Shopify Live
                </span>
                <span className="block text-[12px] text-[#6f7a73]">
                  CDN assets hosted on Cloudflare R2 with zero egress fees
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#4a35f0] shrink-0">
              <span>Manage</span>
              <ChevronRight size={16} strokeWidth={1.5} className="text-[#6f7a73]" />
            </div>
          </Link>
        </div>
      </section>

      {/* ── 4. Key Metrics Grid ── */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-[18px] border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#6f7a73]">Total Products</span>
            <ShoppingBag size={17} strokeWidth={1.5} className="text-[#6f7a73]" />
          </div>
          <p className="mt-2 font-heading text-2xl font-bold text-[#1b4332]">
            {statsQuery.isLoading ? "—" : totalProducts}
          </p>
          <span className="mt-1 block text-[11px] text-[#6f7a73]">in Content Hub</span>
        </div>

        <div className="rounded-[18px] border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#6f7a73]">Generated Assets</span>
            <Sparkles size={17} strokeWidth={1.5} className="text-[#6f7a73]" />
          </div>
          <p className="mt-2 font-heading text-2xl font-bold text-[#1b4332]">
            {statsQuery.isLoading ? "—" : totalImages}
          </p>
          <span className="mt-1 block text-[11px] text-[#6f7a73]">Cloudflare R2</span>
        </div>

        <div className="rounded-[18px] border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#6f7a73]">Live on Shopify</span>
            <Store size={17} strokeWidth={1.5} className="text-[#6f7a73]" />
          </div>
          <p className="mt-2 font-heading text-2xl font-bold text-[#1b4332]">
            {statsQuery.isLoading ? "—" : publishedCount}
          </p>
          <span className="mt-1 block text-[11px] text-[#6f7a73]">active storefront</span>
        </div>

        <div className="rounded-[18px] border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#6f7a73]">Infra Health</span>
            <Database size={17} strokeWidth={1.5} className="text-[#6f7a73]" />
          </div>
          <p className="mt-2 font-heading text-lg font-bold text-emerald-700 flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-emerald-500" />
            Neon + R2
          </p>
          <span className="mt-1 block text-[11px] text-[#6f7a73]">Zero egress active</span>
        </div>
      </section>

      {/* ── 5. Main Split: Recent Catalog & Needs Attention ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6">
        {/* Left Column: Recent Products */}
        <section className="flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73]">
              Recent Products
            </h2>
            <Link
              href="/dashboard/hub"
              className="text-[13px] font-semibold text-[#4a35f0] hover:underline flex items-center gap-1"
            >
              <span>View all ({products.length})</span>
              <ArrowRight size={14} />
            </Link>
          </div>

          <div className="overflow-hidden rounded-[20px] border border-black/[0.06] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] divide-y divide-black/[0.06]">
            {productsQuery.isLoading ? (
              <div className="divide-y divide-black/[0.06]">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3.5 px-5 py-3.5">
                    <Skeleton className="size-10 rounded-lg shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-1/3" />
                      <Skeleton className="h-3 w-1/5" />
                    </div>
                    <Skeleton className="h-5 w-16 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
            ) : products.length === 0 ? (
              <div className="p-10 text-center flex flex-col items-center gap-3">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-[#486646]/10 text-[#486646]">
                  <ShoppingBag size={24} strokeWidth={1.5} />
                </span>
                <p className="text-[15px] font-semibold text-[#1c2621]">No products added yet</p>
                <p className="text-[13px] text-[#6f7a73] max-w-sm">
                  Paste a 1688 or Amazon URL in the box above or click &ldquo;Add Product&rdquo; to launch your first studio generation.
                </p>
                <Link
                  href="/dashboard/hub/new"
                  className="mt-2 inline-flex h-9 items-center gap-2 rounded-full bg-[#1b4332] px-4 text-xs font-semibold text-white"
                >
                  <Plus size={15} />
                  <span>Add First Product</span>
                </Link>
              </div>
            ) : (
              products.slice(0, 6).map((p) => {
                const m = meta(p.hub_status);
                return (
                  <Link
                    key={p.id}
                    href={`/dashboard/hub/${p.id}`}
                    className="flex items-center gap-3.5 px-5 py-3.5 transition-colors hover:bg-black/[0.02]"
                  >
                    <ProductThumbnail src={p.hero_url} alt={p.title ?? "Product"} size="sm" />
                    <div className="flex-1 min-w-0">
                      <p className="truncate text-[14.5px] font-medium text-[#1c2621]">
                        {p.title ?? "Untitled product"}
                      </p>
                      <p className="truncate font-mono text-[11px] text-[#6f7a73]">
                        {p.sku ? `SKU: ${p.sku}` : "No SKU assigned"}
                      </p>
                    </div>

                    <span className="hidden sm:inline-flex items-center rounded-full bg-[var(--brand-lavender)]/60 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--brand-ink)] shrink-0">
                      {m.label}
                    </span>

                    <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#4a35f0] shrink-0">
                      <span>{m.action || "Open"}</span>
                      <ChevronRight size={16} strokeWidth={1.5} className="text-[#6f7a73]" />
                    </span>
                  </Link>
                );
              })
            )}
          </div>
        </section>

        {/* Right Column: Needs Attention & System Architecture */}
        <aside className="flex flex-col gap-6">
          {/* Needs Attention */}
          <div className="flex flex-col gap-3">
            <h2 className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73] px-1">
              Needs Operator Attention
            </h2>

            <div className="overflow-hidden rounded-[20px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
              {productsQuery.isLoading ? (
                <p className="text-[13px] text-[#6f7a73]">Checking queues...</p>
              ) : needsAttention.length > 0 ? (
                <ul className="flex flex-col divide-y divide-black/[0.06]">
                  {needsAttention.slice(0, 4).map((p) => (
                    <li key={p.id} className="py-2.5 first:pt-0 last:pb-0">
                      <Link
                        href={`/dashboard/hub/${p.id}`}
                        className="flex items-center justify-between gap-2 text-[13.5px] text-[#1c2621] hover:text-[#4a35f0] transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertCircle size={15} className="text-amber-600 shrink-0" />
                          <span className="truncate">{p.title || p.sku || "Product review"}</span>
                        </div>
                        <ChevronRight size={15} className="text-[#6f7a73] shrink-0" />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex items-start gap-3">
                  <CheckCircle2 size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[13.5px] font-medium text-[#1c2621]">All caught up</p>
                    <p className="text-[12px] text-[#6f7a73] mt-0.5">
                      No pending reviews or changes requiring manual intervention.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Connected Store Architecture Info */}
          <div className="flex flex-col gap-3">
            <h2 className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73] px-1">
              Store &amp; Environment
            </h2>

            <div className="rounded-[20px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#6f7a73]">Active Store</span>
                <span className="font-mono text-[12px] font-semibold text-[#1c2621] truncate max-w-[170px]">
                  {shopDomain || "Local Dev"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#6f7a73]">Storage Backend</span>
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  Cloudflare R2
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#6f7a73]">PostgreSQL</span>
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  Neon Serverless
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#6f7a73]">Data Retention</span>
                <span className="text-[12px] text-[#6f7a73]">7-day auto-prune</span>
              </div>

              <div className="mt-2 pt-3 border-t border-black/[0.06] flex items-center justify-between">
                <Link
                  href="/dashboard/settings"
                  className="text-[12.5px] font-semibold text-[#4a35f0] hover:underline flex items-center gap-1"
                >
                  <span>Settings &amp; Keys</span>
                  <ArrowRight size={13} />
                </Link>
                <Link
                  href="/dashboard/guide"
                  className="text-[12.5px] text-[#6f7a73] hover:text-[#1c2621]"
                >
                  Guide
                </Link>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
