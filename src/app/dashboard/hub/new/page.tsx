"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Link2,
  ExternalLink,
  Globe,
  Sparkles,
  ChevronDown,
  ChevronUp,
  FileText,
  AlertCircle,
  Plus,
  Loader2,
} from "lucide-react";
import CsvImport from "@/components/hub/CsvImport";
import { cn } from "@/lib/cn";

function NewProductContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [url1688, setUrl1688] = useState("");
  const [urlAmazon, setUrlAmazon] = useState("");
  const [urlSupplier, setUrlSupplier] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual fallback mode
  const [manualOpen, setManualOpen] = useState(false);
  const [mName, setMName] = useState("");
  const [mLen, setMLen] = useState("");
  const [mWid, setMWid] = useState("");
  const [mHei, setMHei] = useState("");
  const [mNotes, setMNotes] = useState("");

  // Auto-detect and populate query param if passed from Home Quick Launcher
  useEffect(() => {
    const passedUrl = searchParams.get("url")?.trim();
    if (!passedUrl) return;

    if (passedUrl.includes("1688.com") || passedUrl.includes("taobao.com")) {
      setUrl1688(passedUrl);
    } else if (passedUrl.includes("amazon.") || passedUrl.includes("amzn.")) {
      setUrlAmazon(passedUrl);
    } else {
      setUrlSupplier(passedUrl);
    }
  }, [searchParams]);

  // Handle URL change with auto-routing between inputs if pasted into wrong box
  const handleLinkInput = (
    val: string,
    setter: (v: string) => void,
    field: "1688" | "amazon" | "supplier"
  ) => {
    const trimmed = val.trim();
    if (field !== "amazon" && (trimmed.includes("amazon.") || trimmed.includes("amzn."))) {
      setUrlAmazon(trimmed);
      return;
    }
    if (field !== "1688" && (trimmed.includes("1688.com") || trimmed.includes("taobao.com"))) {
      setUrl1688(trimmed);
      return;
    }
    setter(val);
  };

  async function start() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url1688, urlAmazon, urlSupplier, autoGenerate: false }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      router.push(`/dashboard/hub/${body.productId}`);
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  async function addByHand() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/products/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: mName,
          length: mLen,
          width: mWid,
          height: mHei,
          notes: mNotes,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      router.push(`/dashboard/hub/${body.productId}`);
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  const hasLink = Boolean(url1688.trim() || urlAmazon.trim() || urlSupplier.trim());

  return (
    <div className="flex flex-col gap-6 max-w-3xl mx-auto w-full pb-16">
      {/* ── 1. Header & Back Navigation ── */}
      <header className="flex flex-col gap-2 pt-1">
        <Link
          href="/dashboard/hub"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6f7a73] hover:text-[#1b4332] transition-colors self-start"
        >
          <ArrowLeft size={15} strokeWidth={1.5} />
          <span>Products Catalog</span>
        </Link>
        <div className="mt-1">
          <p className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73]">
            STUDIO INTAKE
          </p>
          <h1 className="mt-1 font-heading text-[1.85rem] sm:text-[2.25rem] font-extrabold tracking-tight text-[#1b4332] leading-tight">
            Add a Product
          </h1>
          <p className="text-[14px] text-[#6f7a73] max-w-xl mt-1 leading-relaxed">
            Paste supplier and retail links to ingest factory specifications, extracted product
            dimensions, and customer copy before launching automated image generation.
          </p>
        </div>
      </header>

      {/* ── 2. Primary Link Intake Sheet ── */}
      <div className="overflow-hidden rounded-[22px] border border-black/[0.06] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] p-6 sm:p-7 flex flex-col gap-5">
        <div>
          <h2 className="text-[15px] font-semibold text-[#1c2621]">
            Product Listing Links
          </h2>
          <p className="text-[12.5px] text-[#6f7a73] mt-0.5">
            At least one link is required. Providing both 1688 and Amazon produces the highest fidelity images.
          </p>
        </div>

        {/* 1688 Input */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="u1688" className="text-[13px] font-medium text-[#1c2621] flex items-center gap-1.5">
            <Link2 size={15} strokeWidth={1.5} className="text-[#6f7a73]" />
            <span>1688 / Taobao Supplier Link</span>
          </label>
          <div className="relative">
            <input
              id="u1688"
              type="url"
              placeholder="https://detail.1688.com/offer/938767523502.html"
              value={url1688}
              onChange={(e) => handleLinkInput(e.target.value, setUrl1688, "1688")}
              onKeyDown={(e) => e.key === "Enter" && hasLink && !loading && start()}
              className="h-11 w-full rounded-[12px] border border-black/[0.08] bg-[#fafaf8] px-3.5 text-[14px] text-[#1c2621] placeholder:text-[#6f7a73] focus:border-[#1b4332] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1b4332]/15 transition-all"
            />
          </div>
          <p className="text-[11.5px] text-[#6f7a73]">
            Factory reference page: extracts high-resolution clean product angles, physical dimensions, and variants.
          </p>
        </div>

        {/* Amazon Input */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="uamazon" className="text-[13px] font-medium text-[#1c2621] flex items-center gap-1.5">
            <ExternalLink size={15} strokeWidth={1.5} className="text-[#6f7a73]" />
            <span>Amazon Product Link</span>
          </label>
          <div className="relative">
            <input
              id="uamazon"
              type="url"
              placeholder="https://www.amazon.com/dp/B08NL61CR2"
              value={urlAmazon}
              onChange={(e) => handleLinkInput(e.target.value, setUrlAmazon, "amazon")}
              onKeyDown={(e) => e.key === "Enter" && hasLink && !loading && start()}
              className="h-11 w-full rounded-[12px] border border-black/[0.08] bg-[#fafaf8] px-3.5 text-[14px] text-[#1c2621] placeholder:text-[#6f7a73] focus:border-[#1b4332] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1b4332]/15 transition-all"
            />
          </div>
          <p className="text-[11.5px] text-[#6f7a73]">
            Retail listing page: extracts customer-facing title, feature bullets, and lifestyle usage scenarios.
          </p>
        </div>

        {/* Secondary Supplier Link */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="usupplier" className="text-[13px] font-medium text-[#1c2621] flex items-center gap-1.5">
            <Globe size={15} strokeWidth={1.5} className="text-[#6f7a73]" />
            <span>Other Supplier / Catalog Link</span>
            <span className="text-[11px] font-normal text-[#6f7a73]">(optional fallback)</span>
          </label>
          <div className="relative">
            <input
              id="usupplier"
              type="url"
              placeholder="AliExpress, Alibaba, or any public product URL"
              value={urlSupplier}
              onChange={(e) => handleLinkInput(e.target.value, setUrlSupplier, "supplier")}
              onKeyDown={(e) => e.key === "Enter" && hasLink && !loading && start()}
              className="h-11 w-full rounded-[12px] border border-black/[0.08] bg-[#fafaf8] px-3.5 text-[14px] text-[#1c2621] placeholder:text-[#6f7a73] focus:border-[#1b4332] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1b4332]/15 transition-all"
            />
          </div>
          <p className="text-[11.5px] text-[#6f7a73]">
            Use this when the product is sourced from AliExpress, Temu, or a custom manufacturer portal.
          </p>
        </div>

        {/* Action Row */}
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-black/[0.06]">
          <div className="text-[12px] text-[#6f7a73]">
            {hasLink ? (
              <span>Press <kbd className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px]">Enter</kbd> to launch intake</span>
            ) : (
              <span>Paste at least one link above to proceed</span>
            )}
          </div>

          <button
            type="button"
            onClick={start}
            disabled={loading || !hasLink}
            className="flex h-11 items-center justify-center gap-2 rounded-full bg-[#1b4332] px-6 text-[14px] font-semibold text-white shadow-sm transition-all hover:bg-[#1b4332]/90 disabled:opacity-40 disabled:pointer-events-none"
          >
            {loading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Ingesting Product Specs...</span>
              </>
            ) : (
              <>
                <Sparkles size={16} strokeWidth={1.5} />
                <span>Start Intake &amp; Analysis</span>
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-[12px] bg-red-50 p-3.5 text-[13px] text-red-700">
            <AlertCircle size={16} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* ── 3. Manual Fallback Mode ── */}
      <div className="rounded-[20px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-4">
        <button
          type="button"
          className="flex items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1b4332]/20 rounded-xl"
          onClick={() => setManualOpen((o) => !o)}
          aria-expanded={manualOpen}
        >
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-black/[0.04] text-[#1c2621] shrink-0">
              <FileText size={17} strokeWidth={1.5} />
            </span>
            <div>
              <span className="block text-[14.5px] font-semibold text-[#1c2621]">
                No working URL? Add by Hand
              </span>
              <span className="block text-[12px] text-[#6f7a73]">
                For unlisted physical samples or private catalogs: input dimensions manually and upload photos.
              </span>
            </div>
          </div>
          {manualOpen ? (
            <ChevronUp size={18} strokeWidth={1.5} className="text-[#6f7a73] shrink-0" />
          ) : (
            <ChevronDown size={18} strokeWidth={1.5} className="text-[#6f7a73] shrink-0" />
          )}
        </button>

        {manualOpen && (
          <div className="flex flex-col gap-3.5 pt-3 border-t border-black/[0.06]">
            <div>
              <label className="text-[12.5px] font-medium text-[#1c2621] block mb-1">
                Product Title / Name
              </label>
              <input
                placeholder="e.g. Ergonomic Memory Foam Knee Pillow"
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                className="h-10 w-full rounded-[10px] border border-black/[0.08] bg-[#fafaf8] px-3.5 text-[13.5px] text-[#1c2621] focus:bg-white focus:border-[#1b4332] focus:outline-none focus:ring-1 focus:ring-[#1b4332]"
              />
            </div>

            <div>
              <label className="text-[12.5px] font-medium text-[#1c2621] block mb-1">
                Physical Dimensions (centimetres)
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                <input
                  placeholder="Length (cm)"
                  value={mLen}
                  onChange={(e) => setMLen(e.target.value)}
                  className="h-10 rounded-[10px] border border-black/[0.08] bg-[#fafaf8] px-3 text-[13.5px] text-[#1c2621] focus:bg-white focus:border-[#1b4332] focus:outline-none focus:ring-1 focus:ring-[#1b4332]"
                />
                <input
                  placeholder="Width (cm)"
                  value={mWid}
                  onChange={(e) => setMWid(e.target.value)}
                  className="h-10 rounded-[10px] border border-black/[0.08] bg-[#fafaf8] px-3 text-[13.5px] text-[#1c2621] focus:bg-white focus:border-[#1b4332] focus:outline-none focus:ring-1 focus:ring-[#1b4332]"
                />
                <input
                  placeholder="Height (cm)"
                  value={mHei}
                  onChange={(e) => setMHei(e.target.value)}
                  className="h-10 rounded-[10px] border border-black/[0.08] bg-[#fafaf8] px-3 text-[13.5px] text-[#1c2621] focus:bg-white focus:border-[#1b4332] focus:outline-none focus:ring-1 focus:ring-[#1b4332]"
                />
              </div>
            </div>

            <div>
              <label className="text-[12.5px] font-medium text-[#1c2621] block mb-1">
                Product Description &amp; Usage Notes
              </label>
              <textarea
                value={mNotes}
                onChange={(e) => setMNotes(e.target.value)}
                rows={3}
                placeholder="Describe what the product is, materials, who uses it, and key features..."
                className="w-full rounded-[10px] border border-black/[0.08] bg-[#fafaf8] p-3 text-[13px] text-[#1c2621] focus:bg-white focus:border-[#1b4332] focus:outline-none focus:ring-1 focus:ring-[#1b4332]"
              />
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={addByHand}
                disabled={loading || mName.trim().length < 3}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#1b4332] px-5 text-[13.5px] font-semibold text-white shadow-sm hover:bg-[#1b4332]/90 disabled:opacity-40"
              >
                {loading ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
                <span>{loading ? "Creating..." : "Create Product & Add Photos"}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── 4. Divider ── */}
      <div className="flex items-center gap-3 py-1" role="separator">
        <span className="h-px flex-1 bg-black/[0.06]" />
        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#6f7a73]">
          OR BULK INTAKE
        </span>
        <span className="h-px flex-1 bg-black/[0.06]" />
      </div>

      {/* ── 5. Bulk CSV Importer ── */}
      <CsvImport />
    </div>
  );
}

export default function NewProductPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-[#6f7a73]">Loading intake studio...</div>}>
      <NewProductContent />
    </Suspense>
  );
}
