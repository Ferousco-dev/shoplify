"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";
import Logo from "@/components/brand/Logo";
import { ICON } from "@/components/ui/iconProps";
import { useSidebar } from "@/hooks/useSidebar";

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export type NavItemConfig = {
  to: string;
  label: string;
  Icon: LucideIcon;
  tag?: string;
};

export type SidebarListEntry = {
  key: string;
  to: string;
  label: string;
  title?: string;
  heading?: string;
  activeStyle?: boolean;
};

export type SidebarListConfig = {
  title: string;
  searchTo?: string;
  searchLabel?: string;
  entries: SidebarListEntry[];
  emptyText?: string;
  highlightActive?: boolean;
};

export interface SidebarShellProps {
  items: NavItemConfig[];
  homeTo?: string;
  homeLabel?: string;
  topSlot?: React.ReactNode;
  list?: SidebarListConfig;
  settingsTo?: string;
  onLogout?: () => void;
  footer?: React.ReactNode;
}

export default function SidebarShell({
  items,
  homeTo = "/dashboard",
  homeLabel = "Dashboard",
  topSlot,
  list,
  settingsTo = "/dashboard/settings",
  onLogout,
  footer,
}: SidebarShellProps) {
  const { collapsed, toggle } = useSidebar();
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();

  const handlePrefetch = (to: string) => {
    try {
      router.prefetch(to);
      if (to === "/dashboard/hub") {
        qc.prefetchQuery({
          queryKey: ["hub-products"],
          queryFn: async () => {
            const res = await fetch("/api/hub/products");
            return res.json();
          },
          staleTime: 60_000,
        });
      } else if (to === "/dashboard/stores") {
        qc.prefetchQuery({
          queryKey: ["stores"],
          queryFn: async () => {
            const res = await fetch("/api/stores");
            const body = await res.json();
            return body.stores;
          },
          staleTime: 60_000,
        });
      } else if (to === "/dashboard/library") {
        qc.prefetchQuery({
          queryKey: ["hub-blocks"],
          queryFn: async () => {
            const res = await fetch("/api/hub/blocks");
            return res.json();
          },
          staleTime: 60_000,
        });
      } else if (to === "/dashboard") {
        qc.prefetchQuery({
          queryKey: ["dashboard-stats"],
          queryFn: async () => {
            const res = await fetch("/api/stats");
            return res.json();
          },
          staleTime: 60_000,
        });
      }
    } catch {
      /* ignore prefetch errors */
    }
  };

  const isCurrentActive = (to: string) => {
    if (to === "/dashboard") return pathname === "/dashboard";
    return pathname === to || pathname.startsWith(to + "/");
  };

  const rowBase = cn(
    "flex h-9 items-center rounded-[10px] text-[15px] text-[#3d4a43] transition-colors hover:bg-black/[0.04]",
    focusRing,
    collapsed ? "justify-center" : "gap-2.5 px-2"
  );

  return (
    <aside
      aria-label="Sidebar"
      data-tour="sidebar"
      style={{ width: "var(--sidebar-w)" }}
      className="fixed inset-y-0 left-0 z-40 hidden flex-col p-1.5 transition-[width] duration-200 motion-reduce:transition-none lg:flex"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[26px] border border-black/[0.06] bg-[#fafaf8] shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
        {/* Header / Brand & Collapse Toggle */}
        <div
          className={cn(
            "flex h-[54px] shrink-0 items-center",
            collapsed ? "justify-center" : "justify-between pl-[18px] pr-3.5"
          )}
        >
          {!collapsed && (
            <Link
              href={homeTo}
              prefetch={true}
              onMouseEnter={() => handlePrefetch(homeTo)}
              aria-label={homeLabel}
              className={cn("rounded-full", focusRing)}
            >
              <Logo size={26} withWordmark={false} />
            </Link>
          )}
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className={cn(
              "flex size-8 items-center justify-center rounded-lg text-[#6f7a73] transition-colors hover:bg-black/[0.05]",
              focusRing
            )}
          >
            {collapsed ? <PanelLeftOpen {...ICON} size={18} /> : <PanelLeftClose {...ICON} size={18} />}
          </button>
        </div>

        {!collapsed && topSlot ? <div className="px-2.5 pb-2">{topSlot}</div> : null}

        {/* Primary Navigation */}
        <nav
          aria-label="Primary"
          className={cn("min-h-0 flex-1 overflow-y-auto pb-3", collapsed ? "px-2.5" : "px-2.5")}
        >
          <ul className="flex flex-col gap-0.5">
            {items.map(({ to, label, Icon, tag }) => {
              const isActive = isCurrentActive(to);
              return (
                <li key={to}>
                  <Link
                    href={to}
                    prefetch={true}
                    onMouseEnter={() => handlePrefetch(to)}
                    data-tour={`nav-${to}`}
                    title={collapsed ? label : undefined}
                    className={cn(
                      rowBase,
                      isActive &&
                        "bg-[var(--brand-lavender)]/70 font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-lavender)]/70"
                    )}
                  >
                    <Icon
                      {...ICON}
                      className={cn("shrink-0", isActive && "text-[var(--brand-indigo)]")}
                    />
                    {collapsed ? (
                      <span className="sr-only">{label}</span>
                    ) : (
                      <span className="truncate">{label}</span>
                    )}
                    {tag && !collapsed && (
                      <span className="ml-auto rounded-full bg-[var(--brand-lavender)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--brand-indigo)]">
                        {tag}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          {/* Secondary Sub-list (e.g. pinned views) */}
          {!collapsed && list && (
            <section aria-labelledby="sidebar-list" className="mt-6">
              <div className="flex items-center justify-between pl-3.5 pr-1">
                <h2 id="sidebar-list" className="text-[14px] text-[#6f7a73]">
                  {list.title}
                </h2>
                {list.searchTo && (
                  <Link
                    href={list.searchTo}
                    aria-label={list.searchLabel ?? "Search"}
                    className={cn(
                      "flex size-8 items-center justify-center rounded-lg text-[#6f7a73] hover:bg-black/[0.05]",
                      focusRing
                    )}
                  >
                    <Search {...ICON} size={15} />
                  </Link>
                )}
              </div>
              {list.entries.length > 0 ? (
                <ul className="mt-1.5 flex flex-col">
                  {list.entries.map((e) =>
                    e.heading ? (
                      <li
                        key={e.key}
                        className="px-3.5 pb-1 pt-4 text-[11px] font-bold uppercase tracking-[0.14em] text-[#6f7a73]"
                      >
                        {e.heading}
                      </li>
                    ) : (
                      <li key={e.key}>
                        <Link
                          href={e.to}
                          prefetch={true}
                          onMouseEnter={() => handlePrefetch(e.to)}
                          title={e.title ?? e.label}
                          className={cn(
                            "block truncate rounded-[10px] px-3.5 py-[7px] text-[15px] text-[#3d4a43] transition-colors hover:bg-black/[0.04]",
                            focusRing,
                            isCurrentActive(e.to) &&
                              e.activeStyle !== false &&
                              list.highlightActive &&
                              "bg-[var(--brand-lavender)]/70 font-semibold text-[var(--brand-ink)]"
                          )}
                        >
                          {e.label}
                        </Link>
                      </li>
                    )
                  )}
                </ul>
              ) : (
                list.emptyText && (
                  <p className="px-3.5 pt-2 text-[13.5px] leading-5 text-[#6f7a73]">
                    {list.emptyText}
                  </p>
                )
              )}
            </section>
          )}
        </nav>
      </div>

      {/* Footer / Settings & Sign Out */}
      {footer ?? (
        <div
          className={cn(
            "flex h-11 shrink-0 items-center",
            collapsed ? "flex-col justify-center gap-1" : "justify-between pl-2.5 pr-2"
          )}
        >
          <Link
            href={settingsTo}
            prefetch={true}
            onMouseEnter={() => handlePrefetch(settingsTo)}
            title={collapsed ? "Settings" : undefined}
            className={cn(
              "flex h-9 items-center rounded-[10px] text-[15px] text-[#3d4a43] hover:bg-black/[0.04]",
              focusRing,
              collapsed ? "w-9 justify-center" : "gap-2.5 px-2"
            )}
          >
            <SlidersHorizontal {...ICON} />
            {collapsed ? <span className="sr-only">Settings</span> : "Settings"}
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
              className={cn(
                "flex size-8 items-center justify-center rounded-lg text-[#6f7a73] hover:bg-red-50 hover:text-red-600 transition-colors",
                focusRing
              )}
            >
              <LogOut {...ICON} />
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
