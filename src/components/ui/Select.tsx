"use client";

import React, {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { useDismiss } from "./useDismiss";

export type SelectOption = {
  value: string;
  label: ReactNode;
  disabled?: boolean;
};

const sizes = {
  sm: "h-9 text-xs sm:text-[13px] px-3.5",
  md: "h-10 text-sm px-4",
  lg: "h-12 text-base px-5",
};

const radii = {
  full: "rounded-full",
  md: "rounded-[10px]",
  lg: "rounded-xl",
};

// Accept either an options array or native-style <option> children
function optionsFromChildren(children: ReactNode): SelectOption[] {
  return Children.toArray(children)
    .filter((c): c is React.ReactElement<any> => isValidElement(c))
    .filter(
      (c) =>
        c.type === "option" ||
        (c.props && typeof c.props === "object" && "value" in (c.props as Record<string, unknown>))
    )
    .map((c) => ({
      value: String(c.props.value ?? c.props.children),
      label: c.props.children,
      disabled: Boolean(c.props.disabled),
    }));
}

export interface SelectProps {
  options?: readonly SelectOption[] | SelectOption[];
  children?: ReactNode;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  onChange?: (e: { target: { name?: string; value: string } }) => void;
  placeholder?: string;
  size?: "sm" | "md" | "lg";
  rounded?: "full" | "md" | "lg";
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

export default function Select({
  options: optionsProp,
  children,
  value: valueProp,
  defaultValue = "",
  onValueChange,
  onChange,
  placeholder = "Select an option",
  size = "md",
  rounded = "md",
  disabled = false,
  name,
  id,
  className,
  triggerClassName,
  menuClassName,
  ...aria
}: SelectProps) {
  const options = useMemo(
    () => optionsProp ?? optionsFromChildren(children),
    [optionsProp, children]
  );

  const [inner, setInner] = useState(defaultValue);
  const value = valueProp !== undefined ? valueProp : inner;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [flip, setFlip] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef<{ text: string; timer: any }>({ text: "", timer: null });
  const listId = useId();

  const close = useCallback(() => setOpen(false), []);
  useDismiss({ open, onClose: close, containerRef, triggerRef });

  const selectedIndex = options.findIndex((o) => String(o.value) === String(value));
  const selected = options[selectedIndex];

  function firstEnabled(from: number, step: number) {
    if (!options.length) return -1;
    for (let i = 0; i < options.length; i += 1) {
      const idx = (from + i * step + options.length * 2) % options.length;
      if (!options[idx].disabled) return idx;
    }
    return -1;
  }

  const openList = (index?: number) => {
    if (disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setFlip(
        window.innerHeight - rect.bottom < 260 && rect.top > window.innerHeight - rect.bottom
      );
    }
    setActive(index ?? (selectedIndex >= 0 ? selectedIndex : firstEnabled(0, 1)));
    setOpen(true);
  };

  const choose = (index: number) => {
    const opt = options[index];
    if (!opt || opt.disabled) return;
    if (valueProp === undefined) setInner(opt.value);
    onValueChange?.(opt.value);
    onChange?.({ target: { name, value: opt.value } });
    close();
    triggerRef.current?.focus();
  };

  // Keep the active option visible while arrowing through a long list
  useEffect(() => {
    if (!open || active < 0) return;
    const el = listRef.current?.children[active] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const move = (step: number) =>
      setActive((i) => firstEnabled((i < 0 ? (step > 0 ? -1 : 0) : i) + step, step));

    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openList(
          e.key === "ArrowUp" && selectedIndex < 0
            ? firstEnabled(options.length - 1, -1)
            : undefined
        );
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(firstEnabled(0, 1));
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(firstEnabled(options.length - 1, -1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (active >= 0) choose(active);
    } else if (e.key === "Tab") {
      close();
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      clearTimeout(typed.current.timer);
      typed.current.text += e.key.toLowerCase();
      typed.current.timer = setTimeout(() => {
        typed.current.text = "";
      }, 600);
      const hit = options.findIndex(
        (o) => !o.disabled && String(o.label).toLowerCase().startsWith(typed.current.text)
      );
      if (hit >= 0) setActive(hit);
    }
  };

  return (
    <div ref={containerRef} className={cn("relative inline-block w-full min-w-[140px]", className)}>
      {name && <input type="hidden" name={name} value={value ?? ""} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKeyDown}
        className={cn(
          "flex w-full items-center justify-between gap-2 border border-black/[0.08] bg-white text-left font-normal text-[#1c2621]",
          "transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none shadow-[0_1px_2px_rgba(0,0,0,0.03)]",
          "hover:border-black/[0.15] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1b4332]/20 focus-visible:border-[#1b4332]",
          open && "border-[#1b4332] ring-2 ring-[#1b4332]/15 shadow-sm",
          "disabled:cursor-not-allowed disabled:bg-[#f6f4ee] disabled:opacity-50",
          radii[rounded] ?? radii.md,
          sizes[size],
          !selected && "text-[#6f7a73]",
          triggerClassName
        )}
        {...aria}
      >
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <ChevronDown
          size={16}
          strokeWidth={1.5}
          aria-hidden="true"
          className={cn(
            "shrink-0 text-[#6f7a73] transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          className={cn(
            "absolute left-0 z-50 max-h-60 w-full min-w-44 overflow-y-auto rounded-[14px] border border-black/[0.08] bg-[#fafaf8] p-1 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.15)]",
            flip ? "bottom-full mb-1.5" : "top-full mt-1.5",
            menuClassName
          )}
        >
          {options.length === 0 ? (
            <li className="px-3 py-2 text-[13px] text-[#6f7a73]">No options</li>
          ) : (
            options.map((o, i) => {
              const isSelected = i === selectedIndex;
              return (
                <li
                  key={o.value}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={o.disabled || undefined}
                  onMouseEnter={() => !o.disabled && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(i)}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] text-[#1c2621] transition-colors",
                    i === active && "bg-black/[0.05]",
                    isSelected && "bg-[var(--brand-lavender)]/60 font-semibold text-[var(--brand-ink)]",
                    o.disabled && "cursor-not-allowed opacity-40"
                  )}
                >
                  <span className="truncate">{o.label}</span>
                  {isSelected && (
                    <Check
                      size={15}
                      strokeWidth={2}
                      aria-hidden="true"
                      className="shrink-0 text-[var(--brand-indigo)]"
                    />
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

export { Select };
