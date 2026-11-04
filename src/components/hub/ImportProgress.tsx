"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "@/components/ui/icon";

/**
 * Live view of a CSV import.
 *
 * The queue runs entirely on the server, so closing the tab never stops it , 
 * but without this panel there was no way to SEE that, and coming back to the
 * Products page showed nothing at all. Polls while work is outstanding so the
 * page reflects the batch whenever she returns to it.
 */

type ImportRow = {
  id: string;
  position: number;
  title: string | null;
  product_id: string | null;
  status: "pending" | "ingesting" | "generating" | "ready" | "failed" | "cancelled";
  error: string | null;
};
type ImportBatch = {
  id: string;
  filename: string | null;
  total: number;
  status: "running" | "done" | "cancelled";
  created_at: string;
  rows: ImportRow[];
};

const ROW_LABEL: Record<ImportRow["status"], string> = {
  pending: "Waiting",
  ingesting: "Reading the supplier page",
  generating: "Creating images",
  ready: "Ready to review",
  failed: "Could not finish",
  cancelled: "Cancelled",
};

const ROW_TONE: Record<ImportRow["status"], string> = {
  pending: "text-text-muted",
  ingesting: "text-primary",
  generating: "text-primary",
  ready: "text-success",
  failed: "text-error",
  cancelled: "text-text-muted",
};

const ROW_ICON: Record<ImportRow["status"], string> = {
  pending: "schedule",
  ingesting: "travel_explore",
  generating: "auto_awesome",
  ready: "check_circle",
  failed: "error",
  cancelled: "block",
};

export default function ImportProgress() {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);

  const { data } = useQuery<{ batches: ImportBatch[] }>({
    queryKey: ["hub-imports"],
    queryFn: async () => {
      const res = await fetch("/api/hub/import");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    // Keep polling only while something is actually outstanding.
    refetchInterval: (q) => {
      const b = q.state.data?.batches?.[0];
      return b && b.status === "running" ? 10_000 : false;
    },
    refetchOnWindowFocus: true,
  });

  const cancel = useMutation({
    mutationFn: async (batchId: string) => {
      const res = await fetch(`/api/hub/import/${batchId}/cancel`, { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hub-imports"] }),
  });

  const batch = data?.batches?.[0];
  if (!batch) return null;

  const rows = batch.rows ?? [];
  const done = rows.filter((r) => r.status === "ready").length;
  const failed = rows.filter((r) => r.status === "failed").length;
  const active = rows.find((r) => r.status === "generating" || r.status === "ingesting");
  const waiting = rows.filter((r) => r.status === "pending").length;
  const finished = batch.status !== "running";

  // A finished batch with nothing left to say doesn't need to sit here forever.
  if (finished && waiting === 0 && !active && done === 0 && failed === 0) return null;

  const pct = batch.total > 0 ? Math.round(((done + failed) / batch.total) * 100) : 0;

  return (
    <section className="rounded-3xl border border-border/40 bg-warm-white shadow-card p-lg flex flex-col gap-sm">
      <div className="flex items-start gap-sm flex-wrap">
        <span className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center flex-shrink-0">
          <Icon name={finished ? "task_alt" : "upload_file"} size={18} aria-hidden="true" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="font-section-heading text-base text-text-primary">
            {finished ? "Import finished" : "Import running"}
            {batch.filename ? (
              <span className="font-ui-label text-ui-label text-text-muted"> · {batch.filename}</span>
            ) : null}
          </p>
          <p className="font-ui-label text-ui-label text-text-muted">
            {done} of {batch.total} ready
            {failed > 0 ? ` · ${failed} could not finish` : ""}
            {waiting > 0 ? ` · ${waiting} waiting` : ""}
          </p>
        </div>
        {!finished && (
          <button
            type="button"
            onClick={() => cancel.mutate(batch.id)}
            disabled={cancel.isPending}
            className="font-ui-label text-ui-label text-text-muted hover:text-error transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded px-xs"
          >
            {cancel.isPending ? "Stopping…" : "Stop after this one"}
          </button>
        )}
      </div>

      <div
        className="h-2 rounded-full bg-surface-variant/60 overflow-hidden"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Import progress"
      >
        <div className="h-full bg-primary transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>

      {active && (
        <p className="font-ui-label text-ui-label text-text-primary flex items-center gap-xs">
          <Icon name={ROW_ICON[active.status]} size={16} className="text-primary" aria-hidden="true" />
          {ROW_LABEL[active.status]}:{" "}
          <span className="truncate">{active.title || `product ${active.position + 1}`}</span>
        </p>
      )}

      <p className="font-ui-label text-ui-label text-text-muted">
        {finished
          ? "Everything that finished is waiting in your products below."
          : "This keeps running if you close the page, we'll let you know as each product is ready."}
      </p>

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="self-start inline-flex items-center gap-xs font-ui-label text-ui-label text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded"
      >
        {expanded ? "Hide the list" : `Show all ${batch.total}`}
        <Icon name={expanded ? "expand_less" : "expand_more"} size={16} aria-hidden="true" />
      </button>

      {expanded && (
        <ul className="flex flex-col divide-y divide-border/40 max-h-72 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="py-xs flex items-center gap-sm">
              <Icon
                name={ROW_ICON[r.status]}
                size={16}
                className={`${ROW_TONE[r.status]} flex-shrink-0`}
                aria-hidden="true"
              />
              <span className="font-ui-label text-[13px] text-text-primary truncate flex-1 min-w-0">
                {r.title || `Product ${r.position + 1}`}
              </span>
              <span className={`font-ui-label text-[11.5px] ${ROW_TONE[r.status]} flex-shrink-0`}>
                {ROW_LABEL[r.status]}
              </span>
            </li>
          ))}
        </ul>
      )}

      {failed > 0 && expanded && (
        <p className="font-ui-label text-ui-label text-text-muted">
          A product that could not finish is skipped, the rest of the list carries on.
        </p>
      )}
    </section>
  );
}
