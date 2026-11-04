"use client";

import React, { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  UploadCloud,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  X,
  Plus,
} from "lucide-react";
import { parseImportCsv, type ParsedImportRow } from "@/lib/hub/csv-parse";
import { cn } from "@/lib/cn";

const TEMPLATE_ROWS = [
  {
    title: "Weekly Pill Organizer",
    url1688: "https://detail.1688.com/offer/938767523502.html",
    urlAmazon: "https://www.amazon.com/dp/B08NL61CR2",
    urlSupplier: "",
  },
  {
    title: "Bed Wedge Pillow",
    url1688: "",
    urlAmazon: "https://www.amazon.com/dp/B07XYZ1234",
    urlSupplier: "",
  },
  {
    title: "Heated Wrap",
    url1688: "",
    urlAmazon: "",
    urlSupplier: "https://www.aliexpress.com/item/100500.html",
  },
];

function templateCsv(): string {
  const head = "Product name,1688 link,Amazon link,Other supplier link";
  const body = TEMPLATE_ROWS.map((r) =>
    [r.title, r.url1688, r.urlAmazon, r.urlSupplier].map((c) => `"${c}"`).join(",")
  );
  return [head, ...body].join("\n") + "\n";
}

function linkCount(r: ParsedImportRow): number {
  return [r.url1688, r.urlAmazon, r.urlSupplier].filter(Boolean).length;
}

export default function CsvImport() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [filename, setFilename] = useState<string | null>(null);
  const [csv, setCsv] = useState<string>("");
  const [rows, setRows] = useState<ParsedImportRow[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const readFile = useCallback((file: File) => {
    setError(null);
    setFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      setCsv(text);
      try {
        const parsed = parseImportCsv(text);
        setRows(parsed.rows);
        setSkipped(parsed.skipped);
        if (parsed.rows.length === 0) {
          setError(
            "No supplier links found in that file. Each product needs a row with at least one link."
          );
        }
      } catch {
        setRows([]);
        setError("That file could not be read as a CSV.");
      }
    };
    reader.onerror = () => setError("That file could not be read.");
    reader.readAsText(file);
  }, []);

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readFile(file);
  }

  function downloadTemplate() {
    const blob = new Blob([templateCsv()], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "alivio-product-import-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function startImport() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv, filename }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      router.push("/dashboard/hub");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  function reset() {
    setFilename(null);
    setCsv("");
    setRows([]);
    setSkipped(0);
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <section className="rounded-[20px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1b4332]/20 rounded-xl"
      >
        <span className="flex size-9 items-center justify-center rounded-xl bg-[var(--brand-lavender)]/70 text-[var(--brand-indigo)] shrink-0">
          <FileSpreadsheet size={18} strokeWidth={1.5} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-semibold text-[#1c2621]">
            Bulk Import from Spreadsheet
          </span>
          <span className="block text-[12.5px] text-[#6f7a73]">
            Queue multiple products simultaneously from a CSV export.
          </span>
        </span>
        {open ? (
          <ChevronUp size={18} strokeWidth={1.5} className="text-[#6f7a73] shrink-0" />
        ) : (
          <ChevronDown size={18} strokeWidth={1.5} className="text-[#6f7a73] shrink-0" />
        )}
      </button>

      {open && (
        <div className="flex flex-col gap-4 pt-2 border-t border-black/[0.06]">
          {/* Format Guide */}
          <div className="rounded-[14px] bg-[#fafaf8] p-4 flex flex-col gap-3 border border-black/[0.04]">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-[13px] font-semibold text-[#1c2621]">
                CSV Column Specifications
              </p>
              <button
                type="button"
                onClick={downloadTemplate}
                className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#4a35f0] hover:underline"
              >
                <Download size={14} strokeWidth={1.5} />
                <span>Download Sample Template</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[32rem]">
                <thead>
                  <tr>
                    {["Product Name", "1688 link", "Amazon link", "Other supplier link"].map((h) => (
                      <th
                        key={h}
                        className="font-mono text-[10.5px] uppercase tracking-wider text-[#6f7a73] font-semibold px-3 py-1.5 border-b border-black/[0.06] whitespace-nowrap"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {TEMPLATE_ROWS.map((r) => (
                    <tr key={r.title}>
                      <td className="px-3 py-1.5 text-[12px] font-medium text-[#1c2621] whitespace-nowrap">
                        {r.title}
                      </td>
                      {[r.url1688, r.urlAmazon, r.urlSupplier].map((c, i) => (
                        <td
                          key={i}
                          className="px-3 py-1.5 font-mono text-[11px] text-[#6f7a73] max-w-[12rem] truncate"
                        >
                          {c || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="text-[12px] text-[#6f7a73]">
              Tip: Only the link columns are required. Header names are matched flexibly.
            </p>
          </div>

          {/* Upload Drop Zone */}
          {rows.length === 0 ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "rounded-[16px] border-2 border-dashed p-7 flex flex-col items-center text-center gap-2.5 transition-colors",
                dragging ? "border-[#4a35f0] bg-[#4a35f0]/5" : "border-black/[0.1] hover:border-black/[0.2]"
              )}
            >
              <UploadCloud size={26} strokeWidth={1.5} className="text-[#6f7a73]" />
              <div>
                <p className="text-[13.5px] font-medium text-[#1c2621]">
                  Drag &amp; drop your CSV here, or browse files
                </p>
                <p className="text-[12px] text-[#6f7a73] mt-0.5">
                  Supports comma-delimited .csv files up to 500 rows.
                </p>
              </div>

              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                className="sr-only"
                id="csv-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readFile(f);
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="mt-1 inline-flex h-9 items-center gap-2 rounded-full border border-black/[0.08] bg-white px-4 text-[13px] font-medium text-[#3d4a43] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:bg-black/[0.03]"
              >
                <FileText size={15} strokeWidth={1.5} />
                <span>Select File</span>
              </button>
            </div>
          ) : (
            /* Detected Rows Preview */
            <div className="rounded-[16px] border border-black/[0.06] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={16} strokeWidth={2} className="text-emerald-600 shrink-0" />
                  <p className="text-[13.5px] text-[#1c2621]">
                    Identified <strong className="font-semibold">{rows.length}</strong> products in{" "}
                    <span className="font-mono text-[12px] text-[#6f7a73]">{filename}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={reset}
                  className="text-[12.5px] text-[#6f7a73] hover:text-red-600 transition-colors"
                >
                  Choose different file
                </button>
              </div>

              {skipped > 0 && (
                <p className="text-[12px] text-amber-700">
                  {skipped} row{skipped === 1 ? "" : "s"} had no valid links and will be skipped.
                </p>
              )}

              <ul className="flex flex-col divide-y divide-black/[0.04] max-h-56 overflow-y-auto">
                {rows.slice(0, 50).map((r, i) => (
                  <li key={i} className="py-1.5 flex items-center gap-2.5">
                    <span className="font-mono text-[11px] text-[#6f7a73] w-6 shrink-0">
                      #{i + 1}
                    </span>
                    <span className="text-[13px] text-[#1c2621] truncate flex-1 min-w-0">
                      {r.title || r.url1688 || r.urlAmazon || r.urlSupplier}
                    </span>
                    <span className="flex gap-1 shrink-0">
                      {r.url1688 && (
                        <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-semibold text-[#6f7a73]">
                          1688
                        </span>
                      )}
                      {r.urlAmazon && (
                        <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-semibold text-[#6f7a73]">
                          Amazon
                        </span>
                      )}
                      {r.urlSupplier && (
                        <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-semibold text-[#6f7a73]">
                          Other
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="pt-2 flex items-center justify-between gap-3 border-t border-black/[0.06]">
                <button
                  type="button"
                  onClick={startImport}
                  disabled={busy}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#1b4332] px-5 text-[13.5px] font-semibold text-white shadow-sm hover:bg-[#1b4332]/90 disabled:opacity-40"
                >
                  <Plus size={15} strokeWidth={2} />
                  <span>{busy ? "Queueing..." : `Queue ${rows.length} Products`}</span>
                </button>
              </div>
            </div>
          )}

          {error && (
            <p className="rounded-[10px] bg-red-50 p-3 text-[13px] text-red-700">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
