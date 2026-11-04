"use client";

import React, { useCallback, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { useDismiss } from "./useDismiss";
import { type LucideIcon } from "lucide-react";

export type DropdownMenuItem = {
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  to?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
};

export interface DropdownMenuProps {
  trigger: (props: {
    ref: React.RefObject<HTMLButtonElement | null>;
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
    "aria-controls"?: string;
    onClick: () => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
  }) => ReactNode;
  items: DropdownMenuItem[];
  placement?: "bottom-start" | "bottom-end" | "top-start" | "top-end";
  className?: string;
}

const placements = {
  "bottom-start": "top-full left-0 mt-1.5",
  "bottom-end": "top-full right-0 mt-1.5",
  "top-start": "bottom-full left-0 mb-1.5",
  "top-end": "bottom-full right-0 mb-1.5",
};

export default function DropdownMenu({
  trigger,
  items = [],
  placement = "bottom-end",
  className,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback(() => setOpen(false), []);
  useDismiss({ open, onClose: close, containerRef, triggerRef });

  const focusItem = (index: number) => {
    const nodes = menuRef.current?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([aria-disabled="true"])'
    );
    if (!nodes || !nodes.length) return;
    nodes[(index + nodes.length) % nodes.length]?.focus();
  };

  const openAndFocus = (index: number) => {
    setOpen(true);
    requestAnimationFrame(() => focusItem(index));
  };

  const onTriggerKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      openAndFocus(0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openAndFocus(-1);
    }
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const nodes = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"])'
      ) ?? []
    );
    const current = nodes.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(current + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusItem(current - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusItem(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusItem(-1);
    } else if (e.key === "Tab") {
      close();
    }
  };

  const select = (item: DropdownMenuItem) => {
    close();
    triggerRef.current?.focus?.();
    item.onSelect?.();
  };

  return (
    <div ref={containerRef} className={cn("relative inline-block", className)}>
      {trigger({
        ref: triggerRef,
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": open ? menuId : undefined,
        onClick: () => (open ? close() : openAndFocus(0)),
        onKeyDown: onTriggerKey,
      })}
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          onKeyDown={onMenuKey}
          className={cn(
            "absolute z-50 min-w-48 rounded-[16px] border border-black/[0.08] bg-[#fafaf8] p-1.5 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.18)] animate-in fade-in zoom-in-95 duration-100",
            placements[placement] ?? placements["bottom-end"]
          )}
        >
          {items.map((item, i) => {
            if (item.separator) {
              return (
                <div
                  key={`sep-${i}`}
                  role="separator"
                  className="mx-2.5 my-1 h-px bg-black/[0.06]"
                />
              );
            }
            const Icon = item.icon;
            const content = (
              <>
                {Icon && (
                  <Icon
                    size={16}
                    strokeWidth={1.5}
                    aria-hidden="true"
                    className="shrink-0 text-[#6f7a73]"
                  />
                )}
                <span className="truncate">{item.label}</span>
              </>
            );

            const common = {
              role: "menuitem" as const,
              tabIndex: -1,
              "aria-disabled": item.disabled || undefined,
              className: cn(
                "flex w-full items-center justify-start gap-2.5 rounded-[10px] px-3 py-2 text-left text-[14px] outline-none transition-colors",
                "hover:bg-black/[0.05] focus-visible:bg-black/[0.05]",
                item.danger
                  ? "text-red-600 hover:bg-red-50 focus-visible:bg-red-50"
                  : "text-[#1c2621]",
                item.disabled && "pointer-events-none opacity-40"
              ),
            };

            return item.to ? (
              <Link key={item.label} href={item.to} onClick={() => select(item)} {...common}>
                {content}
              </Link>
            ) : (
              <button key={item.label} type="button" onClick={() => select(item)} {...common}>
                {content}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export { DropdownMenu };
