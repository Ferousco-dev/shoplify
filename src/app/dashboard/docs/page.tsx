"use client";

import React, { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import {
  BookOpen,
  Search,
  Code2,
  Copy,
  Check,
  ChevronRight,
  ExternalLink,
  HardDriveDownload,
  Database,
  Sparkles,
  Store,
  Layers,
  Clock,
  Terminal,
  ShieldCheck,
  Info,
  Lightbulb,
  AlertTriangle,
  Flame,
  ArrowRight,
  ArrowLeft,
  ThumbsUp,
  ThumbsDown,
  CornerRightDown,
  FileText,
  Hash,
  Server,
  Cloud,
  CheckCircle2,
  ChevronDown,
  PlusCircle,
  Rocket,
  Zap,
  HelpCircle,
  CheckSquare,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { ICON } from "@/components/ui/iconProps";

// Tabbed Code Block Component
interface CodeSnippet {
  label: string;
  lang: string;
  code: string;
}

function CodeBlock({ snippets }: { snippets: CodeSnippet[] }) {
  const [activeTab, setActiveTab] = useState(0);
  const [copied, setCopied] = useState(false);

  const current = snippets[activeTab] || snippets[0];

  const handleCopy = () => {
    if (!current) return;
    navigator.clipboard.writeText(current.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="my-5 overflow-hidden rounded-2xl border border-black/[0.08] bg-[#1a1f1c] shadow-md">
      {/* Tab bar */}
      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#141815] px-3.5 py-2 text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {snippets.map((snip, idx) => (
            <button
              key={snip.label}
              type="button"
              onClick={() => setActiveTab(idx)}
              className={cn(
                "rounded-lg px-2.5 py-1 font-mono transition-colors shrink-0",
                activeTab === idx
                  ? "bg-white/[0.14] text-white font-semibold"
                  : "text-white/60 hover:text-white/90 hover:bg-white/[0.05]"
              )}
            >
              {snip.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.14] hover:text-white shrink-0 ml-2"
        >
          {copied ? (
            <>
              <Check size={13} className="text-emerald-400" />
              <span className="text-emerald-400 font-semibold">Copied!</span>
            </>
          ) : (
            <>
              <Copy size={13} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      {/* Code contents */}
      <div className="overflow-x-auto p-4.5 text-[13px] leading-relaxed">
        <pre className="font-mono text-[#d6e87c]">
          <code>{current.code}</code>
        </pre>
      </div>
    </div>
  );
}

// Alert Callout Component
function DocAlert({
  type = "note",
  title,
  children,
}: {
  type?: "note" | "tip" | "important" | "warning";
  title?: string;
  children: React.ReactNode;
}) {
  const styles = {
    note: {
      border: "border-blue-200 bg-blue-50/70 text-blue-950",
      icon: Info,
      iconColor: "text-blue-600",
      defaultTitle: "Note",
    },
    tip: {
      border: "border-emerald-200 bg-emerald-50/70 text-emerald-950",
      icon: Lightbulb,
      iconColor: "text-emerald-600",
      defaultTitle: "Pro Tip",
    },
    important: {
      border: "border-purple-200 bg-purple-50/70 text-purple-950",
      icon: Flame,
      iconColor: "text-purple-600",
      defaultTitle: "Important",
    },
    warning: {
      border: "border-amber-200 bg-amber-50/70 text-amber-950",
      icon: AlertTriangle,
      iconColor: "text-amber-600",
      defaultTitle: "Warning",
    },
  }[type];

  const IconComp = styles.icon;

  return (
    <div className={cn("my-5 w-full max-w-full overflow-hidden rounded-2xl border p-4 text-[14px] leading-relaxed break-words", styles.border)}>
      <div className="flex items-start gap-3">
        <IconComp size={18} className={cn("mt-0.5 shrink-0", styles.iconColor)} />
        <div className="min-w-0">
          <strong className="block font-semibold mb-1 text-[14.5px]">{title || styles.defaultTitle}</strong>
          <div className="space-y-1">{children}</div>
        </div>
      </div>
    </div>
  );
}

// 4-Stage Operator Pipeline Data (Merged from Help & Guide)
const PIPELINE_STAGES = [
  {
    number: "01",
    id: "stage-connect",
    title: "Connect Your Shopify Store",
    subtitle: "Establish an encrypted OAuth connection so generated product assets flow directly into your store catalog.",
    badge: "Prerequisite",
    icon: Store,
    primaryAction: { label: "Connect Store", href: "/dashboard/connect" },
    secondaryAction: { label: "Manage Stores", href: "/dashboard/stores" },
    checklist: [
      "Enter your `myshopify.com` store URL or custom domain in the store connection modal.",
      "Authorize the Alivio app scopes (`read_products`, `write_products`, `read_inventory`).",
      "Automatic webhook verification registers `products/create` and `products/update` event listeners.",
      "Status badge turns green: 'Connected' with live inventory sync enabled.",
    ],
    proTip: "You can manage multiple Shopify storefronts simultaneously and switch active stores with 1 click from the top status pill.",
  },
  {
    number: "02",
    id: "stage-intake",
    title: "Intake Product & Scrape Specs",
    subtitle: "Paste a 1688, Amazon, or supplier URL to ingest high-resolution raw media, physical dimensions, and SKU details.",
    badge: "Intake Stage",
    icon: PlusCircle,
    primaryAction: { label: "Add a Product", href: "/dashboard/hub/new" },
    secondaryAction: { label: "Batch CSV Import", href: "/dashboard/hub/new#csv" },
    checklist: [
      "Paste any 1688, Amazon, or Taobao listing URL into the Quick Intake bar or Hub launcher.",
      "The scraper automatically extracts product gallery images, title, description, and sizing in cm/mm.",
      "For custom items, manually override width, height, and depth so AI renders respect true physical scale.",
      "Select your primary color variant and designate the reference hero shot.",
    ],
    proTip: "Accurate physical dimensions ensure AI-generated models and hands hold the product in realistic human proportions.",
  },
  {
    number: "03",
    id: "stage-generation",
    title: "Generate AI Studio & UGC Shots",
    subtitle: "Transform single supplier photos into commercial-grade 4K studio angles, lifestyle scenes, and UGC founder videos.",
    badge: "AI Generation",
    icon: Sparkles,
    primaryAction: { label: "Explore Block Library", href: "/dashboard/library" },
    secondaryAction: { label: "View Active Jobs", href: "/dashboard/hub?status=generating" },
    checklist: [
      "The system generates the clean front angle first, ensuring subsequent angles match materials and textures.",
      "Apply Scene blocks (e.g., 'Minimalist Marble Bathroom', 'Sunlit Scandinavian Kitchen') from your library.",
      "Use Soul ID to cast a consistent founder or brand ambassador across UGC video scripts.",
      "Tune Per-Product Variables: Lifestyle usage rules, micro-focus closeups, and brand accent colors.",
    ],
    proTip: "Review each angle in the Image Review panel. Hit 'Regenerate' with natural language tweaks like 'add soft rim lighting' without changing the product form.",
  },
  {
    number: "04",
    id: "stage-publish",
    title: "Review, Quality Assurance & Live Push",
    subtitle: "Inspect side-by-side listing previews, approve asset bundles, and publish directly to Shopify and Airtable.",
    badge: "Final Push",
    icon: Rocket,
    primaryAction: { label: "Open Product Hub", href: "/dashboard/hub" },
    secondaryAction: { label: "View Active Products", href: "/dashboard/hub" },
    checklist: [
      "Open the Listing Preview to inspect images, generated SEO titles, and bullet specifications.",
      "Choose 'Draft to Shopify' to test in your admin, or 'Post to Shopify' to make it live instantly.",
      "Approved assets are pushed to Cloudflare R2 (`alivous` zero-egress bucket) and cached globally.",
      "Live Shopify CDN URLs and R2 permalinks write back into your Airtable table without touching schemas.",
    ],
    proTip: "Every pushed asset includes auto-generated accessibility alt-text optimized for Google Image Search and screen readers.",
  },
];

// Documentation Topic Section Interface
interface DocSection {
  id: string;
  category: string;
  title: string;
  shortDesc: string;
  badge: string;
  headings: { id: string; label: string }[];
  keywords: string;
  render: () => React.ReactNode;
}

export default function DocsPage() {
  const [activeId, setActiveId] = useState<string>("guide-pipeline");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [feedbackGiven, setFeedbackGiven] = useState<"up" | "down" | null>(null);
  const [expandedPipelineStage, setExpandedPipelineStage] = useState<string>("stage-connect");

  // Read URL query parameter on mount if present
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const sec = params.get("section");
      if (sec) {
        setActiveId(sec);
      }
    }
  }, []);

  // Complete Documentation Catalog (Merged Guide + Technical Deep Dives)
  const DOC_SECTIONS: DocSection[] = useMemo(
    () => [
      // 1. OPERATOR PLAYBOOK & WORKFLOW GUIDE (Merged from Help & Guide)
      {
        id: "guide-pipeline",
        category: "Operator Playbook & Guide",
        title: "Operator Playbook: 4-Stage Product Pipeline",
        shortDesc: "Complete step-by-step workflow from empty store to published 4K studio photography and UGC video sets.",
        badge: "Playbook",
        headings: [
          { id: "workflow-overview", label: "Pipeline Overview" },
          { id: "interactive-stages", label: "4-Stage Interactive Execution" },
          { id: "architectural-guarantees", label: "Architectural Guarantees" },
          { id: "operator-quick-actions", label: "Operator Quick Actions" },
        ],
        keywords: "playbook guide pipeline workflow steps connect intake generation publish stages",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              The Alivio Studio operator workflow transforms manufacturer supplier links into conversion-tested, high-converting Shopify listings. Each stage is designed for rapid execution with zero risk to existing store data.
            </p>

            <DocAlert type="tip" title="Fast-Track Workflow">
              To launch your first product in under 3 minutes, simply paste any 1688 or Amazon URL into the Quick Intake bar on your Home dashboard and toggle <strong>Auto-Run</strong> on.
            </DocAlert>

            <h3 id="interactive-stages" className="text-[18px] font-bold text-[#1b4332] pt-3">
              Interactive 4-Stage Execution
            </h3>

            {/* Interactive Stages Accordion */}
            <div className="space-y-3.5 my-4">
              {PIPELINE_STAGES.map((step) => {
                const StepIcon = step.icon;
                const isExpanded = expandedPipelineStage === step.id;

                return (
                  <div
                    key={step.id}
                    className={cn(
                      "overflow-hidden rounded-2xl border transition-all duration-200",
                      isExpanded
                        ? "border-[var(--brand-indigo)]/40 bg-[#fafaf8] shadow-sm"
                        : "border-black/[0.07] bg-white hover:border-black/[0.14]"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedPipelineStage(isExpanded ? "" : step.id)}
                      className="flex w-full items-center justify-between gap-3 p-4 text-left overflow-hidden"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          className={cn(
                            "flex size-10 shrink-0 items-center justify-center rounded-xl text-[14px] font-bold transition-colors",
                            isExpanded
                              ? "bg-[var(--brand-indigo)] text-white shadow-sm"
                              : "bg-black/[0.05] text-[#1b4332]"
                          )}
                        >
                          {step.number}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="text-[15px] font-semibold text-[#1b4332] truncate">{step.title}</h4>
                            <span className="hidden sm:inline-flex rounded-full bg-black/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-[#6f7a73]">
                              {step.badge}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[13px] text-[#6f7a73] line-clamp-1">{step.subtitle}</p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="hidden md:inline-flex text-xs font-semibold text-[var(--brand-indigo)]">
                          {isExpanded ? "Collapse" : "Open Step"}
                        </span>
                        <div
                          className={cn(
                            "flex size-7 items-center justify-center rounded-lg text-[#6f7a73] transition-transform duration-200",
                            isExpanded && "rotate-180 text-[var(--brand-indigo)]"
                          )}
                        >
                          <ChevronDown size={16} />
                        </div>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-black/[0.06] bg-white p-5 sm:p-6 space-y-5">
                        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                          <div className="lg:col-span-2 space-y-3">
                            <h5 className="text-[12px] font-bold uppercase tracking-wider text-[#6f7a73]">
                              Stage Execution Checklist
                            </h5>
                            <ul className="space-y-2">
                              {step.checklist.map((item, idx) => (
                                <li key={idx} className="flex items-start gap-2.5 text-[13.5px] text-[#3d4a43]">
                                  <CheckCircle2
                                    size={16}
                                    className="mt-0.5 shrink-0 text-emerald-600"
                                    strokeWidth={2}
                                  />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>

                            <div className="mt-3.5 rounded-xl border border-amber-200/70 bg-amber-50/70 p-3 text-[13px] text-amber-900 flex items-start gap-2.5">
                              <Sparkles size={15} className="shrink-0 text-amber-700 mt-0.5" />
                              <div>
                                <strong className="font-semibold text-amber-950">Operator Tip: </strong>
                                {step.proTip}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-col gap-4 rounded-xl border border-black/[0.06] bg-[#fafaf8] p-4">
                            <div className="space-y-1.5">
                              <div className="flex size-8 items-center justify-center rounded-lg bg-white shadow-sm text-[#1b4332]">
                                <StepIcon {...ICON} size={16} />
                              </div>
                              <h6 className="text-[13.5px] font-semibold text-[#1b4332]">Ready to run this step?</h6>
                              <p className="text-[12px] text-[#6f7a73]">
                                Launch the workspace interface for this stage.
                              </p>
                            </div>

                            <div className="flex flex-col gap-2">
                              <Link
                                href={step.primaryAction.href}
                                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-indigo)] px-3 py-2 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-[var(--brand-indigo)]/90"
                              >
                                <span>{step.primaryAction.label}</span>
                                <ArrowRight size={13} />
                              </Link>

                              {step.secondaryAction && (
                                <Link
                                  href={step.secondaryAction.href}
                                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-1.5 text-[12px] font-medium text-[#3d4a43] transition hover:bg-black/[0.03]"
                                >
                                  <span>{step.secondaryAction.label}</span>
                                  <ExternalLink size={11} className="text-[#6f7a73]" />
                                </Link>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <h3 id="architectural-guarantees" className="text-[18px] font-bold text-[#1b4332] pt-4">
              Architectural Guarantees
            </h3>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-4 space-y-1.5">
                <div className="flex size-7 items-center justify-center rounded-lg bg-white shadow-xs text-[#1b4332]">
                  <HardDriveDownload {...ICON} size={15} />
                </div>
                <h5 className="text-[13.5px] font-semibold text-[#1b4332]">Zero-Egress Storage</h5>
                <p className="text-[12.5px] leading-relaxed text-[#6f7a73]">
                  All renders, raw uploads, and thumbnails are stored in Cloudflare R2 (`alivous`) with zero egress fees.
                </p>
              </div>

              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-4 space-y-1.5">
                <div className="flex size-7 items-center justify-center rounded-lg bg-white shadow-xs text-[#1b4332]">
                  <Zap {...ICON} size={15} />
                </div>
                <h5 className="text-[13.5px] font-semibold text-[#1b4332]">Neon Serverless Postgres</h5>
                <p className="text-[12.5px] leading-relaxed text-[#6f7a73]">
                  Sub-10ms transactional state tracking with automatic connection pooling (`DATABASE_URL_POOLED`).
                </p>
              </div>

              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-4 space-y-1.5">
                <div className="flex size-7 items-center justify-center rounded-lg bg-white shadow-xs text-[#1b4332]">
                  <ShieldCheck {...ICON} size={15} />
                </div>
                <h5 className="text-[13.5px] font-semibold text-[#1b4332]">Airtable Schema Safety</h5>
                <p className="text-[12.5px] leading-relaxed text-[#6f7a73]">
                  Strictly read-only supplier intake. Writes back only live Shopify and R2 CDN links without altering schemas.
                </p>
              </div>
            </div>
          </div>
        ),
      },

      {
        id: "guide-steering",
        category: "Operator Playbook & Guide",
        title: "Prompt Steering & Per-Product Variables",
        shortDesc: "How to tune micro-focus closeups, lifestyle placement rules, brand accent colors, and Soul ID characters.",
        badge: "Steering",
        headings: [
          { id: "lifestyle-usage", label: "Lifestyle Usage Rules" },
          { id: "micro-focus", label: "Micro-Focus Closeups" },
          { id: "brand-accent", label: "Brand Accent Colors" },
          { id: "soul-id-founder", label: "Soul ID Founder Casting" },
        ],
        keywords: "steering variables lifestyle micro focus accent colour soul id ugc characters",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              Every product listing has unique physical traits. The <strong>Per-Product Variables</strong> drawer on each product hub page allows you to steer AI models without modifying global prompt templates.
            </p>

            <h3 id="lifestyle-usage" className="text-[18px] font-bold text-[#1b4332] pt-2">
              1. Lifestyle Usage Rules
            </h3>
            <p className="text-[14px] leading-relaxed text-[#6f7a73]">
              This is the single most important steer for wearables, skincare, massage tools, and accessories. By default, safety filters prevent AI models from sticking objects onto bodies. Describing exact placement overrides this generic behavior.
            </p>
            <CodeBlock
              snippets={[
                {
                  label: "Example: TENS Massager Unit",
                  lang: "text",
                  code: `Electrode pads placed directly on the bare skin of the lower back; 
wires run neatly to the control unit clipped at the waistband; 
pads sit under lifted cotton clothing against the skin.`,
                },
                {
                  label: "Example: Smart Ring",
                  lang: "text",
                  code: `Worn on the index finger of the left hand; titanium matte finish clearly visible; 
sensor LEDs faintly illuminated against the inside finger surface.`,
                },
              ]}
            />

            <h3 id="micro-focus" className="text-[18px] font-bold text-[#1b4332] pt-3">
              2. Micro-Focus 1, 2, and 3
            </h3>
            <p className="text-[14px] leading-relaxed text-[#6f7a73]">
              Instead of letting the model pick arbitrary closeup zones, specify the exact high-value details:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-[13.5px] text-[#3d4a43]">
              <li><strong>Micro-focus 1:</strong> Primary controls (e.g., <em>OLED status display and silicone power buttons</em>).</li>
              <li><strong>Micro-focus 2:</strong> Premium textures (e.g., <em>Brushed aircraft-grade aluminum bevel and laser-etched logo</em>).</li>
              <li><strong>Micro-focus 3:</strong> Connectivity & ports (e.g., <em>Gold-plated USB-C fast-charging contact pins</em>).</li>
            </ul>

            <h3 id="brand-accent" className="text-[18px] font-bold text-[#1b4332] pt-3">
              3. Brand Accent Color Override
            </h3>
            <p className="text-[14px] leading-relaxed text-[#6f7a73]">
              Lock lifestyle backgrounds to your store palette by providing a brand color name and hex code (e.g., <code className="text-xs bg-black/[0.04] px-1 py-0.5 rounded font-mono">soft sage green (#CAE8D4)</code>). Background ceramics, linens, and architectural tones will align with this tint.
            </p>
          </div>
        ),
      },

      // 2. SYSTEM ARCHITECTURE & STORAGE (Deep Technical)
      {
        id: "architecture",
        category: "Architecture & Storage",
        title: "Platform Architecture & Zero-Egress Pipeline",
        shortDesc: "End-to-end data flow across Cloudflare R2, Neon PostgreSQL, AI generation engines, and Shopify.",
        badge: "Architecture",
        headings: [
          { id: "overview", label: "Zero-Egress Philosophy" },
          { id: "pipeline", label: "Intake & Generation Pipeline" },
          { id: "flowchart", label: "System Connectivity Flow" },
          { id: "security", label: "Security & Credentials Isolation" },
        ],
        keywords: "architecture zero-egress data flow pipeline overview system r2 neon shopify airtable",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              The Alivio Studio Platform is designed to generate studio-grade commercial product imagery and UGC video assets without runaway cloud egress fees or fragile multi-tier storage setups.
            </p>

            <DocAlert type="tip" title="Zero Egress Bandwidth Policy">
              All raw product scrapes, high-resolution AI renders, and optimized thumbnails are hosted directly inside Cloudflare R2 (`alivous` bucket). Egress traffic to Shopify CDNs and client browsers is completely free of bandwidth transfer charges.
            </DocAlert>

            <h3 id="pipeline" className="text-[18px] font-bold text-[#1b4332] pt-3">
              Intake &amp; Generation Pipeline
            </h3>
            <p className="text-[14px] leading-relaxed text-[#6f7a73]">
              Every session starts with a supplier URL (1688, Amazon, Taobao) or an imported Airtable record. The pipeline processes assets through deterministic states:
            </p>

            <ol className="list-decimal pl-5 space-y-2 text-[14px] text-[#3d4a43]">
              <li>
                <strong>Raw Ingestion:</strong> The scraper fetches high-res supplier imagery, physical item dimensions in cm/mm, and metadata. Assets upload immediately to Cloudflare R2 raw paths (`raw/[sku]/...`).
              </li>
              <li>
                <strong>Neon State Tracking:</strong> A new product entity is created in Neon Serverless PostgreSQL with status <code className="text-xs bg-black/[0.04] px-1 py-0.5 rounded">intake</code> or <code className="text-xs bg-black/[0.04] px-1 py-0.5 rounded">generating</code>.
              </li>
              <li>
                <strong>Front Angle Hero Anchor:</strong> The primary clean front angle is rendered first via Gemini Imagen 3 / NanoBanana. This establishes master textures, colors, and logos.
              </li>
              <li>
                <strong>Derivative Generations:</strong> 360-degree secondary angles, lifestyle scenes, and UGC founder videos inherit visual tokens from the front hero image.
              </li>
              <li>
                <strong>Review &amp; Push:</strong> Approved shots push via Shopify Admin GraphQL to create live media attachments, and R2 permalinks write back to Airtable.
              </li>
            </ol>

            <h3 id="flowchart" className="text-[18px] font-bold text-[#1b4332] pt-4">
              Connectivity Architecture
            </h3>
            <CodeBlock
              snippets={[
                {
                  label: "Topology Flow",
                  lang: "text",
                  code: `[Supplier URL / CSV] ──► [Server Scraper] ──► [Cloudflare R2 Bucket: alivous]
                                                   │
                                                   ▼ (Zero-Egress Read)
[Shopify Storefront] ◄── [Shopify Admin API] ◄── [Alivio Studio Engine]
                                                   ▲
                                                   │ (Transactional Pooler)
                                         [Neon PostgreSQL 16]`,
                },
              ]}
            />
          </div>
        ),
      },

      {
        id: "neon-db",
        category: "Architecture & Storage",
        title: "Neon Serverless PostgreSQL",
        shortDesc: "High-performance serverless SQL database with automated connection pooling and schema migrations.",
        badge: "Database",
        headings: [
          { id: "connection-strings", label: "Connection Strings & Pooling" },
          { id: "schema", label: "Core Relational Schema" },
          { id: "client-usage", label: "TypeScript Client Pattern" },
        ],
        keywords: "neon postgres database schema sql pooling pg pool tables migration",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              Neon PostgreSQL 16 is the primary relational database for the platform. It features auto-scaling compute, instantaneous branch branching, and sub-10ms query execution via PgBouncer pooling.
            </p>

            <h3 id="connection-strings" className="text-[18px] font-bold text-[#1b4332] pt-2">
              Connection Strings &amp; Pooling
            </h3>
            <p className="text-[14px] leading-relaxed text-[#6f7a73]">
              Two connection strings are utilized: the pooled connection for serverless Next.js API routes, and the direct connection for DDL migrations.
            </p>

            <CodeBlock
              snippets={[
                {
                  label: "Environment (.env.local)",
                  lang: "bash",
                  code: `# Pooled connection string for fast serverless lambdas (PgBouncer)
DATABASE_URL="postgresql://neondb_owner:***@ep-quiet-sun-a472c1c6-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require"

# Direct connection string for DDL migrations and long-lived transactions
DATABASE_URL_DIRECT="postgresql://neondb_owner:***@ep-quiet-sun-a472c1c6.us-east-1.aws.neon.tech/neondb?sslmode=require"`,
                },
              ]}
            />

            <DocAlert type="important" title="Connection Pool Management">
              Always use `DATABASE_URL` (with `-pooler`) in Next.js Server Components and API route handlers to avoid exhausting Postgres backend connections during bursty generation queues.
            </DocAlert>

            <h3 id="schema" className="text-[18px] font-bold text-[#1b4332] pt-4">
              Core Relational Schema
            </h3>
            <p className="text-[14px] leading-relaxed text-[#6f7a73]">
              The Neon database maintains 9 specialized tables:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-[13.5px] text-[#3d4a43]">
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">stores</code>: Connected Shopify shops, offline OAuth tokens, and shop configurations.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">products</code>: Product listings, scraped dimensions, pricing, and live status.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">images</code>: All generated angles, R2 asset keys, Shopify media IDs, and approval flags.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">jobs</code>: Background rendering queue items, progress percentages, and error states.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">blocks</code>: Reusable Scene, Character, Brand, and PeelKit prompt modules.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">sync_events</code>: Webhook log auditing for Shopify and Airtable updates.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">retention_logs</code>: Records of pruned intermediate files from the 7-day GC cycle.</li>
            </ul>

            <h3 id="client-usage" className="text-[18px] font-bold text-[#1b4332] pt-4">
              TypeScript Client Implementation
            </h3>
            <CodeBlock
              snippets={[
                {
                  label: "neon-client.ts",
                  lang: "typescript",
                  code: `import { Pool, neon, neonConfig } from "@neondatabase/serverless";

// Serverless WebSocket pooling for ultra-low latency queries
export const sql = neon(process.env.DATABASE_URL!);

export async function queryProductBySku(sku: string) {
  const rows = await sql\`
    SELECT p.*, count(i.id) as image_count
    FROM products p
    LEFT JOIN images i ON p.id = i.product_id
    WHERE p.sku = \${sku}
    GROUP BY p.id
    LIMIT 1;
  \`;
  return rows[0] || null;
}`,
                },
              ]}
            />
          </div>
        ),
      },

      {
        id: "cloudflare-r2",
        category: "Architecture & Storage",
        title: "Cloudflare R2 Object Storage & CDN",
        shortDesc: "S3-compatible zero-egress asset storage bucket with global edge distribution.",
        badge: "Zero-Egress",
        headings: [
          { id: "bucket-specs", label: "Bucket Specifications" },
          { id: "s3-client", label: "S3 Client Setup" },
          { id: "cors-policy", label: "CORS Configuration" },
        ],
        keywords: "cloudflare r2 s3 bucket zero egress cdn alivous storage pub-660b199129d54134ac991eebb5532746",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              Cloudflare R2 provides unified, zero-egress S3-compatible cloud storage for all scraped source files, interim generation masks, and final high-resolution product photography.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px] my-3">
              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-3">
                <span className="text-[#6f7a73] block text-xs">Bucket Identifier</span>
                <strong className="text-[#1b4332] font-mono text-[14px]">alivous</strong>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-3">
                <span className="text-[#6f7a73] block text-xs">Public Edge Endpoint</span>
                <strong className="text-[#1b4332] font-mono text-[12px] truncate block">
                  https://pub-660b199129d54134ac991eebb5532746.r2.dev
                </strong>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-3">
                <span className="text-[#6f7a73] block text-xs">Bandwidth Egress Cost</span>
                <strong className="text-emerald-700 font-bold">$0.00 / GB (Unlimited Free Egress)</strong>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-[#fafaf8] p-3">
                <span className="text-[#6f7a73] block text-xs">S3 API Compatibility</span>
                <strong className="text-[#1b4332]">AWS SDK S3 v3 Direct Compatibility</strong>
              </div>
            </div>

            <h3 id="s3-client" className="text-[18px] font-bold text-[#1b4332] pt-4">
              S3 Client Initialization
            </h3>
            <CodeBlock
              snippets={[
                {
                  label: "r2-storage.ts",
                  lang: "typescript",
                  code: `import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export const r2 = new S3Client({
  region: "auto",
  endpoint: \`https://\${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com\`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});

export async function uploadAsset(key: string, body: Buffer, contentType: string) {
  await r2.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME || "alivous",
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
  return \`\${process.env.R2_PUBLIC_DOMAIN}/\${key}\`;
}`,
                },
              ]}
            />
          </div>
        ),
      },

      // 3. INTEGRATIONS & EXTERNAL SYNC
      {
        id: "shopify-oauth",
        category: "Integrations & APIs",
        title: "Shopify Integration & GraphQL Admin API",
        shortDesc: "Native Shopify OAuth 2.0 handshake, webhook synchronization, and media upload mutations.",
        badge: "Shopify",
        headings: [
          { id: "oauth", label: "OAuth Handshake & Scopes" },
          { id: "webhooks", label: "Webhook Event Listeners" },
          { id: "staged-uploads", label: "GraphQL Staged Media Uploads" },
        ],
        keywords: "shopify oauth webhook graphql admin api staged uploads products create update",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              The platform communicates directly with the Shopify Admin GraphQL API (2024-10 version) to ingest store catalogs and push approved photography.
            </p>

            <h3 id="oauth" className="text-[18px] font-bold text-[#1b4332] pt-2">
              OAuth Handshake &amp; Scopes
            </h3>
            <ul className="list-disc pl-5 space-y-1 text-[13.5px] text-[#3d4a43]">
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">read_products</code>: To read title, description, SKU, and existing images.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">write_products</code>: To push generated assets and update listing copy.</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">read_inventory</code>: To check variant stock levels.</li>
            </ul>

            <h3 id="staged-uploads" className="text-[18px] font-bold text-[#1b4332] pt-4">
              Publishing Assets to Shopify Live
            </h3>
            <CodeBlock
              snippets={[
                {
                  label: "productCreateMedia.graphql",
                  lang: "graphql",
                  code: `mutation ProductCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
  productCreateMedia(productId: $productId, media: $media) {
    media {
      id
      status
      ... on MediaImage {
        image { url altText }
      }
    }
    mediaUserErrors { field message }
  }
}`,
                },
              ]}
            />
          </div>
        ),
      },

      {
        id: "airtable-protocol",
        category: "Integrations & APIs",
        title: "Airtable Two-Way Protocol (Read-Only Safety)",
        shortDesc: "Zero schema alteration guarantee with automatic link polling and write-back.",
        badge: "Airtable",
        headings: [
          { id: "read-only-rule", label: "Read-Only Intake Safety" },
          { id: "write-back", label: "Write-Back Attributes" },
        ],
        keywords: "airtable base table pat schema write-back read-only supplier link sync",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              Airtable frequently acts as the collaborative source of truth for merchandising teams. Alivio adheres to a strict read-only intake protocol.
            </p>

            <DocAlert type="tip" title="Customer Schema Protection">
              The platform never creates, alters, or renames existing columns in your Airtable base. It strictly reads supplier links from existing fields and writes back live CDN links to designated columns.
            </DocAlert>

            <h3 id="write-back" className="text-[18px] font-bold text-[#1b4332] pt-3">
              Permitted Write-Back Fields
            </h3>
            <ul className="list-disc pl-5 space-y-1 text-[13.5px] text-[#3d4a43]">
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">Hub Status</code>: Set to <code className="text-xs bg-emerald-50 text-emerald-800 px-1 py-0.5 rounded">Completed</code></li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">Live Shopify URL</code>: Direct permalink to the published store listing</li>
              <li><code className="text-xs font-mono bg-black/[0.04] px-1 py-0.5 rounded">R2 CDN Assets</code>: Array of public zero-egress Cloudflare R2 links</li>
            </ul>
          </div>
        ),
      },

      {
        id: "retention-sweep",
        category: "Operations & Maintenance",
        title: "Data Retention & Storage Garbage Collection",
        shortDesc: "Automated 7-day retention policy to prune intermediate artifacts and preserve storage efficiency.",
        badge: "Maintenance",
        headings: [
          { id: "retention-policy", label: "7-Day Retention Sweep Policy" },
          { id: "sweep-endpoint", label: "Automated Maintenance Endpoint" },
        ],
        keywords: "retention sweep gc garbage collection prune 7-day storage cost cron",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              Generating multiple variations across color variants produces transient intermediate artifacts (segmentation masks, depth maps, rejected drafts). The automated sweep ensures lean storage operations.
            </p>

            <DocAlert type="important" title="Protected Master Assets">
              Approved product photographs, live Shopify master images, and reference hero photographs are permanently protected with the <code className="text-xs font-mono">is_protected=true</code> flag and are never deleted by the automated sweep.
            </DocAlert>

            <h3 id="sweep-endpoint" className="text-[18px] font-bold text-[#1b4332] pt-3">
              Automated Maintenance Cron Trigger
            </h3>
            <CodeBlock
              snippets={[
                {
                  label: "cURL (Sweep Trigger)",
                  lang: "bash",
                  code: `curl -X POST https://<your-app-domain>/api/hub/jobs/sweep \\
  -H "Authorization: Bearer \${CRON_SECRET}" \\
  -H "Content-Type: application/json"`,
                },
                {
                  label: "Response JSON",
                  lang: "json",
                  code: `{
  "ok": true,
  "prunedCount": 42,
  "bytesReclaimed": 184592000,
  "elapsedMs": 482,
  "timestamp": "2026-10-30T11:20:00Z"
}`,
                },
              ]}
            />
          </div>
        ),
      },

      {
        id: "api-reference",
        category: "Operations & Maintenance",
        title: "REST API & Webhook Reference",
        shortDesc: "Complete endpoint definitions for intake, generation status, and catalog synchronization.",
        badge: "API Reference",
        headings: [
          { id: "health-endpoint", label: "GET /api/hub/health" },
          { id: "intake-endpoint", label: "POST /api/hub/analyse" },
        ],
        keywords: "api endpoints rest webhooks swagger health analyse sweep curl",
        render: () => (
          <div className="space-y-6">
            <p className="text-[15px] leading-relaxed text-[#3d4a43]">
              The Alivio Studio internal REST API handles product intake, async generation status polling, and health probes.
            </p>

            <h3 id="health-endpoint" className="text-[18px] font-bold text-[#1b4332] pt-2">
              Health &amp; Diagnostic Probe
            </h3>
            <div className="inline-flex items-center gap-2 rounded-lg bg-black/[0.04] px-3 py-1 font-mono text-xs font-semibold text-[#1b4332]">
              <span className="text-emerald-700 font-bold">GET</span>
              <span>/api/hub/health</span>
            </div>
            <CodeBlock
              snippets={[
                {
                  label: "Response 200 OK",
                  lang: "json",
                  code: `{
  "status": "healthy",
  "database": "neon_postgres_connected",
  "storage": "cloudflare_r2_active",
  "r2Bucket": "alivous",
  "latencyMs": 8,
  "version": "2.4.0"
}`,
                },
              ]}
            />
          </div>
        ),
      },
    ],
    [expandedPipelineStage]
  );

  // Search filtering
  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return DOC_SECTIONS;
    return DOC_SECTIONS.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.shortDesc.toLowerCase().includes(q) ||
        s.keywords.toLowerCase().includes(q)
    );
  }, [DOC_SECTIONS, searchQuery]);

  // Current active section
  const currentSection = useMemo(() => {
    return (
      DOC_SECTIONS.find((s) => s.id === activeId) ||
      filteredSections[0] ||
      DOC_SECTIONS[0]
    );
  }, [DOC_SECTIONS, activeId, filteredSections]);

  // Group sections by category for the sidebar
  const categories = useMemo(() => {
    const map = new Map<string, DocSection[]>();
    filteredSections.forEach((s) => {
      if (!map.has(s.category)) map.set(s.category, []);
      map.get(s.category)!.push(s);
    });
    return Array.from(map.entries());
  }, [filteredSections]);

  // Next / Previous calculation
  const currentIndex = DOC_SECTIONS.findIndex((s) => s.id === currentSection.id);
  const prevSection = currentIndex > 0 ? DOC_SECTIONS[currentIndex - 1] : null;
  const nextSection = currentIndex < DOC_SECTIONS.length - 1 ? DOC_SECTIONS[currentIndex + 1] : null;

  // Scroll to anchor
  const scrollToAnchor = (anchorId: string) => {
    const el = document.getElementById(anchorId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="w-full pb-16">
      {/* Portal Top Header */}
      <div className="mb-8 border-b border-black/[0.06] pb-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-[var(--brand-lavender)] px-3 py-1 text-xs font-semibold uppercase tracking-wider text-[var(--brand-indigo)]">
              <BookOpen size={13} className="shrink-0" />
              Unified Knowledge Base &amp; Operator Manual
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#1b4332] sm:text-3xl">
              Operator Guide &amp; Technical Documentation
            </h1>
            <p className="mt-1 text-[14.5px] text-[#6f7a73]">
              Merged walkthrough of the 4-stage product pipeline, prompt steering, Neon Postgres, Cloudflare R2, and Shopify APIs.
            </p>
          </div>

          <div className="flex items-center gap-2 mt-4 sm:mt-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
              System Status: Operational
            </span>
          </div>
        </div>
      </div>

      {/* Spacious 3-Column Flex Layout (Fixed Rails, Fluid Center) */}
      <div className="flex flex-col lg:flex-row items-start gap-10 w-full">
        {/* Left Column: Navigation Sidebar — sticky on the aside itself so it never scrolls away */}
        <aside className="hidden lg:block lg:w-[290px] shrink-0 sticky top-4 self-start">
          <div className="flex flex-col gap-5 rounded-[22px] border border-black/[0.07] bg-[#fafaf8] p-5 shadow-[0_2px_8px_rgba(0,0,0,0.05)]" style={{ maxHeight: "calc(100vh - 2rem)", overflowY: "auto" }}>
            {/* Search Input */}
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6f7a73]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search topics, keys, APIs..."
                className="w-full rounded-xl border border-black/[0.08] bg-white py-2.5 pl-10 pr-3 text-[13px] text-[#3d4a43] placeholder-[#6f7a73]/70 shadow-inner outline-none transition focus:border-[var(--brand-indigo)] focus:ring-2 focus:ring-[var(--brand-indigo)]/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#6f7a73] hover:text-[#1b4332]"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Nav Categories */}
            <nav className="flex flex-col gap-5">
              {categories.map(([category, items]) => (
                <div key={category} className="flex flex-col gap-1">
                  <h4 className="mb-1 px-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#9aaa9f]">
                    {category}
                  </h4>
                  <ul className="flex flex-col gap-0.5">
                    {items.map((sec) => {
                      const isCurrent = sec.id === currentSection.id;
                      return (
                        <li key={sec.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveId(sec.id);
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                            className={cn(
                              "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[13.5px] leading-snug transition-colors",
                              isCurrent
                                ? "bg-[var(--brand-lavender)]/80 font-semibold text-[var(--brand-ink)] shadow-xs"
                                : "text-[#3d4a43] hover:bg-black/[0.04]"
                            )}
                          >
                            <span className="line-clamp-2">{sec.title}</span>
                            <ChevronRight
                              size={14}
                              className={cn(
                                "shrink-0 transition-transform",
                                isCurrent
                                  ? "text-[var(--brand-indigo)] translate-x-0.5"
                                  : "text-[#6f7a73]/30"
                              )}
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}

              {filteredSections.length === 0 && (
                <div className="px-2 py-4 text-center text-xs text-[#6f7a73]">
                  No documentation found matching &ldquo;{searchQuery}&rdquo;.
                </div>
              )}
            </nav>

            {/* Quick External Links */}
            <div className="flex flex-col gap-0.5 border-t border-black/[0.06] pt-4">
              {[
                { label: "Neon Console", href: "https://console.neon.tech" },
                { label: "Cloudflare Dashboard", href: "https://dash.cloudflare.com" },
                { label: "Shopify Partners", href: "https://partners.shopify.com" },
              ].map(({ label, href }) => (
                <a
                  key={href}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg px-3 py-2 text-[12.5px] text-[#6f7a73] transition hover:bg-black/[0.04] hover:text-[#1b4332]"
                >
                  <span>{label}</span>
                  <ExternalLink size={12} />
                </a>
              ))}
            </div>
          </div>
        </aside>

        {/* Center Column: Fluid Main Article (Spacious, 800px-1000px) */}
        <main className="flex-1 min-w-0">
          <article className="overflow-hidden rounded-[24px] border border-black/[0.06] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.03)] sm:p-12">
            {/* Breadcrumb & Category Badge */}
            <div className="flex items-center gap-2 text-xs text-[#6f7a73]">
              <span>Knowledge Base</span>
              <ChevronRight size={12} />
              <span>{currentSection.category}</span>
              <ChevronRight size={12} />
              <span className="font-semibold text-[var(--brand-indigo)]">{currentSection.badge}</span>
            </div>

            {/* Article Title & Lead */}
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-[#1b4332] sm:text-3xl">
              {currentSection.title}
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-[#6f7a73] border-b border-black/[0.06] pb-5">
              {currentSection.shortDesc}
            </p>

            {/* Dynamic Section Body */}
            <div className="mt-6 prose prose-slate max-w-none">
              {currentSection.render()}
            </div>

            {/* Was this helpful feedback? */}
            <div className="mt-10 flex flex-col gap-3 rounded-2xl border border-black/[0.06] bg-[#fafaf8] p-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs font-medium text-[#6f7a73]">
                Was this guide article helpful?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFeedbackGiven("up")}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg border border-black/[0.08] px-3 py-1.5 text-xs font-medium transition",
                    feedbackGiven === "up"
                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                      : "bg-white text-[#3d4a43] hover:bg-black/[0.03]"
                  )}
                >
                  <ThumbsUp size={13} />
                  <span>Yes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFeedbackGiven("down")}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg border border-black/[0.08] px-3 py-1.5 text-xs font-medium transition",
                    feedbackGiven === "down"
                      ? "bg-amber-100 text-amber-800 border-amber-300"
                      : "bg-white text-[#3d4a43] hover:bg-black/[0.03]"
                  )}
                >
                  <ThumbsDown size={13} />
                  <span>No</span>
                </button>
              </div>
            </div>

            {/* Previous / Next Article Navigation */}
            <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 pt-6 border-t border-black/[0.06]">
              {prevSection ? (
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(prevSection.id);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="flex flex-col items-start rounded-xl border border-black/[0.08] p-3.5 text-left transition hover:border-[var(--brand-indigo)] hover:bg-[#fafaf8]"
                >
                  <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#6f7a73]">
                    <ArrowLeft size={11} /> Previous Topic
                  </span>
                  <span className="mt-1 text-[13.5px] font-semibold text-[#1b4332] line-clamp-1">
                    {prevSection.title}
                  </span>
                </button>
              ) : (
                <div />
              )}

              {nextSection ? (
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(nextSection.id);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="flex flex-col items-end rounded-xl border border-black/[0.08] p-3.5 text-right transition hover:border-[var(--brand-indigo)] hover:bg-[#fafaf8]"
                >
                  <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#6f7a73]">
                    Next Topic <ArrowRight size={11} />
                  </span>
                  <span className="mt-1 text-[13.5px] font-semibold text-[#1b4332] line-clamp-1">
                    {nextSection.title}
                  </span>
                </button>
              ) : (
                <div />
              )}
            </div>
          </article>
        </main>

        {/* Right Column: Sleek "On This Page" Table of Contents (210px, hidden on tablet) */}
        <aside className="hidden xl:block w-[210px] shrink-0 sticky top-4 self-start">
          <div className="space-y-3.5 rounded-[22px] border border-black/[0.06] bg-[#fafaf8] p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#6f7a73]">
              <Hash size={13} />
              <span>On This Page</span>
            </div>

            <ul className="space-y-1 text-[12.5px]">
              {currentSection.headings.map((heading) => (
                <li key={heading.id}>
                  <button
                    type="button"
                    onClick={() => scrollToAnchor(heading.id)}
                    className="block w-full rounded-lg px-2.5 py-1.5 text-left text-[#3d4a43] transition-colors hover:bg-black/[0.04] hover:text-[var(--brand-indigo)]"
                  >
                    {heading.label}
                  </button>
                </li>
              ))}
            </ul>

            <div className="border-t border-black/[0.06] pt-3">
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                className="flex items-center gap-1.5 text-xs text-[#6f7a73] hover:text-[#1b4332] transition"
              >
                <CornerRightDown size={13} className="rotate-180" />
                <span>Scroll to top</span>
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
