"use client";

/**
 * Upload → Analyse → Prompt → Save flow.
 *
 * Shared between /dashboard/library (the block library home) and
 * /dashboard/hub (the products list) so a user can turn a reference photo
 * into a reusable Scene or Character block from either place. Reuses the
 * existing hub upload endpoint (/api/hub/blocks/upload), the existing
 * analyser (/api/hub/analyse) and the existing block store (/api/hub/blocks);
 * no new APIs or storage.
 */

import { useCallback, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui";

const MAX_MB = 15;
const ACCEPT = "image/png,image/jpeg,image/jpg,image/webp,image/gif";

type Tag = "scene" | "character";
type Busy = null | "upload" | "analyse" | "save";
type Draft = { name: string; prompt: string };

const textareaCls =
  "w-full min-h-[110px] rounded-xl border border-border bg-warm-white px-md py-sm text-sm text-text-primary leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 transition";

export function AnalyserCard({ onSaved, compact = false }: { onSaved?: () => void; compact?: boolean }) {
  const [tag, setTag] = useState<Tag>("scene");
  const [imageUrl, setImageUrl] = useState("");
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validate = (f: File): string | null => {
    if (!/^image\//.test(f.type)) return "That's not an image file.";
    if (f.size > MAX_MB * 1024 * 1024) return `Image is over ${MAX_MB} MB.`;
    return null;
  };

  const upload = useCallback(async (file: File) => {
    const bad = validate(file);
    if (bad) { setError(bad); return; }
    setLastFile(file);
    setBusy("upload");
    setError(null);
    setProgress(0);

    // XHR gives us a real progress bar; fetch() doesn't expose upload progress.
    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/hub/blocks/upload");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        try {
          const body = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300 && body.url) {
            setImageUrl(body.url);
          } else {
            setError(body.error || `Upload failed (HTTP ${xhr.status})`);
          }
        } catch {
          setError(`Upload failed (HTTP ${xhr.status})`);
        }
        setBusy(null);
        resolve();
      };
      xhr.onerror = () => { setError("Network error during upload."); setBusy(null); resolve(); };
      xhr.onabort = () => { setBusy(null); resolve(); };
      const fd = new FormData();
      fd.append("file", file);
      xhr.send(fd);
    });
  }, []);

  const analyse = useCallback(async () => {
    if (!imageUrl) return;
    setBusy("analyse");
    setError(null);
    try {
      const res = await fetch("/api/hub/analyse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl, tag }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setDraft({ name: body.name ?? "", prompt: body.prompt ?? "" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [imageUrl, tag]);

  const save = useCallback(async (opts?: { withoutPrompt?: boolean }) => {
    setBusy("save");
    setError(null);
    try {
      const payload = opts?.withoutPrompt
        ? {
            tag,
            name: (lastFile?.name?.replace(/\.[^.]+$/, "") || "Untitled image").slice(0, 60),
            prompt: `[Reference image] Reusable ${tag} — analyse to fill in the prompt.`,
            meta: imageUrl ? { thumbnail_url: imageUrl, source: "content_hub_upload" } : {},
          }
        : {
            tag,
            name: draft?.name ?? "",
            prompt: draft?.prompt ?? "",
            meta: imageUrl ? { thumbnail_url: imageUrl, source: "content_hub_upload" } : {},
          };
      const res = await fetch("/api/hub/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1600);
      setDraft(null);
      setImageUrl("");
      setLastFile(null);
      setProgress(0);
      onSaved?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [tag, draft, imageUrl, lastFile, onSaved]);

  const removeImage = () => {
    setImageUrl("");
    setLastFile(null);
    setProgress(0);
    setDraft(null);
    setError(null);
  };

  const retryUpload = () => { if (lastFile) upload(lastFile); };

  const copyPrompt = async () => {
    if (!draft?.prompt) return;
    try {
      await navigator.clipboard.writeText(draft.prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setError("Couldn't copy — clipboard access denied.");
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) upload(f);
  };

  return (
    <section className="rounded-2xl sm:rounded-3xl border border-border/40 bg-warm-white shadow-sm p-lg flex flex-col gap-md">
      <div className="flex items-center gap-md">
        <span className="w-11 h-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center flex-shrink-0">
          <Icon name="auto_fix_high" size={22} />
        </span>
        <div className="flex-1 min-w-0">
          <p className="font-section-heading text-base text-text-primary">
            {compact ? "Upload & analyse an image" : "Image Analyser"}
          </p>
          <p className="font-ui-label text-ui-label text-text-muted">
            Turn a reference photo into a reusable Scene or Character block — the image and its prompt
            live in your block library and steer every generated image.
          </p>
        </div>
      </div>

      {/* Tag toggle */}
      <div className="flex flex-wrap items-center gap-xs">
        {(["scene", "character"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTag(t)}
            className={
              "px-md h-9 rounded-full text-ui-label font-medium capitalize transition border " +
              (tag === t
                ? "bg-primary text-on-primary border-primary"
                : "bg-transparent text-text-muted border-border hover:border-primary/50")
            }
          >
            {t}
          </button>
        ))}
      </div>

      {/* Dropzone / URL input */}
      {!imageUrl && busy !== "upload" && (
        <>
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click(); }}
            className={
              "rounded-2xl border-2 border-dashed p-lg flex flex-col items-center justify-center gap-xs text-center cursor-pointer transition " +
              (dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-surface-variant/30")
            }
          >
            <Icon name="cloud_upload" size={28} className="text-text-muted" />
            <p className="font-ui-label text-sm text-text-primary">
              Drop an image here, or <span className="text-primary underline">choose a file</span>
            </p>
            <p className="font-ui-label text-ui-label text-text-muted">
              PNG · JPG · WEBP · GIF, up to {MAX_MB} MB
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
                e.currentTarget.value = "";
              }}
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-xs sm:items-end">
            <div className="flex-1 flex flex-col gap-xs">
              <Label htmlFor="analyser-url">…or paste an image URL</Label>
              <Input
                id="analyser-url"
                placeholder="https://…/example.jpg"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
              />
            </div>
          </div>
        </>
      )}

      {/* Upload progress */}
      {busy === "upload" && (
        <div className="flex flex-col gap-xs">
          <div className="flex items-center justify-between font-ui-label text-ui-label text-text-muted">
            <span>Uploading{lastFile ? ` ${lastFile.name}` : ""}…</span>
            <span>{progress}%</span>
          </div>
          <div className="h-2 rounded-full bg-surface-variant overflow-hidden">
            <div
              className="h-full bg-primary transition-[width] duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {/* Preview + actions */}
      {imageUrl && busy !== "upload" && (
        <div className="flex flex-col sm:flex-row gap-md items-start">
          <div className="relative flex-shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl}
              alt="reference"
              className="h-32 w-32 rounded-xl object-cover border border-border/40"
            />
            <button
              type="button"
              aria-label="Remove image"
              onClick={removeImage}
              className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-warm-white border border-border shadow-sm inline-flex items-center justify-center text-text-muted hover:text-error hover:border-error/40 transition"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
          <div className="flex-1 flex flex-wrap items-center gap-xs">
            <Button variant="secondary" onClick={analyse} disabled={busy !== null}>
              <Icon name="visibility" size={16} />
              {busy === "analyse" ? "Analysing…" : draft ? "Regenerate prompt" : "Analyse image"}
            </Button>
            <Button variant="ghost" onClick={() => save({ withoutPrompt: true })} disabled={busy !== null}>
              <Icon name="save" size={16} /> Save to library
            </Button>
            <label className="inline-flex items-center gap-xs h-9 px-md rounded-full border border-border-strong text-ui-label font-medium cursor-pointer hover:bg-surface-variant/40 transition">
              <Icon name="swap_horiz" size={16} /> Replace
              <input
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          </div>
        </div>
      )}

      {/* Error + retry */}
      {error && (
        <div className="rounded-xl border border-error/30 bg-error-container/30 px-md py-sm flex items-start gap-sm">
          <Icon name="error" size={18} className="text-on-error-container mt-0.5 flex-shrink-0" />
          <div className="flex-1">
            <p className="font-ui-label text-ui-label text-on-error-container">{error}</p>
          </div>
          {lastFile && busy === null && !imageUrl && (
            <button
              onClick={retryUpload}
              className="font-ui-label text-ui-label font-medium text-primary hover:opacity-80"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Draft prompt */}
      {draft && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-md flex flex-col gap-sm">
          <div className="flex items-center gap-xs">
            <p className="font-ui-label text-ui-label font-medium text-text-primary">
              Generated prompt · review & save this {tag} block
            </p>
            <button
              onClick={copyPrompt}
              className="ml-auto inline-flex items-center gap-xs text-ui-label text-primary hover:opacity-80"
            >
              <Icon name={copied ? "check" : "content_copy"} size={15} />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <div className="flex flex-col gap-xs">
            <Label htmlFor="draft-name">Name</Label>
            <Input id="draft-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
          <div className="flex flex-col gap-xs">
            <Label htmlFor="draft-prompt">Prompt</Label>
            <textarea
              id="draft-prompt"
              className={textareaCls}
              value={draft.prompt}
              onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
            />
          </div>
          <div className="flex items-center gap-xs flex-wrap">
            <Button onClick={() => save()} disabled={busy !== null || !draft.name.trim() || !draft.prompt.trim()}>
              <Icon name="save" size={16} />
              {busy === "save" ? "Saving…" : "Save to library"}
            </Button>
            <Button variant="secondary" onClick={analyse} disabled={busy !== null}>
              <Icon name="refresh" size={16} /> Regenerate
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={busy !== null}>
              Discard
            </Button>
          </div>
        </div>
      )}

      {savedFlash && (
        <div className="rounded-xl border border-badge-ready-text/30 bg-badge-ready-bg/50 px-md py-sm inline-flex items-center gap-xs">
          <Icon name="check_circle" size={18} className="text-badge-ready-text" />
          <p className="font-ui-label text-ui-label text-text-primary">
            Saved to your block library. It's now available to the image generator.
          </p>
        </div>
      )}
    </section>
  );
}

export default AnalyserCard;
