"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Layers,
  Database,
  Cloud,
  Store,
  Table,
  Check,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Sparkles,
  ArrowRight,
  HardDrive,
  Code2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { ICON } from "@/components/ui/iconProps";

type HubWebhookStatus = {
  expectedCallback: string;
  subscriptions: Array<{ id: string; topic: string; callbackUrl?: string }>;
};

type ProvisionResult = {
  ok: boolean;
  created: string[];
  skipped: string[];
  failed: Array<{ column: string; error: string }>;
  tableName: string;
};

type AirtableWebhookInfo = {
  url: string;
  header: string;
  secret: string;
  secretConfigured: boolean;
};

type ImportPreview = {
  configured: boolean;
  total?: number;
  withUrls?: number;
  alreadyImported?: number;
  newCount?: number;
  cappedAt?: number | null;
};

function CopyField({
  label,
  value,
  mono = false,
  secret = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  secret?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);

  function copy() {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const display = secret && !revealed ? "•".repeat(24) : value;

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-[12px] font-medium text-[#6f7a73] uppercase tracking-wider">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "flex-1 min-w-0 rounded-[12px] border border-black/[0.08] bg-[#fafaf8] px-3.5 py-2 text-[13.5px] truncate text-[#1c2621]",
            mono && "font-mono text-[12.5px]"
          )}
        >
          {display}
        </div>
        {secret && (
          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            className="flex size-9 items-center justify-center rounded-[10px] border border-black/[0.08] text-[#6f7a73] hover:bg-black/[0.04] transition-colors shrink-0"
            aria-label={revealed ? "Hide value" : "Reveal value"}
          >
            {revealed ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
          </button>
        )}
        <button
          type="button"
          onClick={copy}
          className="flex size-9 items-center justify-center rounded-[10px] border border-black/[0.08] text-[#6f7a73] hover:bg-black/[0.04] transition-colors shrink-0"
          aria-label="Copy to clipboard"
        >
          {copied ? (
            <Check size={16} strokeWidth={2} className="text-emerald-600" />
          ) : (
            <Copy size={16} strokeWidth={1.5} />
          )}
        </button>
      </div>
    </div>
  );
}

function CodeBlock({ code, title = "Payload Script" }: { code: string; title?: string }) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="relative overflow-hidden rounded-[14px] border border-black/[0.08] bg-[#1c2621] text-white">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.08] bg-black/20 text-[11px] font-mono text-white/60">
        <span>{title}</span>
        <button
          type="button"
          onClick={copy}
          className="flex items-center gap-1 text-white/70 hover:text-white transition-colors"
        >
          {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="p-3.5 text-[12px] font-mono overflow-x-auto text-[#d6e87c] leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

export default function IntegrationsPage() {
  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full pb-16">
      {/* ── 1. Masthead ── */}
      <header className="flex flex-col gap-1.5 pt-1">
        <p className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-[#6f7a73]">
          STUDIO CONNECTIVITY
        </p>
        <h1 className="font-heading text-[1.85rem] sm:text-[2.25rem] font-extrabold tracking-tight text-[#1b4332] leading-tight">
          Integrations &amp; Webhooks
        </h1>
        <p className="text-[14px] text-[#6f7a73] max-w-2xl leading-relaxed">
          Manage live webhook connections, database sync, zero-egress asset storage, and third-party
          automations across your e-commerce stack.
        </p>
      </header>

      {/* ── 2. Active Infrastructure Overview Bar ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-[16px] border border-black/[0.06] bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#6f7a73]">Storage</span>
            <span className="size-2 rounded-full bg-emerald-500" />
          </div>
          <p className="mt-1 font-semibold text-[14px] text-[#1c2621]">Cloudflare R2</p>
          <span className="text-[11px] text-[#6f7a73]">Zero egress fees</span>
        </div>

        <div className="rounded-[16px] border border-black/[0.06] bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#6f7a73]">Database</span>
            <span className="size-2 rounded-full bg-emerald-500" />
          </div>
          <p className="mt-1 font-semibold text-[14px] text-[#1c2621]">Neon Serverless</p>
          <span className="text-[11px] text-[#6f7a73]">Auto-retention 7d</span>
        </div>

        <div className="rounded-[16px] border border-black/[0.06] bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#6f7a73]">Shopify</span>
            <span className="size-2 rounded-full bg-emerald-500" />
          </div>
          <p className="mt-1 font-semibold text-[14px] text-[#1c2621]">Webhooks Active</p>
          <span className="text-[11px] text-[#6f7a73]">products/create</span>
        </div>

        <div className="rounded-[16px] border border-black/[0.06] bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#6f7a73]">Airtable</span>
            <span className="size-2 rounded-full bg-emerald-500" />
          </div>
          <p className="mt-1 font-semibold text-[14px] text-[#1c2621]">Read-Only Sync</p>
          <span className="text-[11px] text-[#6f7a73]">Live link writeback</span>
        </div>
      </div>

      {/* ── 3. Cloudflare R2 Media Backend (Primary) ── */}
      <section className="rounded-[22px] border border-black/[0.06] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
              <Cloud size={20} strokeWidth={1.5} />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-[#1c2621]">
                Cloudflare R2 Storage (Zero Egress CDN)
              </h2>
              <p className="text-[12.5px] text-[#6f7a73]">
                High-performance S3-compatible asset storage for generated images, lifestyle renders, and UGC video clips.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 shrink-0">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            Active
          </span>
        </div>

        <div className="rounded-[14px] bg-[#fafaf8] p-4 flex flex-col gap-3 border border-black/[0.04]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="text-[11px] font-mono uppercase text-[#6f7a73] tracking-wider block">
                Target Bucket
              </span>
              <span className="font-mono text-[13px] text-[#1c2621] font-medium">alivous</span>
            </div>
            <div>
              <span className="text-[11px] font-mono uppercase text-[#6f7a73] tracking-wider block">
                Egress Bandwidth Quota
              </span>
              <span className="text-[13px] text-emerald-700 font-semibold">$0.00 / Zero quota caps</span>
            </div>
          </div>
          <CopyField
            label="Public Asset CDN Endpoint"
            value="https://pub-660b199129d54134ac991eebb5532746.r2.dev"
            mono
          />
        </div>
      </section>

      {/* ── 4. Shopify Store Webhooks ── */}
      <HubWebhookCard />

      {/* ── 5. Airtable Synchronization ── */}
      <AirtableColumnsCard />

      <AirtableWebhookCard />

      {/* ── 6. Google Drive Storage (Legacy / Deprecated) ── */}
      <DriveCard />
    </div>
  );
}

function HubWebhookCard() {
  const { data, isLoading, refetch } = useQuery<HubWebhookStatus>({
    queryKey: ["hub-webhook-status"],
    queryFn: async () => {
      const res = await fetch("/api/hub/webhooks/register");
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body as HubWebhookStatus;
    },
    staleTime: 30_000,
  });

  const [registering, setRegistering] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const registered = (data?.subscriptions ?? []).filter(
    (s) =>
      (s.topic === "PRODUCTS_CREATE" || s.topic === "PRODUCTS_UPDATE") &&
      s.callbackUrl === data?.expectedCallback
  );
  const isConnected = registered.length >= 2;

  async function register() {
    setRegistering(true);
    setResult(null);
    try {
      const res = await fetch("/api/hub/webhooks/register", { method: "POST" });
      const body = await res.json();
      if (!res.ok && res.status !== 207) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setResult(
        body.ok
          ? "Connected successfully. Products created or updated in Shopify flow directly into the Content Hub."
          : `Partial: ${(body.results ?? [])
              .map(
                (r: { topic: string; error?: string }) =>
                  `${r.topic}${r.error ? ` (${r.error})` : ""}`
              )
              .join(", ")}`
      );
      await refetch();
    } catch (e) {
      setResult((e as Error).message);
    } finally {
      setRegistering(false);
    }
  }

  return (
    <section className="rounded-[22px] border border-black/[0.06] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <Store size={20} strokeWidth={1.5} />
          </div>
          <div>
            <h2 className="text-[16px] font-semibold text-[#1c2621]">
              Shopify Webhook Listener
            </h2>
            <p className="text-[12.5px] text-[#6f7a73]">
              Automatically listens for new product publications and updates in your Shopify store.
            </p>
          </div>
        </div>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shrink-0",
            isConnected ? "bg-emerald-50 text-emerald-700" : "bg-black/[0.05] text-[#6f7a73]"
          )}
        >
          <span className={cn("size-1.5 rounded-full", isConnected ? "bg-emerald-500" : "bg-gray-400")} />
          {isConnected ? "Active" : "Not connected"}
        </span>
      </div>

      <div className="flex flex-col gap-3.5">
        {data && <CopyField label="Webhook Endpoint URL" value={data.expectedCallback} mono />}

        <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
          <button
            type="button"
            onClick={register}
            disabled={registering}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#1b4332] px-5 text-[13.5px] font-semibold text-white shadow-sm hover:bg-[#1b4332]/90 disabled:opacity-50"
          >
            <RefreshCw size={15} className={registering ? "animate-spin" : ""} />
            <span>{registering ? "Registering..." : isConnected ? "Re-sync Webhooks" : "Register Webhooks"}</span>
          </button>

          {isConnected && (
            <span className="text-[12.5px] text-emerald-700 font-medium flex items-center gap-1.5">
              <CheckCircle2 size={15} />
              <span>{registered.length} webhooks active (PRODUCTS_CREATE &amp; PRODUCTS_UPDATE)</span>
            </span>
          )}
        </div>

        {result && (
          <p className="rounded-[10px] bg-emerald-50 p-3 text-[12.5px] text-emerald-800">
            {result}
          </p>
        )}
      </div>
    </section>
  );
}

function AirtableColumnsCard() {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ProvisionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function provision() {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/hub/airtable/provision", {
        method: "POST",
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setResult(body as ProvisionResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="rounded-[22px] border border-black/[0.06] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
            <Table size={20} strokeWidth={1.5} />
          </div>
          <div>
            <h2 className="text-[16px] font-semibold text-[#1c2621]">
              Airtable Schema Provisioning
            </h2>
            <p className="text-[12.5px] text-[#6f7a73]">
              Automatically provision all 18 Content Hub columns in your Airtable base without touching existing data.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-[#6f7a73]">
          One click safely writes the necessary columns (*SKU, Dimensions, Clean Angles, Generated Status, Shopify Live URL*)
          with the exact required types. Existing records are 100% preserved.
        </p>

        <div className="pt-1">
          <button
            type="button"
            onClick={provision}
            disabled={running}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[#1b4332] px-5 text-[13.5px] font-semibold text-white shadow-sm hover:bg-[#1b4332]/90 disabled:opacity-50"
          >
            <RefreshCw size={15} className={running ? "animate-spin" : ""} />
            <span>{running ? "Provisioning..." : "Provision Airtable Columns"}</span>
          </button>
        </div>

        {error && (
          <p className="rounded-[10px] bg-red-50 p-3 text-[12.5px] text-red-700">
            {error}
          </p>
        )}

        {result && (
          <div className="rounded-[12px] bg-[#fafaf8] border border-black/[0.06] p-3.5 text-[12.5px] flex flex-col gap-1.5">
            <p className="font-semibold text-[#1c2621]">
              Base Table &ldquo;{result.tableName}&rdquo; &middot; {result.created.length} created, {result.skipped.length} existing
            </p>
            {result.created.length > 0 && (
              <p className="text-emerald-700">
                Added: {result.created.join(", ")}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function AirtableWebhookCard() {
  const { data, isLoading } = useQuery<AirtableWebhookInfo>({
    queryKey: ["airtable-webhook-info"],
    queryFn: async () => {
      const res = await fetch("/api/hub/airtable/webhook-info");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as AirtableWebhookInfo;
    },
  });

  return (
    <section className="rounded-[22px] border border-black/[0.06] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-purple-50 text-purple-700">
          <Code2 size={20} strokeWidth={1.5} />
        </div>
        <div>
          <h2 className="text-[16px] font-semibold text-[#1c2621]">
            Airtable Webhook Trigger
          </h2>
          <p className="text-[12.5px] text-[#6f7a73]">
            Trigger automated scraping and studio image generation directly when a row is marked in Airtable.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        {data && (
          <>
            <CopyField label="Webhook URL (Method: POST)" value={data.url} mono />
            <CopyField label="Authentication Header" value={data.header} mono />
            {data.secretConfigured && (
              <CopyField label="Header Secret" value={data.secret} mono secret />
            )}
            <CodeBlock
              title="Airtable Automation POST Body"
              code={`{\n  "recordId": "{{Record ID}}",\n  "fields": {\n    "url1688": "{{1688 URL}}",\n    "urlAmazon": "{{Amazon URL}}"\n  }\n}`}
            />
          </>
        )}
      </div>
    </section>
  );
}

function DriveCard() {
  return (
    <section className="rounded-[22px] border border-black/[0.06] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-gray-100 text-gray-500">
            <HardDrive size={20} strokeWidth={1.5} />
          </div>
          <div>
            <h2 className="text-[16px] font-semibold text-[#1c2621]">
              Google Drive Storage
            </h2>
            <p className="text-[12.5px] text-[#6f7a73]">
              Superseded by Cloudflare R2 for zero egress fees and high-speed global delivery.
            </p>
          </div>
        </div>
        <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[#6f7a73]">
          Superseded by R2
        </span>
      </div>

      <p className="text-[12.5px] text-[#6f7a73]">
        All product media files are now safely uploaded directly to <strong>Cloudflare R2</strong>,
        completely removing Google Drive account quotas, rate limits, and egress costs.
      </p>
    </section>
  );
}
