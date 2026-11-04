"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  ShoppingBag,
  PlusCircle,
  Layers,
  Store,
  Network,
  HelpCircle,
  BookOpen,
} from "lucide-react";
import SidebarShell, { type NavItemConfig } from "./SidebarShell";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const NAV: NavItemConfig[] = [
  { to: "/dashboard", label: "Dashboard", Icon: LayoutDashboard },
  { to: "/dashboard/hub", label: "Products", Icon: ShoppingBag },
  { to: "/dashboard/hub/new", label: "Add Product", Icon: PlusCircle, tag: "New" },
  { to: "/dashboard/library", label: "Block Library", Icon: Layers },
  { to: "/dashboard/stores", label: "Stores", Icon: Store },
  { to: "/dashboard/integrations", label: "Integrations", Icon: Network },
  { to: "/dashboard/docs", label: "Docs & Guide", Icon: BookOpen },
];

export default function AppSidebar() {
  const router = useRouter();
  const [confirmOut, setConfirmOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await fetch("/api/shopify/logout", { method: "POST" });
    } finally {
      window.location.href = "/?logged_out=1";
    }
  };

  const entries = [
    { key: "hub-ready", to: "/dashboard/hub?status=ready", label: "Ready to push" },
    { key: "hub-generating", to: "/dashboard/hub?status=generating", label: "Generating" },
    { key: "hub-completed", to: "/dashboard/hub?status=completed", label: "Completed" },
  ];

  return (
    <>
      <SidebarShell
        items={NAV}
        homeTo="/dashboard"
        homeLabel="Alivio Plus Dashboard"
        list={{
          title: "Product Views",
          searchTo: "/dashboard/hub",
          searchLabel: "Search products",
          entries,
          highlightActive: true,
          emptyText: "No active filters.",
        }}
        settingsTo="/dashboard/settings"
        onLogout={() => setConfirmOut(true)}
      />

      <ConfirmDialog
        open={confirmOut}
        onClose={() => setConfirmOut(false)}
        title="Sign out?"
        description="You will need to sign in again or re-authenticate your store session."
        confirmLabel="Sign out"
        tone="danger"
        busy={signingOut}
        onConfirm={handleLogout}
      />
    </>
  );
}
