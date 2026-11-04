"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

/**
 * Sign out, in the sidebar footer.
 *
 * There was no way to sign out at all: /api/shopify/disconnect existed but
 * nothing called it, and Settings told people to "disconnect and re-pair from
 * the home page", which offered no such control either.
 *
 * Shaped like a NavRow so it sits with Help / Docs / Settings, but it is a
 * button, not a link: it changes state rather than navigating.
 */
export function SignOutRow({ collapsed }: { collapsed: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      await fetch("/api/shopify/logout", { method: "POST" });
    } finally {
      window.location.href = "/?logged_out=1";
    }
  }

  return (
    <button
      type="button"
      onClick={signOut}
      disabled={busy}
      title="Sign out"
      className={cn(
        "relative w-full rounded-xl flex items-center py-2.5 px-md transition-colors duration-150",
        "text-text-muted hover:text-primary hover:bg-surface-variant disabled:opacity-60",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        collapsed && "md:justify-center md:px-0",
      )}
    >
      <Icon name={busy ? "progress_activity" : "logout"} size={20} className={cn(busy && "animate-spin")} />
      <span className={cn("ml-md font-ui-label text-ui-label truncate", collapsed && "md:hidden")}>
        Sign out
      </span>
    </button>
  );
}
