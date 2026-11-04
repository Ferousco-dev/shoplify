"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Trigger immediate visual navigation progress programmatically.
 */
export function startNavigationProgress() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("alivio-nav-start"));
  }
}

/**
 * A thin progress bar pinned to the very top of the viewport.
 * Features 0ms instant click response on all internal links,
 * smooth trickling, and instant completion on route change.
 */
export function TopLoader() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);

  const trickleRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cleanup = useCallback(() => {
    if (trickleRef.current) {
      clearInterval(trickleRef.current);
      trickleRef.current = null;
    }
    if (finishTimeoutRef.current) {
      clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
    if (safetyTimeoutRef.current) {
      clearTimeout(safetyTimeoutRef.current);
      safetyTimeoutRef.current = null;
    }
  }, []);

  const startProgress = useCallback(() => {
    cleanup();
    setVisible(true);
    setProgress((prev) => (prev > 0 && prev < 80 ? prev : 25));

    trickleRef.current = setInterval(() => {
      setProgress((p) => {
        if (p >= 88) return p;
        const inc = p < 50 ? 12 : p < 75 ? 6 : 2;
        return p + inc;
      });
    }, 90);

    // Safety fallback: if navigation stalls or is cancelled, fade out after 8s
    safetyTimeoutRef.current = setTimeout(() => {
      completeProgress();
    }, 8000);
  }, [cleanup]);

  const completeProgress = useCallback(() => {
    if (trickleRef.current) {
      clearInterval(trickleRef.current);
      trickleRef.current = null;
    }
    if (safetyTimeoutRef.current) {
      clearTimeout(safetyTimeoutRef.current);
      safetyTimeoutRef.current = null;
    }

    setProgress(100);

    finishTimeoutRef.current = setTimeout(() => {
      setVisible(false);
      setProgress(0);
    }, 220);
  }, []);

  // Complete progress whenever the pathname or search parameters change
  useEffect(() => {
    completeProgress();
    return () => cleanup();
  }, [pathname, searchParams, completeProgress, cleanup]);

  // Global listeners for instant click and custom navigation start
  useEffect(() => {
    const handleNavStart = () => startProgress();

    const handleClick = (e: MouseEvent) => {
      // Ignore modified clicks (cmd, ctrl, shift, alt) or right clicks
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }

      const anchor = (e.target as Element)?.closest?.("a");
      if (!anchor) return;

      const href = anchor.getAttribute("href");
      const target = anchor.getAttribute("target");
      const download = anchor.getAttribute("download");

      if (!href || target === "_blank" || download !== null) return;
      if (href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;

      try {
        const dest = new URL(href, window.location.href);
        const curr = window.location;

        // Only handle same-origin internal navigations
        if (dest.origin !== curr.origin) return;

        // If clicking the exact same URL and query, don't trigger progress
        if (dest.pathname === curr.pathname && dest.search === curr.search) {
          return;
        }

        // Instant optimistic feedback!
        startProgress();
      } catch {
        /* invalid url, ignore */
      }
    };

    const handlePopState = () => {
      startProgress();
    };

    window.addEventListener("alivio-nav-start", handleNavStart);
    document.addEventListener("click", handleClick, true);
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("alivio-nav-start", handleNavStart);
      document.removeEventListener("click", handleClick, true);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [startProgress]);

  if (!visible && progress === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-[99999] h-[3px] pointer-events-none transition-opacity duration-200"
      style={{ opacity: visible ? 1 : 0 }}
    >
      <div
        className="h-full rounded-r-full bg-[#1b4332] transition-[width] duration-150 ease-out"
        style={{
          width: `${progress}%`,
          boxShadow: "0 0 12px 0 rgba(27, 67, 50, 0.65)",
        }}
      />
    </div>
  );
}

