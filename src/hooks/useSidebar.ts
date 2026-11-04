"use client";

import { useEffect, useSyncExternalStore } from "react";

const KEY = "tf_sidebar_collapsed";
export const SIDEBAR_EXPANDED_PX = 276;
export const SIDEBAR_COLLAPSED_PX = 76;

const listeners = new Set<() => void>();

const read = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

let collapsed = read();

const apply = () => {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty(
    "--sidebar-w",
    `${collapsed ? SIDEBAR_COLLAPSED_PX : SIDEBAR_EXPANDED_PX}px`
  );
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const toggle = () => {
  collapsed = !collapsed;
  try {
    localStorage.setItem(KEY, collapsed ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
  apply();
  listeners.forEach((l) => l());
};

export function useSidebar() {
  const isCollapsed = useSyncExternalStore(
    subscribe,
    () => collapsed,
    () => false
  );

  useEffect(() => {
    apply();
  }, [isCollapsed]);

  return { collapsed: isCollapsed, toggle };
}

