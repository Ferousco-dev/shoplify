"use client";

import { useEffect, type RefObject } from "react";

export interface UseDismissOptions {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  triggerRef?: RefObject<HTMLElement | null>;
}

/**
 * Closes a floating layer on outside click/pointerdown or Escape,
 * and restores focus to the trigger.
 */
export function useDismiss({ open, onClose, containerRef, triggerRef }: UseDismissOptions) {
  useEffect(() => {
    if (!open) return undefined;

    const onPointer = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        onClose();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        triggerRef?.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, containerRef, triggerRef]);
}
