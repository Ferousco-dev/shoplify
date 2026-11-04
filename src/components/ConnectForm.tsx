"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui";

export default function ConnectForm({
  redirectTo = "/dashboard",
}: {
  redirectTo?: string;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const [shopDomain, setShopDomain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * The normal way in: hand the merchant to Shopify, let them approve there.
   *
   * A full page navigation, not a fetch, because Shopify's approve screen is a
   * page the person has to see and act on. They come back to /api/shopify/callback
   * already connected, with nothing to copy, paste or configure.
   */
  function onShopifyLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!shopDomain.trim()) {
      setError("Enter your store address first, for example my-store.myshopify.com");
      return;
    }
    setBusy(true);
    window.location.href = `/api/shopify/install?shop=${encodeURIComponent(shopDomain.trim())}`;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/shopify/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopDomain }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error || `HTTP ${res.status}`);
        setBusy(false);
        return;
      }
      await qc.invalidateQueries({ queryKey: ["stores"] });
      router.push(redirectTo);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-sm">
      <div className="space-y-xs">
        <Label htmlFor="shop-domain" className="sr-only">Store domain</Label>
        <Input
          id="shop-domain"
          placeholder="your-store.myshopify.com"
          value={shopDomain}
          onChange={(e) => setShopDomain(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          className="h-12 text-base"
        />
      </div>

      {error && (
        <div className="rounded-xl border border-error/30 bg-error-container/60 px-md py-sm text-sm text-on-error-container leading-snug">
          {error}
        </div>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={busy}
        className="w-full mt-xs"
      >
        {busy ? (
          <>
            <span className="material-symbols-outlined animate-spin" style={{ fontSize: 18 }}>
              progress_activity
            </span>
            Connecting…
          </>
        ) : (
          "Connect store"
        )}
      </Button>

      {/*
        The old path, for the one store that was wired up by hand before the
        install flow existed. Kept quiet rather than removed: it still works,
        and it is the only way in if an app install is ever refused.
      */}
      {/*
        Operator-only. The route behind it now refuses without the runner
        secret, because a shop domain alone proved nothing about who was
        asking. Left visible for local development, hidden in production so a
        merchant is not offered a door that will refuse them.
      */}
      <details className="pt-xs" hidden={process.env.NEXT_PUBLIC_LOCAL_MODE !== "1"}>
        <summary className="text-xs text-on-surface-variant cursor-pointer select-none">
          Connect with existing credentials instead
        </summary>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          disabled={busy}
          onClick={onSubmit}
          className="w-full mt-xs"
        >
          {busy ? "Connecting…" : "Connect Shopify"}
        </Button>
      </details>
    </form>
  );
}
