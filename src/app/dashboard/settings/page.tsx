"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  SlidersHorizontal,
  Workflow,
  Cpu,
  Database,
  Bell,
  Eye,
  EyeOff,
  Check,
  AlertCircle,
  Send,
  Radio,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Store,
  Loader2,
  Save,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { ICON } from "@/components/ui/iconProps";
import { enablePushNotifications } from "@/lib/push-client";
import { Select } from "@/components/ui/Select";

type TabId = "workflow" | "ai" | "integrations" | "notifications";

type Credentials = {
  anthropicApiKey: string;
  geminiApiKey: string;
  higgsfieldApiKey: string;
  higgsfieldSecret: string;
  googleSerpApiKey: string;
  storeUrl: string;
  airtablePat: string;
  airtableBaseId: string;
  airtableTableId: string;
};

type Preferences = {
  lowEnergyMode: boolean;
  targetMarket: string;
};

const PREFS_KEY = "alivio.preferences";

const AUTO_OPTIONS = [
  {
    value: "off",
    label: "Review first",
    hint: "Every image waits in Review for you to inspect and approve.",
    badge: "Recommended",
  },
  {
    value: "draft",
    label: "Auto-save as draft",
    hint: "Approved angle shots automatically upload to Shopify as unpublished drafts.",
    badge: "Fast",
  },
  {
    value: "live",
    label: "Auto-publish live",
    hint: "Instantly publishes approved listings straight to your live store.",
    badge: "Direct",
  },
];

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<TabId>("workflow");
  const [credentials, setCredentials] = useState<Credentials>({
    anthropicApiKey: "",
    geminiApiKey: "",
    higgsfieldApiKey: "",
    higgsfieldSecret: "",
    googleSerpApiKey: "",
    storeUrl: "",
    airtablePat: "",
    airtableBaseId: "",
    airtableTableId: "",
  });
  const [preferences, setPreferences] = useState<Preferences>({
    lowEnergyMode: false,
    targetMarket: "United States & Canada",
  });
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [submitStatus, setSubmitStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");

  // Workflow auto_publish
  const [autoPublish, setAutoPublish] = useState("off");
  const [hubConfig, setHubConfig] = useState<Record<string, unknown>>({});
  const [hubConfigBusy, setHubConfigBusy] = useState(false);
  const [hubConfigMsg, setHubConfigMsg] = useState<string | null>(null);

  // Notification state
  const [notifyEmail, setNotifyEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [testPushBusy, setTestPushBusy] = useState(false);

  // Load existing credentials & preferences
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.preferences) setPreferences(parsed.preferences);
        if (parsed.credentials) {
          setCredentials((c) => ({
            ...c,
            googleSerpApiKey: parsed.credentials.googleSerpApiKey ?? "",
            storeUrl: parsed.credentials.storeUrl ?? "",
          }));
        }
      }
    } catch {
      /* ignore storage errors */
    }

    // Load server settings
    fetch("/api/settings/update")
      .then((r) => r.json())
      .then((b) => {
        if (b.notifyEmail) setNotifyEmail(b.notifyEmail);
      })
      .catch(() => {});

    fetch("/api/hub/settings")
      .then((r) => r.json())
      .then((b) => {
        const cfg = (b.config as Record<string, unknown>) ?? {};
        setHubConfig(cfg);
        if (typeof cfg.auto_publish === "string") setAutoPublish(cfg.auto_publish);
      })
      .catch(() => {});
  }, []);

  const handleCredentialChange = (key: keyof Credentials, value: string) => {
    setCredentials((prev) => ({ ...prev, [key]: value }));
  };

  const toggleSecret = (key: string) => {
    setShowSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const chooseAutoPublish = async (val: string) => {
    setAutoPublish(val);
    setHubConfigBusy(true);
    setHubConfigMsg(null);
    try {
      const res = await fetch("/api/hub/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: { ...hubConfig, auto_publish: val } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setHubConfig((c) => ({ ...c, auto_publish: val }));
      setHubConfigMsg("Publishing mode saved.");
      setTimeout(() => setHubConfigMsg(null), 3000);
    } catch (e) {
      setHubConfigMsg((e as Error).message);
    } finally {
      setHubConfigBusy(false);
    }
  };

  const saveEmailNotification = async () => {
    setEmailBusy(true);
    setEmailMsg(null);
    try {
      const res = await fetch("/api/settings/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifyEmail: notifyEmail.trim() }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setEmailMsg(notifyEmail.trim() ? "Saved! Notifications will send to this address." : "Email notifications turned off.");
      setTimeout(() => setEmailMsg(null), 3500);
    } catch (e) {
      setEmailMsg((e as Error).message);
    } finally {
      setEmailBusy(false);
    }
  };

  const sendTestPushNotification = async () => {
    setTestPushBusy(true);
    setPushMsg(null);
    try {
      const res = await fetch("/api/hub/push-tokens/test", { method: "POST" });
      const r = await res.json();
      if (r.ok) {
        setPushMsg(`Test alert dispatched to ${r.delivered} device${r.delivered === 1 ? "" : "s"}.`);
      } else if (r.reason === "no_tokens") {
        setPushMsg("No devices registered yet. Click “Enable device push” first.");
      } else {
        setPushMsg(r.message || "Push service notice: check Firebase config.");
      }
      setTimeout(() => setPushMsg(null), 4000);
    } catch (e) {
      setPushMsg((e as Error).message);
    } finally {
      setTestPushBusy(false);
    }
  };

  const onSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setSubmitStatus("submitting");
      setErrorMessage("");

      try {
        const res = await fetch("/api/settings/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            anthropicApiKey: credentials.anthropicApiKey || undefined,
            geminiApiKey: credentials.geminiApiKey || undefined,
            higgsfieldApiKey: credentials.higgsfieldApiKey || undefined,
            higgsfieldSecret: credentials.higgsfieldSecret || undefined,
            airtablePat: credentials.airtablePat || undefined,
            airtableBaseId: credentials.airtableBaseId || undefined,
            airtableTableId: credentials.airtableTableId || undefined,
          }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);

        localStorage.setItem(
          PREFS_KEY,
          JSON.stringify({
            preferences,
            credentials: {
              googleSerpApiKey: credentials.googleSerpApiKey,
              storeUrl: credentials.storeUrl,
            },
          })
        );

        setSubmitStatus("success");
        setTimeout(() => setSubmitStatus("idle"), 3000);
      } catch (err) {
        setErrorMessage((err as Error).message);
        setSubmitStatus("error");
      }
    },
    [credentials, preferences]
  );

  const tabs: { id: TabId; label: string; Icon: React.ComponentType<any> }[] = [
    { id: "workflow", label: "Workflow & Auto-Push", Icon: Workflow },
    { id: "ai", label: "AI Engines & Keys", Icon: Cpu },
    { id: "integrations", label: "Shopify & Airtable", Icon: Database },
    { id: "notifications", label: "Alerts & Notifications", Icon: Bell },
  ];

  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto pb-16">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-section-heading text-2xl text-[#1c2621] tracking-tight">
            Settings & Integrations
          </h1>
          <p className="text-[14px] text-[#6f7a73] mt-1">
            Configure generation pipelines, provider tokens, and Shopify store sync.
          </p>
        </div>

        {/* Global Save Button */}
        <button
          type="button"
          onClick={onSubmit}
          disabled={submitStatus === "submitting"}
          className={cn(
            "inline-flex items-center justify-center gap-2 h-10 px-5 rounded-[12px] bg-[#486646] text-white text-[14px] font-medium shadow-sm transition-all hover:bg-[#3d573b] active:scale-[0.98] disabled:opacity-60",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#486646]"
          )}
        >
          {submitStatus === "submitting" ? (
            <>
              <Loader2 className="animate-spin" size={16} />
              Saving...
            </>
          ) : submitStatus === "success" ? (
            <>
              <Check size={16} />
              Saved
            </>
          ) : (
            <>
              <Save size={16} />
              Save Settings
            </>
          )}
        </button>
      </div>

      {/* Status Feedback Banner */}
      {submitStatus === "success" && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-[14px] bg-[#486646]/10 border border-[#486646]/20 text-[#274226] text-[14px]">
          <Check size={16} className="text-[#486646] shrink-0" />
          <span>All settings and credentials have been updated successfully.</span>
        </div>
      )}
      {submitStatus === "error" && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-[14px] bg-red-50 border border-red-200 text-red-700 text-[14px]">
          <AlertCircle size={16} className="text-red-600 shrink-0" />
          <span>{errorMessage || "Failed to update settings. Please check your credentials."}</span>
        </div>
      )}

      {/* Segmented Tab Navigation matching Testflow styling */}
      <div className="flex items-center gap-1.5 p-1 rounded-[16px] bg-[#f0eee9] border border-black/[0.04] overflow-x-auto">
        {tabs.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={cn(
                "flex items-center gap-2 h-9 px-3.5 rounded-[12px] text-[13.5px] font-medium transition-all shrink-0 select-none",
                active
                  ? "bg-white text-[#1c2621] shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
                  : "text-[#6f7a73] hover:text-[#1c2621] hover:bg-black/[0.03]"
              )}
            >
              <Icon {...ICON} size={15} className={active ? "text-[#486646]" : "text-[#6f7a73]"} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* ─────────────────── TAB 1: WORKFLOW & AUTO-PUSH ─────────────────── */}
      {activeTab === "workflow" && (
        <div className="flex flex-col gap-5">
          {/* Main Card */}
          <div className="flex flex-col rounded-[24px] border border-black/[0.06] bg-[#fafaf8] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] gap-5">
            <div>
              <div className="flex items-center gap-2">
                <Workflow {...ICON} className="text-[#486646]" />
                <h2 className="text-[16px] font-semibold text-[#1c2621]">
                  When Images Are Ready
                </h2>
              </div>
              <p className="text-[13.5px] text-[#6f7a73] mt-1">
                Choose the default behaviour when an AI image set finishes generating.
              </p>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              {AUTO_OPTIONS.map((opt) => {
                const selected = autoPublish === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => chooseAutoPublish(opt.value)}
                    disabled={hubConfigBusy}
                    className={cn(
                      "flex flex-col text-left p-4 rounded-[16px] border transition-all relative",
                      selected
                        ? "border-[#486646] bg-white shadow-sm ring-1 ring-[#486646]"
                        : "border-black/[0.06] bg-white hover:border-black/[0.12] hover:bg-black/[0.01]"
                    )}
                  >
                    <div className="flex items-center justify-between w-full mb-2">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-full text-[10.5px] font-semibold uppercase tracking-wider",
                          selected
                            ? "bg-[#486646]/10 text-[#486646]"
                            : "bg-black/[0.04] text-[#6f7a73]"
                        )}
                      >
                        {opt.badge}
                      </span>
                      {selected && <Check size={16} className="text-[#486646]" />}
                    </div>
                    <p className="text-[14.5px] font-semibold text-[#1c2621]">{opt.label}</p>
                    <p className="text-[12.5px] text-[#6f7a73] mt-1 leading-snug">{opt.hint}</p>
                  </button>
                );
              })}
            </div>
            {hubConfigMsg && (
              <p className="text-[13px] text-[#486646] font-medium">{hubConfigMsg}</p>
            )}
          </div>

          {/* Preferences Card */}
          <div className="flex flex-col rounded-[24px] border border-black/[0.06] bg-[#fafaf8] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] gap-5">
            <div>
              <div className="flex items-center gap-2">
                <SlidersHorizontal {...ICON} className="text-[#486646]" />
                <h2 className="text-[16px] font-semibold text-[#1c2621]">General Preferences</h2>
              </div>
              <p className="text-[13.5px] text-[#6f7a73] mt-1">
                Local environment and copy localization defaults.
              </p>
            </div>

            <div className="flex flex-col divide-y divide-black/[0.06]">
              {/* Target Market */}
              <div className="py-4 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <label htmlFor="market" className="text-[14px] font-medium text-[#1c2621] block">
                    Default Target Market
                  </label>
                  <p className="text-[12.5px] text-[#6f7a73]">
                    Used to localize spelling, tone, and measurement units in listing copy.
                  </p>
                </div>
                <div className="w-full sm:w-64">
                  <Select
                    id="market"
                    value={preferences.targetMarket}
                    onValueChange={(val) =>
                      setPreferences((prev) => ({ ...prev, targetMarket: val }))
                    }
                    size="sm"
                    rounded="md"
                    options={[
                      { value: "United States & Canada", label: "United States & Canada" },
                      { value: "North America", label: "North America" },
                      { value: "United Kingdom & Europe", label: "United Kingdom & Europe" },
                      { value: "Australia & New Zealand", label: "Australia & New Zealand" },
                      { value: "Global", label: "Global" },
                    ]}
                  />
                </div>
              </div>

              {/* Low Energy Mode */}
              <div className="py-4 last:pb-0 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[14px] font-medium text-[#1c2621]">Low Energy Mode</p>
                  <p className="text-[12.5px] text-[#6f7a73]">
                    Reduces heavy animations and simplifies the interface.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={preferences.lowEnergyMode}
                  onClick={() =>
                    setPreferences((prev) => ({ ...prev, lowEnergyMode: !prev.lowEnergyMode }))
                  }
                  className={cn(
                    "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                    preferences.lowEnergyMode ? "bg-[#486646]" : "bg-black/[0.12]"
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-sm",
                      preferences.lowEnergyMode ? "translate-x-6" : "translate-x-1"
                    )}
                  />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────── TAB 2: AI ENGINES & KEYS ─────────────────── */}
      {activeTab === "ai" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col rounded-[24px] border border-black/[0.06] bg-[#fafaf8] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] gap-5">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles {...ICON} className="text-[#486646]" />
                <h2 className="text-[16px] font-semibold text-[#1c2621]">AI Model API Keys</h2>
              </div>
              <p className="text-[13.5px] text-[#6f7a73] mt-1">
                Keys configured in <code className="bg-black/[0.05] px-1.5 py-0.5 rounded text-[12px]">.env.local</code> act as fallbacks. Enter custom keys below if you want to override per store.
              </p>
            </div>

            <div className="space-y-4">
              {/* Anthropic Claude */}
              <div className="flex flex-col gap-1.5 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-medium text-[#1c2621]">Anthropic Claude API Key</span>
                  <span className="text-[12px] text-[#6f7a73]">Powers copy & QA grading</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type={showSecrets.anthropic ? "text" : "password"}
                    value={credentials.anthropicApiKey}
                    onChange={(e) => handleCredentialChange("anthropicApiKey", e.target.value)}
                    placeholder="sk-ant-api03-••••••••••••"
                    autoComplete="off"
                    className="flex-1 h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] placeholder:text-[#a0a6a2] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                  />
                  <button
                    type="button"
                    onClick={() => toggleSecret("anthropic")}
                    className="size-9 rounded-[10px] border border-black/[0.08] bg-white flex items-center justify-center text-[#6f7a73] hover:bg-black/[0.04]"
                  >
                    {showSecrets.anthropic ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              {/* Google Gemini */}
              <div className="flex flex-col gap-1.5 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-medium text-[#1c2621]">Google Gemini API Key</span>
                  <span className="text-[12px] text-[#6f7a73]">Powers Nano Banana Pro & Vision</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type={showSecrets.gemini ? "text" : "password"}
                    value={credentials.geminiApiKey}
                    onChange={(e) => handleCredentialChange("geminiApiKey", e.target.value)}
                    placeholder="AIzaSy••••••••••••"
                    autoComplete="off"
                    className="flex-1 h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] placeholder:text-[#a0a6a2] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                  />
                  <button
                    type="button"
                    onClick={() => toggleSecret("gemini")}
                    className="size-9 rounded-[10px] border border-black/[0.08] bg-white flex items-center justify-center text-[#6f7a73] hover:bg-black/[0.04]"
                  >
                    {showSecrets.gemini ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              {/* Higgsfield API Key & Secret */}
              <div className="flex flex-col gap-3 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-medium text-[#1c2621]">Higgsfield Cinematic Studio</span>
                  <a
                    href="https://cloud.higgsfield.ai"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] text-[#486646] hover:underline"
                  >
                    cloud.higgsfield.ai
                    <ExternalLink size={12} />
                  </a>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-[#6f7a73]">API Key</label>
                    <input
                      type={showSecrets.higgsKey ? "text" : "password"}
                      value={credentials.higgsfieldApiKey}
                      onChange={(e) => handleCredentialChange("higgsfieldApiKey", e.target.value)}
                      placeholder="Key UUID"
                      className="h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-[#6f7a73]">API Secret</label>
                    <input
                      type={showSecrets.higgsSecret ? "text" : "password"}
                      value={credentials.higgsfieldSecret}
                      onChange={(e) => handleCredentialChange("higgsfieldSecret", e.target.value)}
                      placeholder="Secret Hash"
                      className="h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                    />
                  </div>
                </div>
              </div>

              {/* Google SERP */}
              <div className="flex flex-col gap-1.5 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-medium text-[#1c2621]">Google SERP API Key</span>
                  <span className="text-[12px] text-[#6f7a73]">Optional market intelligence</span>
                </div>
                <input
                  type={showSecrets.serp ? "text" : "password"}
                  value={credentials.googleSerpApiKey}
                  onChange={(e) => handleCredentialChange("googleSerpApiKey", e.target.value)}
                  placeholder="SERP API Key"
                  className="h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────── TAB 3: SHOPIFY & AIRTABLE ─────────────────── */}
      {activeTab === "integrations" && (
        <div className="flex flex-col gap-5">
          {/* Shopify Connection Card */}
          <div className="flex flex-col rounded-[24px] border border-black/[0.06] bg-[#fafaf8] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] gap-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Store {...ICON} className="text-[#486646]" />
                  <h2 className="text-[16px] font-semibold text-[#1c2621]">Shopify Store</h2>
                </div>
                <p className="text-[13.5px] text-[#6f7a73] mt-1">
                  Connect your store through official OAuth to push drafts and product listings.
                </p>
              </div>

              <Link
                href="/dashboard/stores"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#486646] hover:underline shrink-0"
              >
                Manage all stores
                <ExternalLink size={13} />
              </Link>
            </div>

            <div className="flex flex-col gap-1.5 bg-white p-4 rounded-[16px] border border-black/[0.05]">
              <label htmlFor="storeUrl" className="text-[13px] font-medium text-[#1c2621]">
                Active Shopify Domain
              </label>
              <input
                id="storeUrl"
                value={credentials.storeUrl}
                onChange={(e) => handleCredentialChange("storeUrl", e.target.value)}
                placeholder="mystore.myshopify.com"
                className="h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
              />
              <p className="text-[12px] text-[#6f7a73] mt-1">
                To connect a new store or switch environments, use the{" "}
                <Link href="/dashboard/connect" className="text-[#486646] underline">
                  Connect Store
                </Link>{" "}
                flow.
              </p>
            </div>
          </div>

          {/* Airtable Card */}
          <div className="flex flex-col rounded-[24px] border border-black/[0.06] bg-[#fafaf8] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] gap-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Database {...ICON} className="text-[#486646]" />
                  <h2 className="text-[16px] font-semibold text-[#1c2621]">Airtable Sync</h2>
                </div>
                <p className="text-[13.5px] text-[#6f7a73] mt-1">
                  Safe two-way sync: read product links from Airtable and write back final live Shopify CDN links without touching schema.
                </p>
              </div>

              <Link
                href="/dashboard/integrations"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#486646] hover:underline shrink-0"
              >
                Webhook setup
                <ExternalLink size={13} />
              </Link>
            </div>

            <div className="space-y-3">
              <div className="flex flex-col gap-1 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#1c2621]">Personal Access Token (PAT)</span>
                  <span className="text-[12px] text-[#6f7a73]">Starts with pat...</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type={showSecrets.airtablePat ? "text" : "password"}
                    value={credentials.airtablePat}
                    onChange={(e) => handleCredentialChange("airtablePat", e.target.value)}
                    placeholder="pat••••••••••••"
                    className="flex-1 h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                  />
                  <button
                    type="button"
                    onClick={() => toggleSecret("airtablePat")}
                    className="size-9 rounded-[10px] border border-black/[0.08] bg-white flex items-center justify-center text-[#6f7a73] hover:bg-black/[0.04]"
                  >
                    {showSecrets.airtablePat ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                  <span className="text-[13px] font-medium text-[#1c2621]">Base ID</span>
                  <input
                    type="text"
                    value={credentials.airtableBaseId}
                    onChange={(e) => handleCredentialChange("airtableBaseId", e.target.value)}
                    placeholder="app••••••••••••"
                    className="h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                  />
                </div>

                <div className="flex flex-col gap-1 bg-white p-4 rounded-[16px] border border-black/[0.05]">
                  <span className="text-[13px] font-medium text-[#1c2621]">Table ID or Name</span>
                  <input
                    type="text"
                    value={credentials.airtableTableId}
                    onChange={(e) => handleCredentialChange("airtableTableId", e.target.value)}
                    placeholder="tbl•••• or Products"
                    className="h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────── TAB 4: ALERTS & NOTIFICATIONS ─────────────────── */}
      {activeTab === "notifications" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col rounded-[24px] border border-black/[0.06] bg-[#fafaf8] p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] gap-5">
            <div>
              <div className="flex items-center gap-2">
                <Bell {...ICON} className="text-[#486646]" />
                <h2 className="text-[16px] font-semibold text-[#1c2621]">Alert Channels</h2>
              </div>
              <p className="text-[13.5px] text-[#6f7a73] mt-1">
                Receive instant notifications the moment products finish generating or fail QA checks.
              </p>
            </div>

            {/* Email Subscription */}
            <div className="flex flex-col gap-3 bg-white p-5 rounded-[18px] border border-black/[0.05]">
              <div>
                <p className="text-[14px] font-semibold text-[#1c2621]">Email Alerts</p>
                <p className="text-[12.5px] text-[#6f7a73] mt-0.5">
                  Sends generation summaries and QA reports directly to your inbox.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  value={notifyEmail}
                  onChange={(e) => setNotifyEmail(e.target.value)}
                  placeholder="operator@aliviostudio.com"
                  className="flex-1 h-9 px-3 rounded-[10px] border border-black/[0.08] bg-white text-[13.5px] text-[#1c2621] focus:outline-none focus:border-[#486646] focus:ring-1 focus:ring-[#486646]"
                />
                <button
                  type="button"
                  onClick={saveEmailNotification}
                  disabled={emailBusy}
                  className="h-9 px-4 rounded-[10px] bg-white border border-black/[0.08] text-[13.5px] font-medium text-[#1c2621] hover:bg-black/[0.03] transition-colors disabled:opacity-60"
                >
                  {emailBusy ? "Saving..." : "Save Email"}
                </button>
              </div>

              {emailMsg && <p className="text-[13px] text-[#486646] font-medium">{emailMsg}</p>}
            </div>

            {/* Device Push Notifications */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-[18px] border border-black/[0.05]">
              <div>
                <div className="flex items-center gap-1.5">
                  <Radio size={15} className="text-[#486646]" />
                  <p className="text-[14px] font-semibold text-[#1c2621]">Browser Push Alerts</p>
                </div>
                <p className="text-[12.5px] text-[#6f7a73] mt-0.5">
                  Alerts your desktop or laptop even when the browser tab is in the background.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    setPushBusy(true);
                    setPushMsg(null);
                    const r = await enablePushNotifications();
                    setPushMsg(r.message);
                    setPushBusy(false);
                  }}
                  disabled={pushBusy}
                  className="h-9 px-3.5 rounded-[10px] border border-black/[0.08] bg-white text-[13px] font-medium text-[#1c2621] hover:bg-black/[0.03] transition-colors disabled:opacity-60"
                >
                  {pushBusy ? "Enabling..." : "Enable Push"}
                </button>

                <button
                  type="button"
                  onClick={sendTestPushNotification}
                  disabled={testPushBusy}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-black/[0.08] bg-white text-[13px] font-medium text-[#6f7a73] hover:text-[#1c2621] hover:bg-black/[0.03] transition-colors disabled:opacity-60"
                >
                  <Send size={13} />
                  <span>{testPushBusy ? "Sending..." : "Test Push"}</span>
                </button>
              </div>
            </div>

            {pushMsg && <p className="text-[13px] text-[#486646] font-medium">{pushMsg}</p>}
          </div>
        </div>
      )}

      {/* Info Card footer */}
      <div className="flex items-center gap-3 p-4 rounded-[18px] bg-[#486646]/[0.06] border border-[#486646]/10 text-[13px] text-[#274226]">
        <ShieldCheck size={18} className="text-[#486646] shrink-0" />
        <p>
          Credentials and tokens are stored encrypted at rest with AES-Fernet encryption. Secrets entered here override system defaults for your current session.
        </p>
      </div>
    </div>
  );
}
