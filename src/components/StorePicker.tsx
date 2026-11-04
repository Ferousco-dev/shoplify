"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Shop = { domain: string; name: string };

/**
 * Pick which approved store to work on.
 *
 * The list comes from the session, and the server checks the choice against
 * that same list before switching, so a tampered request cannot select a store
 * this browser never approved.
 */
export default function StorePicker({
  shops,
  current,
}: {
  shops: Shop[];
  current?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(domain: string) {
    setError(null);
    setBusy(domain);
    try {
      const res = await fetch("/api/shopify/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopDomain: domain }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || `Could not switch (${res.status})`);
        setBusy(null);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <div className="space-y-xs">
      {error && (
        <p role="alert" className="text-sm text-error leading-snug pb-xs">
          {error}
        </p>
      )}

      {shops.map((shop) => {
        const active = shop.domain === current;
        return (
          <button
            key={shop.domain}
            type="button"
            onClick={() => choose(shop.domain)}
            disabled={!!busy}
            className={`w-full flex items-center gap-md rounded-2xl border px-md py-sm text-left
                        transition disabled:opacity-60
                        ${active
                          ? "border-primary/50 bg-primary/5"
                          : "border-border hover:border-primary/40 hover:bg-primary/[0.03]"}`}
          >
            <span
              className="shrink-0 grid place-items-center w-10 h-10 rounded-xl
                         bg-primary/10 text-primary font-medium"
              aria-hidden
            >
              {shop.name.trim().charAt(0).toUpperCase() || "S"}
            </span>

            <span className="min-w-0 flex-1">
              <span className="block truncate text-text-primary font-medium">
                {shop.name}
              </span>
              <span className="block truncate text-sm text-text-muted">
                {shop.domain}
              </span>
            </span>

            {busy === shop.domain ? (
              <span
                className="material-symbols-outlined animate-spin text-text-muted"
                style={{ fontSize: 20 }}
                aria-hidden
              >
                progress_activity
              </span>
            ) : (
              <span
                className="material-symbols-outlined text-text-muted"
                style={{ fontSize: 20 }}
                aria-hidden
              >
                chevron_right
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
