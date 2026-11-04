"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { AnalyserCard } from "@/components/hub/AnalyserCard";
import { Folder } from "@/components/ui/Folder/Folder";
import { cn } from "@/lib/cn";
import {
  Mountain,
  User,
  LayoutDashboard,
  Sparkles,
  Plus,
  X,
  Pencil,
  Trash2,
  ImageIcon,
  Search,
  Check,
} from "lucide-react";

type Block = {
  id: string;
  tag: "scene" | "character" | "template";
  name: string;
  prompt: string;
  meta: Record<string, unknown>;
};

type CategoryKey = "scene" | "character" | "template" | "all";

interface CategoryConfig {
  key: CategoryKey;
  tag?: Block["tag"];
  name: string;
  folderLabel: string;
  shortBlurb: string;
  blurb: string;
  Icon: React.ElementType;
  accent: string;
  accentBg: string;
  folderColor: string;
  emptyStarters: Array<{ title: string; description?: string }>;
}

const CATEGORIES: CategoryConfig[] = [
  {
    key: "scene",
    tag: "scene",
    name: "Scenes",
    folderLabel: "Scenes",
    shortBlurb: "Kitchen, bedside, desk…",
    blurb: "Reusable environments — a sunlit kitchen, a cosy bedside, a clinical desk.",
    Icon: Mountain,
    accent: "text-emerald-700",
    accentBg: "bg-emerald-50 border-emerald-200",
    folderColor: "#10b981",
    emptyStarters: [
      { title: "Sunlit Kitchen", description: "Bright marble countertop with morning glow" },
      { title: "Cosy Bedside", description: "Warm wooden table with soft bedside lamp" },
      { title: "Minimal Shelf", description: "Clean terrazzo shelf with spa atmosphere" },
    ],
  },
  {
    key: "character",
    tag: "character",
    name: "Characters",
    folderLabel: "Characters",
    shortBlurb: "UGC models & people",
    blurb: "Consistent people for UGC — the same model and identity across every shot.",
    Icon: User,
    accent: "text-violet-700",
    accentBg: "bg-violet-50 border-violet-200",
    folderColor: "#8b5cf6",
    emptyStarters: [
      { title: "UGC Model (20s)", description: "Smiling creator holding product naturally" },
      { title: "Hands Model", description: "Unboxing hands with neat natural nails" },
      { title: "Brand Founder", description: "Relaxed workspace, friendly expression" },
    ],
  },
  {
    key: "template",
    tag: "template",
    name: "PeelKit",
    folderLabel: "PeelKit",
    shortBlurb: "Framing & layouts",
    blurb: "Composition templates — layout, framing, margins, and text placement.",
    Icon: LayoutDashboard,
    accent: "text-amber-700",
    accentBg: "bg-amber-50 border-amber-200",
    folderColor: "#f59e0b",
    emptyStarters: [
      { title: "Hero Center", description: "Bold product centering with clean breathing space" },
      { title: "Split Framing", description: "Before & after split layout with headline area" },
      { title: "Rule of Thirds", description: "Offset placement framed by lifestyle background" },
    ],
  },
  {
    key: "all",
    name: "All Blocks",
    folderLabel: "All Blocks",
    shortBlurb: "Complete collection",
    blurb: "Search, organize, and manage your complete steering prompt collection.",
    Icon: Sparkles,
    accent: "text-sky-700",
    accentBg: "bg-sky-50 border-sky-200",
    folderColor: "#0ea5e9",
    emptyStarters: [
      { title: "Explore Scenes", description: "Environment backdrops for products" },
      { title: "Explore Characters", description: "Consistent UGC faces and models" },
      { title: "Explore PeelKit", description: "Composition and framing templates" },
    ],
  },
];

const thumbOf = (b: Block) =>
  typeof b.meta?.thumbnail_url === "string" ? (b.meta.thumbnail_url as string) : null;

const textareaCls =
  "w-full min-h-[96px] rounded-xl border border-black/[0.08] bg-white px-3.5 py-3 text-[13.5px] text-[#3d4a43] leading-relaxed placeholder-[#6f7a73]/60 outline-none transition focus:border-[var(--brand-indigo)] focus:ring-2 focus:ring-[var(--brand-indigo)]/20 resize-none";

export default function BlockLibraryPage() {
  const qc = useQueryClient();
  const [activeCategory, setActiveCategory] = useState<CategoryKey>("scene");
  const [searchQuery, setSearchQuery] = useState("");
  const [adding, setAdding] = useState(false);

  const blocksQ = useQuery<{ blocks: Block[] }>({
    queryKey: ["hub-blocks"],
    queryFn: async () => {
      const res = await fetch("/api/hub/blocks");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as { blocks: Block[] };
    },
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["hub-blocks"] });
  const blocks = blocksQ.data?.blocks ?? [];
  const totalCount = blocks.length;

  const activeCatMeta = CATEGORIES.find((c) => c.key === activeCategory) ?? CATEGORIES[0];

  const activeBlocks =
    activeCategory === "all" ? blocks : blocks.filter((b) => b.tag === activeCategory);

  const filteredBlocks = searchQuery.trim()
    ? activeBlocks.filter(
        (b) =>
          b.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          b.prompt.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : activeBlocks;

  return (
    <div className="w-full pb-16 flex flex-col gap-10">
      {/* Page Header */}
      <div className="border-b border-black/[0.06] pb-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-[var(--brand-lavender)] px-3 py-1 text-xs font-semibold uppercase tracking-wider text-[var(--brand-indigo)]">
              <Sparkles size={12} className="shrink-0" />
              Prompt Block Library
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#1b4332] sm:text-3xl">
              Block Library
            </h1>
            <p className="mt-1 text-[14.5px] text-[#6f7a73] max-w-xl">
              Reusable Scene, Character, and PeelKit blocks that steer every generated image. Build
              one from an example photo with the Analyser, or write your own.
            </p>
          </div>

          <div className="mt-3 sm:mt-0 flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-[#fafaf8] px-3 py-1 text-xs font-semibold text-[#3d4a43]">
              {totalCount} {totalCount === 1 ? "block" : "blocks"} total
            </span>
          </div>
        </div>
      </div>

      {/* Analyser Card */}
      <div className="rounded-[20px] border border-black/[0.06] bg-white p-6 shadow-[0_1px_4px_rgba(0,0,0,0.04)]">
        <AnalyserCard onSaved={refresh} />
      </div>

      {/* 4-Folder Interactive Row (Desktop: line of 4; Mobile: responsive grid) */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-bold text-[#1b4332]">Category Folders</h2>
            <span className="text-[12px] text-[#6f7a73]">
              Click a folder to open and view its steering blocks
            </span>
          </div>
        </div>

        {blocksQ.isLoading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="flex flex-col items-center justify-center rounded-2xl border border-black/[0.08] bg-[#fafaf8] p-6 h-[270px] space-y-4"
              >
                <Skeleton className="h-5 w-24 rounded-full" />
                <Skeleton className="h-32 w-44 rounded-xl" />
                <Skeleton className="h-4 w-32 rounded-md" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {CATEGORIES.map((cat) => {
              const isSelected = activeCategory === cat.key;
              const catBlocks =
                cat.key === "all" ? blocks : blocks.filter((b) => b.tag === cat.tag);

              const folderItems =
                catBlocks.length > 0
                  ? catBlocks.slice(0, 6).map((b) => {
                      const thumb = thumbOf(b);
                      return thumb
                        ? { title: b.name, image: thumb, alt: b.name }
                        : { title: b.name, description: b.prompt.slice(0, 48) };
                    })
                  : cat.emptyStarters;

              return (
                <div
                  key={cat.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveCategory(cat.key);
                    setAdding(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setActiveCategory(cat.key);
                      setAdding(false);
                    }
                  }}
                  className={cn(
                    "group relative flex flex-col items-center justify-between rounded-2xl border p-4 pt-4 pb-3.5 transition-all text-left cursor-pointer outline-none select-none min-h-[280px]",
                    isSelected
                      ? "border-[#1b4332] bg-white shadow-md ring-2 ring-[#1b4332]/10"
                      : "border-black/[0.08] bg-[#fafaf8]/80 hover:bg-white hover:border-black/[0.18] hover:shadow-sm"
                  )}
                >
                  {/* Card Header */}
                  <div className="flex w-full items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          "flex size-7 items-center justify-center rounded-lg border",
                          cat.accentBg
                        )}
                      >
                        <cat.Icon size={14} className={cat.accent} />
                      </div>
                      <span className="text-[13.5px] font-bold text-[#1b4332]">{cat.name}</span>
                    </div>

                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors",
                        isSelected
                          ? "bg-[#1b4332] text-white"
                          : "bg-black/[0.06] text-[#6f7a73] group-hover:bg-black/[0.10]"
                      )}
                    >
                      {catBlocks.length}
                    </span>
                  </div>

                  {/* Centered React Bits Folder Component */}
                  <div className="my-auto flex w-full items-center justify-center py-2 overflow-visible">
                    <Folder
                      label={`${cat.folderLabel} (${catBlocks.length})`}
                      color={cat.folderColor}
                      variant="glass"
                      mode="flap"
                      size={0.84}
                      items={folderItems}
                      open={isSelected}
                      peek={true}
                      theme="light"
                      onOpenChange={(isOpen) => {
                        if (isOpen) {
                          setActiveCategory(cat.key);
                        }
                      }}
                      onItemClick={() => {
                        setActiveCategory(cat.key);
                      }}
                    />
                  </div>

                  {/* Card Footer */}
                  <div className="mt-2 w-full border-t border-black/[0.05] pt-2 flex items-center justify-between text-[11.5px]">
                    <span className="truncate text-[#6f7a73] max-w-[140px]">{cat.shortBlurb}</span>
                    <span
                      className={cn(
                        "shrink-0 font-medium ml-2 flex items-center gap-1 transition-colors",
                        isSelected
                          ? "text-[#1b4332] font-semibold"
                          : "text-[#6f7a73]/60 group-hover:text-[#6f7a73]"
                      )}
                    >
                      {isSelected ? (
                        <>
                          <Check size={12} className="text-[#1b4332]" /> Active
                        </>
                      ) : (
                        "Open →"
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Category Workspace Section */}
      <section className="rounded-[22px] border border-black/[0.08] bg-white p-6 sm:p-7 shadow-[0_2px_8px_rgba(0,0,0,0.03)] flex flex-col gap-6">
        {/* Workspace Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-black/[0.06] pb-5">
          <div className="flex items-start gap-3.5">
            <div
              className={cn(
                "flex size-11 items-center justify-center rounded-2xl border shrink-0",
                activeCatMeta.accentBg
              )}
            >
              <activeCatMeta.Icon size={22} className={activeCatMeta.accent} />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-bold tracking-tight text-[#1b4332]">
                  {activeCatMeta.name}
                </h2>
                <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-semibold text-[#6f7a73]">
                  {activeBlocks.length} {activeBlocks.length === 1 ? "block" : "blocks"}
                </span>
              </div>
              <p className="mt-1 text-[13.5px] text-[#6f7a73] max-w-xl">
                {activeCatMeta.blurb}
              </p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2.5 self-start sm:self-center shrink-0">
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-semibold transition shadow-sm",
                adding
                  ? "bg-black/[0.06] text-[#3d4a43] hover:bg-black/[0.10]"
                  : "bg-[#1b4332] text-white hover:bg-[#1b4332]/90"
              )}
            >
              {adding ? (
                <>
                  <X size={14} /> Cancel
                </>
              ) : (
                <>
                  <Plus size={14} /> New block
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quick Search if more than 3 blocks */}
        {activeBlocks.length > 3 && (
          <div className="flex items-center justify-between gap-4">
            <div className="relative flex-1 max-w-sm">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6f7a73]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${activeCatMeta.name.toLowerCase()}…`}
                className="w-full rounded-xl border border-black/[0.08] bg-[#fafaf8] pl-9 pr-3.5 py-2 text-[13px] text-[#3d4a43] placeholder-[#6f7a73]/60 outline-none transition focus:border-[#1b4332] focus:bg-white"
              />
            </div>
          </div>
        )}

        {/* Add Block Form Drawer */}
        {adding && (
          <AddBlockForm
            initialTag={activeCategory === "all" ? "scene" : (activeCatMeta.tag ?? "scene")}
            allowTagChange={activeCategory === "all"}
            onDone={() => {
              setAdding(false);
              refresh();
            }}
          />
        )}

        {/* Blocks Display or Friendly Empty State */}
        {filteredBlocks.length === 0 && !adding ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-black/[0.10] bg-[#fafaf8] py-12 px-4 text-center">
            <div
              className={cn(
                "flex size-12 items-center justify-center rounded-2xl border",
                activeCatMeta.accentBg
              )}
            >
              <activeCatMeta.Icon size={22} className={activeCatMeta.accent} />
            </div>
            <div className="max-w-md">
              <p className="text-[14.5px] font-semibold text-[#1b4332]">
                {searchQuery
                  ? `No matching blocks for "${searchQuery}"`
                  : `No ${activeCatMeta.name.toLowerCase()} yet`}
              </p>
              <p className="mt-1 text-[13px] text-[#6f7a73]">
                {searchQuery
                  ? "Try adjusting your search terms or clear the filter."
                  : `Add your first ${activeCatMeta.name
                      .toLowerCase()
                      .replace(/s$/, "")} block to start steering generated images.`}
              </p>
            </div>
            {!searchQuery && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-[#1b4332] px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-[#1b4332]/90"
              >
                <Plus size={14} /> Add {activeCatMeta.name.toLowerCase().replace(/s$/, "")} block
              </button>
            )}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredBlocks.map((b) => (
              <BlockCard
                key={b.id}
                block={b}
                accent={activeCatMeta.accent}
                accentBg={activeCatMeta.accentBg}
                onChanged={refresh}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* ─── Add Block Form ──────────────────────────────────────────────────────── */

function AddBlockForm({
  initialTag,
  allowTagChange,
  onDone,
}: {
  initialTag: Block["tag"];
  allowTagChange?: boolean;
  onDone: () => void;
}) {
  const [tag, setTag] = useState<Block["tag"]>(initialTag);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [thumb, setThumb] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/hub/blocks/upload", { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setThumb(body.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag, name, prompt, meta: thumb ? { thumbnail_url: thumb } : {} }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-[#1b4332]/20 bg-[#fafaf8]/50 p-5 shadow-[0_1px_4px_rgba(0,0,0,0.04)] flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <p className="text-[12px] font-bold uppercase tracking-wider text-[#6f7a73]">
          Create New Block
        </p>
        {allowTagChange && (
          <div className="flex items-center gap-1.5">
            {(["scene", "character", "template"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTag(t)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-[11.5px] font-semibold capitalize transition",
                  tag === t
                    ? "bg-[#1b4332] text-white"
                    : "border border-black/[0.08] bg-white text-[#3d4a43] hover:bg-black/[0.04]"
                )}
              >
                {t === "template" ? "PeelKit" : t}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-[12.5px] font-semibold text-[#3d4a43]">Name</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Sunlit kitchen counter"
          className="w-full rounded-xl border border-black/[0.08] bg-white px-3.5 py-2.5 text-[13.5px] text-[#3d4a43] placeholder-[#6f7a73]/60 outline-none transition focus:border-[#1b4332] focus:ring-2 focus:ring-[#1b4332]/15"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-[12.5px] font-semibold text-[#3d4a43]">Prompt</label>
        <textarea
          className={textareaCls}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe the reusable element in detail (environment, lighting, subject characteristics)…"
        />
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-black/[0.08] bg-white px-3.5 py-2 text-[12.5px] font-medium text-[#3d4a43] transition hover:bg-black/[0.04]">
          <ImageIcon size={14} className="text-[#6f7a73]" />
          {thumb ? "Change image" : "Add image preview (optional)"}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.currentTarget.value = "";
            }}
          />
        </label>

        {thumb && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb}
            alt="thumb"
            className="h-9 w-9 rounded-lg object-cover border border-black/[0.08]"
          />
        )}

        <button
          type="button"
          onClick={save}
          disabled={busy || !name.trim() || !prompt.trim()}
          className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-[#1b4332] px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-[#1b4332]/90 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save block"}
        </button>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

/* ─── Block Card ──────────────────────────────────────────────────────────── */

function BlockCard({
  block,
  accent,
  accentBg,
  onChanged,
}: {
  block: Block;
  accent: string;
  accentBg: string;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(block.name);
  const [prompt, setPrompt] = useState(block.prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thumb = thumbOf(block);

  async function saveEdit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/blocks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: block.id, name, prompt }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setEditing(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete "${block.name}"? This can't be undone.`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/hub/blocks?id=${block.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="group flex flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)] transition hover:shadow-[0_4px_12px_rgba(0,0,0,0.07)] hover:border-black/[0.12]">
      {/* Thumbnail */}
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumb}
          alt={block.name}
          className="h-36 w-full object-cover border-b border-black/[0.06]"
        />
      ) : (
        <div
          className={cn(
            "flex h-24 w-full items-center justify-center border-b border-black/[0.05]",
            accentBg.replace("border-", "border-b-")
          )}
        >
          <div
            className={cn(
              "flex size-10 items-center justify-center rounded-xl border opacity-50",
              accentBg
            )}
          >
            <ImageIcon size={18} className={accent} />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 p-4 flex-1">
        {editing ? (
          <>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] bg-[#fafaf8] px-3 py-2 text-[13.5px] text-[#3d4a43] outline-none focus:border-[#1b4332] focus:ring-2 focus:ring-[#1b4332]/15 transition"
            />
            <textarea
              className={textareaCls}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={saveEdit}
                disabled={busy || !name.trim() || !prompt.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1b4332] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#1b4332]/90 disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setName(block.name);
                  setPrompt(block.prompt);
                }}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-[#fafaf8] px-3.5 py-1.5 text-[12.5px] font-medium text-[#3d4a43] transition hover:bg-black/[0.04]"
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13.5px] font-semibold text-[#1b4332] leading-snug">
                {block.name}
              </p>
              <span className="shrink-0 rounded-md bg-black/[0.04] px-1.5 py-0.5 text-[10.5px] font-medium uppercase text-[#6f7a73]">
                {block.tag === "template" ? "PeelKit" : block.tag}
              </span>
            </div>
            <p className="text-[12.5px] text-[#6f7a73] leading-relaxed line-clamp-4 flex-1">
              {block.prompt}
            </p>
            <div className="flex items-center gap-1.5 pt-2 border-t border-black/[0.05] mt-auto">
              <button
                type="button"
                onClick={() => setEditing(true)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#6f7a73] transition hover:bg-black/[0.04] hover:text-[#1b4332]"
              >
                <Pencil size={13} /> Edit
              </button>
              <button
                type="button"
                onClick={remove}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#6f7a73] transition hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 size={13} /> Delete
              </button>
            </div>
          </>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-[12px] font-medium text-red-700">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
