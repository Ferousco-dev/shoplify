"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { SignOutRow } from "@/components/layout/sign-out-row";
import { OrganicBlob } from "@/components/brand/organic-blob";
import { TopLoader } from "@/components/layout/top-loader";
import AppSidebar from "@/components/layout/AppSidebar";
import { useSidebar } from "@/hooks/useSidebar";

type NavItem = {
  href: string;
  label: string;
  icon: string;
};

// The primary action every session starts with, paste a 1688 + Amazon link.
const ADD_PRODUCT: NavItem = { href: "/dashboard/hub/new", label: "Add product", icon: "add" };

const PRIMARY_NAV: NavItem[] = [
  { href: "/dashboard", label: "Home", icon: "home" },
  { href: "/dashboard/hub", label: "Products", icon: "inventory_2" },
  { href: "/dashboard/library", label: "Block library", icon: "widgets" },
];

const ADVANCED_NAV: NavItem[] = [
  { href: "/dashboard/stores", label: "Stores", icon: "storefront" },
  { href: "/dashboard/integrations", label: "Integrations", icon: "hub" },
];

const FOOTER_NAV: NavItem[] = [
  { href: "/dashboard/guide", label: "Help", icon: "help" },
  { href: "/dashboard/docs", label: "Docs", icon: "menu_book" },
  { href: "/dashboard/settings", label: "Settings", icon: "settings" },
];

const ROUTE_TITLES: Record<string, string> = {
  "/dashboard": "Home",
  "/dashboard/hub": "Products",
  "/dashboard/hub/new": "Add a product",
  "/dashboard/library": "Block library",
  "/dashboard/stores": "Stores",
  "/dashboard/connect": "Connect a store",
  "/dashboard/integrations": "Integrations",
  "/dashboard/guide": "Getting started",
  "/dashboard/docs": "Docs",
  "/dashboard/settings": "Settings",
};

function pageTitle(pathname: string): string {
  if (pathname.startsWith("/dashboard/hub/") && pathname.endsWith("/preview")) return "Listing preview";
  if (/^\/dashboard\/hub\/[^/]+$/.test(pathname) && !ROUTE_TITLES[pathname]) return "Product";
  const match = Object.keys(ROUTE_TITLES)
    .filter((r) => pathname === r || pathname.startsWith(r + "/"))
    .sort((a, b) => b.length - a.length)[0];
  return match ? ROUTE_TITLES[match] : "Alivio Studio";
}

type ConnectStatus =
  | { connected: false }
  | { connected: true; shop: { name?: string; domain?: string } };

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { toggle } = useSidebar();

  const shopQuery = useQuery<ConnectStatus>({
    queryKey: ["shop-status"],
    queryFn: async () => {
      const res = await fetch("/api/shopify/connect");
      if (!res.ok) return { connected: false };
      return (await res.json()) as ConnectStatus;
    },
    staleTime: 60_000,
  });

  const shopName = shopQuery.data?.connected
    ? shopQuery.data.shop?.name || shopQuery.data.shop?.domain
    : null;

  const isActive = (href: string) => {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname === href || pathname.startsWith(href + "/");
  };

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  // Cmd/Ctrl+B toggles the rail
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileNavOpen]);

  return (
    <div className="bg-background text-text-primary min-h-screen relative overflow-x-hidden">
      <Suspense fallback={null}>
        <TopLoader />
      </Suspense>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[10000] focus:bg-primary focus:text-on-primary focus:px-md focus:py-sm focus:rounded-full focus:shadow-md focus:font-ui-label focus:text-ui-label"
      >
        Skip to main content
      </a>

      <div className="soft-grain" />
      <OrganicBlob
        variant="a"
        fill="#8faf8a"
        className="absolute -top-32 -left-32 w-[520px] h-[520px] blur-[80px] opacity-20 -z-10 hidden md:block"
        aria-hidden="true"
      />
      <OrganicBlob
        variant="b"
        fill="#eadeca"
        className="absolute top-1/3 -right-24 w-[420px] h-[420px] blur-[80px] opacity-25 -z-10 hidden xl:block"
        aria-hidden="true"
      />

      {/* Desktop Testflow-style floating card sidebar */}
      <AppSidebar />

      {/* Mobile drawer backdrop */}
      <button
        type="button"
        aria-hidden={!mobileNavOpen}
        tabIndex={mobileNavOpen ? 0 : -1}
        aria-label="Close navigation"
        onClick={() => setMobileNavOpen(false)}
        className={cn(
          "fixed inset-0 z-40 bg-text-primary/55 transition-opacity duration-200 lg:hidden",
          mobileNavOpen ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      {/* Mobile drawer */}
      <MobileNav
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        isActive={isActive}
      />

      {/* Mobile menu trigger (no topbar) */}
      <button
        type="button"
        aria-label="Open navigation menu"
        aria-expanded={mobileNavOpen}
        aria-controls="mobile-nav"
        onClick={() => setMobileNavOpen(true)}
        className="lg:hidden fixed top-3 left-3 z-30 p-2 rounded-full bg-background/90 backdrop-blur-md border border-border/30 text-text-primary hover:bg-surface-variant/40 transition-colors shadow-sm"
      >
        <Icon name="menu" size={22} />
      </button>

      {/* Main content: dynamically offset by --sidebar-w on desktop */}
      <main
        id="main-content"
        className="min-h-screen flex flex-col pt-6 transition-[padding] duration-200 lg:pl-[var(--sidebar-w)]"
      >
        <div className="px-md sm:px-lg xl:px-xl pb-[calc(120px+env(safe-area-inset-bottom))] pt-md md:pt-lg flex flex-col gap-lg sm:gap-xl max-w-[1600px] mx-auto w-full">
          {children}
        </div>
      </main>
    </div>
  );
}

function MobileNav({
  open,
  onClose,
  isActive,
}: {
  open: boolean;
  onClose: () => void;
  isActive: (href: string) => boolean;
}) {
  return (
    <aside
      id="mobile-nav"
      role="navigation"
      aria-label="Primary Mobile"
      className={cn(
        "fixed left-0 top-0 h-screen w-[280px] bg-[#fafaf8] flex flex-col gap-sm p-4 border-r border-black/[0.06] z-50 lg:hidden shadow-2xl transition-transform duration-200 ease-out",
        open ? "translate-x-0" : "-translate-x-full"
      )}
    >
      <div className="flex items-center justify-between min-h-[44px]">
        <Link href="/dashboard" onClick={onClose} className="flex items-center gap-2">
          <span className="flex items-center justify-center w-8 h-8 rounded-xl bg-primary text-on-primary font-bold text-sm shadow-sm">
            A+
          </span>
          <span className="font-section-heading text-lg text-primary">
            Alivio<span className="text-text-primary"> Plus</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close navigation"
          className="flex size-8 items-center justify-center rounded-lg text-text-muted hover:bg-black/[0.05]"
        >
          <Icon name="close" size={20} />
        </button>
      </div>

      <div className="h-px bg-black/[0.06] my-1" />

      <nav className="flex-1 overflow-y-auto flex flex-col gap-1">
        {PRIMARY_NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            prefetch={true}
            onClick={onClose}
            className={cn(
              "flex items-center gap-2.5 h-10 px-3 rounded-[10px] text-[15px] transition-colors",
              isActive(item.href)
                ? "bg-[#486646]/10 font-semibold text-[#274226]"
                : "text-[#3d4a43] hover:bg-black/[0.04]"
            )}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </Link>
        ))}

        <div className="mt-4 pt-3 border-t border-black/[0.06]">
          <span className="px-3 text-[11px] font-bold uppercase tracking-wider text-[#6f7a73]">
            Store Setup
          </span>
          {ADVANCED_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              prefetch={true}
              onClick={onClose}
              className={cn(
                "flex items-center gap-2.5 h-10 px-3 rounded-[10px] text-[15px] transition-colors mt-1",
                isActive(item.href)
                  ? "bg-[#486646]/10 font-semibold text-[#274226]"
                  : "text-[#3d4a43] hover:bg-black/[0.04]"
              )}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </Link>
          ))}
        </div>
      </nav>

      <div className="mt-auto pt-3 border-t border-black/[0.06] flex flex-col gap-1">
        {FOOTER_NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            prefetch={true}
            onClick={onClose}
            className={cn(
              "flex items-center gap-2.5 h-9 px-3 rounded-[10px] text-[14px] transition-colors",
              isActive(item.href)
                ? "bg-[#486646]/10 font-semibold text-[#274226]"
                : "text-[#6f7a73] hover:bg-black/[0.04]"
            )}
          >
            <Icon name={item.icon} size={18} />
            <span>{item.label}</span>
          </Link>
        ))}
        <SignOutRow collapsed={false} />
      </div>
    </aside>
  );
}
