"use client";

import { useState } from "react";

/**
 * The sign in control: a store address and one button.
 *
 * Shopify's OAuth is per store, the approve screen lives at
 * https://{store}.myshopify.com/admin/oauth/authorize, so the address has to
 * be known before the redirect. There is no generic "sign in with Shopify"
 * that returns someone's stores; the only way to skip this field is an App
 * Store listing, where the merchant picks the store on Shopify's side.
 *
 * So the field stays, and everything else gets out of the way: no token to
 * create, no scopes to tick, no settings. Type the address, press the button,
 * approve on Shopify.
 */
export default function ShopifyLogin() {
  const [shop, setShop] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * One button, two possible routes.
   *
   * Try the direct connect first. It answers instantly for the handful of
   * stores named in LEGACY_CONNECT_SHOPS, and 403s for everyone else, in which
   * case we send them to Shopify to approve.
   *
   * Doing it in this order means the person types their store address and
   * presses one button either way. They never have to know which route they
   * are on, or that there are two.
   */
  async function go(e: React.FormEvent) {
    e.preventDefault();
    const value = shop.trim();
    if (!value) {
      setError("Enter your store address to continue.");
      return;
    }
    setError(null);
    setBusy(true);

    try {
      const res = await fetch("/api/shopify/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopDomain: value }),
      });
      if (res.ok) {
        window.location.href = "/dashboard";
        return;
      }
    } catch {
      // Network trouble: fall through to Shopify, which is the route that
      // works for everyone anyway.
    }

    // A full navigation, not a fetch: the approve screen is a page the person
    // has to see and act on.
    window.location.href = `/api/shopify/install?shop=${encodeURIComponent(value)}`;
  }

  return (
    <form onSubmit={go} className="w-full space-y-sm">
      <div className="space-y-xs">
        <label
          htmlFor="shop"
          className="block font-ui-label text-ui-label text-text-muted"
        >
          Your store address
        </label>
        <input
          id="shop"
          value={shop}
          onChange={(e) => setShop(e.target.value)}
          placeholder="my-store.myshopify.com"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={busy}
          className="w-full h-14 rounded-2xl border border-border bg-warm-white px-md text-base
                     text-text-primary placeholder:text-text-muted/60
                     focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary
                     disabled:opacity-60 transition"
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-error leading-snug">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="w-full h-14 rounded-2xl bg-primary text-on-primary font-medium text-base
                   inline-flex items-center justify-center gap-sm
                   hover:brightness-105 active:brightness-95
                   focus:outline-none focus:ring-2 focus:ring-primary/40 focus:ring-offset-2
                   disabled:opacity-70 transition"
      >
        {busy ? (
          <>
            <span
              className="material-symbols-outlined animate-spin"
              style={{ fontSize: 20 }}
              aria-hidden
            >
              progress_activity
            </span>
            Taking you to Shopify…
          </>
        ) : (
          <>
            <ShopifyGlyph />
            Log in with Shopify
          </>
        )}
      </button>

      <p className="text-center text-sm text-text-muted leading-snug pt-xs">
        You approve the permissions on Shopify.
        <br className="hidden sm:block" /> Nothing to set up here.
      </p>
    </form>
  );
}

/** Shopify's bag mark, drawn inline so the page pulls in no external asset. */
function ShopifyGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M15.3 4.2c-.1 0-.3.1-.5.1 0-.1-.1-.3-.2-.5-.3-.6-.8-.9-1.4-.9h-.1c0-.1-.1-.1-.1-.2-.3-.3-.7-.4-1.1-.4-.9 0-1.7.6-2.4 1.7-.5.8-.8 1.7-.9 2.4l-1.6.5c-.5.2-.5.2-.6.6-.1.4-1.3 9.9-1.3 9.9l9.4 1.6V4.2h-.2Zm-2.6.9-1.7.5c.2-.6.5-1.3.8-1.7.2-.2.4-.5.6-.6.3.5.3 1.2.3 1.8Zm-1.4-2.3c.2 0 .4.1.5.2-.3.2-.6.4-.8.8-.4.5-.7 1.4-.9 2.2l-1.4.4c.3-1.3 1.3-3.6 2.6-3.6Zm.6 7.9s-.6-.3-1.3-.3c-1 0-1.1.6-1.1.8 0 .9 2.3 1.2 2.3 3.3 0 1.6-1 2.7-2.4 2.7-1.7 0-2.5-1-2.5-1l.5-1.5s.9.7 1.6.7c.5 0 .7-.4.7-.6 0-1.2-1.9-1.3-1.9-3.2 0-1.6 1.1-3.1 3.4-3.1.9 0 1.3.3 1.3.3l-.6 1.9Zm.9-6c0-.5 0-1.3-.3-1.9.7.1 1.1.9 1.2 1.7l-.9.2Z"
        fill="currentColor"
      />
      <path
        d="M15.7 19.4 19.6 18.4s-1.7-11.3-1.7-11.4c0-.1-.1-.2-.2-.2h-1.2l-.8-.6v13.2Z"
        fill="currentColor"
        opacity=".55"
      />
    </svg>
  );
}
