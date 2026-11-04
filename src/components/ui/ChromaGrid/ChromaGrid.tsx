"use client";

import React, { useEffect, useLayoutEffect, useRef } from "react";
import Link from "next/link";
import "./ChromaGrid.css";

export interface ChromaItem {
  id?: string;
  image: string;
  title?: string;
  subtitle?: string;
  accent?: string;
  borderColor?: string;
  url?: string;
  alt?: string;
  meta?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ChromaGridProps {
  items?: ChromaItem[];
  columns?: number;
  minCardWidth?: number;
  gap?: number;
  radius?: number;
  softness?: number;
  damping?: number;
  fadeOut?: number;
  grayscale?: number;
  dim?: number;
  glow?: number;
  borderGlow?: number;
  reveal?: "spotlight" | "card";
  aspectRatio?: string;
  cardRadius?: number;
  showInfo?: boolean;
  frame?: boolean;
  theme?: "dark" | "light";
  className?: string;
  renderTopRight?: (item: ChromaItem, index: number) => React.ReactNode;
  renderBottom?: (item: ChromaItem, index: number) => React.ReactNode;
  onItemClick?: (item: ChromaItem, index: number) => void;
}

const THEMES: Record<string, Record<string, string>> = {
  dark: {
    "--chroma-frame": "rgba(38, 35, 46, 0.66)",
    "--chroma-frame-edge": "rgba(255, 255, 255, 0.08)",
    "--chroma-frame-highlight": "rgba(255, 255, 255, 0.07)",
    "--chroma-frame-shadow": "0 22px 44px -20px rgba(0, 0, 0, 0.8), 0 6px 16px -8px rgba(0, 0, 0, 0.5)",
    "--chroma-tile": "linear-gradient(180deg, #3a3644 0%, #27242f 100%)",
    "--chroma-tile-edge": "rgba(255, 255, 255, 0.07)",
    "--chroma-tile-highlight": "rgba(255, 255, 255, 0.12)",
    "--chroma-tile-shadow": "0 4px 10px -4px rgba(0, 0, 0, 0.7)",
    "--chroma-media-edge": "rgba(255, 255, 255, 0.06)",
    "--chroma-well": "rgba(255, 255, 255, 0.08)",
    "--chroma-ink": "#f4f4f5",
    "--chroma-muted": "rgba(244, 244, 245, 0.55)",
    "--chroma-hover": "brightness(1.12)",
    "--chroma-press": "brightness(0.85)",
  },
  light: {
    "--chroma-frame": "transparent",
    "--chroma-frame-edge": "transparent",
    "--chroma-frame-highlight": "transparent",
    "--chroma-frame-shadow": "none",
    "--chroma-tile": "#FDFAF4",
    "--chroma-tile-edge": "rgba(45, 42, 37, 0.08)",
    "--chroma-tile-highlight": "rgba(255, 255, 255, 0.5)",
    "--chroma-tile-shadow": "0 2px 8px -2px rgba(45, 42, 37, 0.05)",
    "--chroma-media-edge": "rgba(45, 42, 37, 0.06)",
    "--chroma-well": "#F6EFDE",
    "--chroma-ink": "#2D2A25",
    "--chroma-muted": "rgba(45, 42, 37, 0.65)",
    "--chroma-hover": "brightness(0.98)",
    "--chroma-press": "brightness(0.95)",
  },
};

const DEFAULT_ITEMS: ChromaItem[] = [
  {
    image: "https://images.unsplash.com/photo-1514519334989-3d5c8b1a9f91?w=800&q=80&auto=format&fit=crop",
    title: "Golden Hour",
    subtitle: "Sky study",
    accent: "#ff8a4c",
  },
  {
    image: "https://images.unsplash.com/photo-1520930528075-4ea5ead759f5?w=800&q=80&auto=format&fit=crop",
    title: "Steel Arches",
    subtitle: "Sculpture",
    accent: "#ff5a36",
  },
  {
    image: "https://images.unsplash.com/photo-1511300636408-a63a89df3482?w=800&q=80&auto=format&fit=crop",
    title: "Black Beach",
    subtitle: "Landscape",
    accent: "#a98bff",
  },
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const falloffStops = (softness: number) => {
  const core = clamp(1 - softness, 0, 0.95);
  const stops: string[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const u = clamp((t - core) / Math.max(0.0001, 1 - core), 0, 1);
    const alpha = 1 - u * u * u * (u * (u * 6 - 15) + 10);
    stops.push(`rgba(0, 0, 0, ${alpha.toFixed(3)}) ${(t * 100).toFixed(1)}%`);
  }
  return stops.join(", ");
};

export const ChromaGrid: React.FC<ChromaGridProps> = ({
  items,
  columns = 3,
  minCardWidth = 220,
  gap = 16,
  radius = 260,
  softness = 0.6,
  damping = 0.45,
  fadeOut = 0.6,
  grayscale = 0,
  dim = 0,
  glow = 0.25,
  borderGlow = 0.5,
  reveal = "card",
  aspectRatio = "4 / 3",
  cardRadius = 18,
  showInfo = true,
  frame = true,
  theme = "light",
  className = "",
  renderTopRight,
  renderBottom,
  onItemClick,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<{ damping: number; fadeOut: number; spotlight: boolean }>({
    damping,
    fadeOut,
    spotlight: reveal !== "card",
  });
  const placeRef = useRef<(() => void) | null>(null);
  const data = items?.length ? items : DEFAULT_ITEMS;
  settingsRef.current = { damping, fadeOut, spotlight: reveal !== "card" };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const state = { x: 0, y: 0, tx: 0, ty: 0, power: 0, target: 0, primed: false };
    let raf = 0;
    let last = 0;

    const place = () => {
      const box = root.getBoundingClientRect();
      root.querySelectorAll<HTMLElement>("[data-chroma-area]").forEach((node) => {
        const rect = node.getBoundingClientRect();
        node.style.setProperty("--chroma-ox", `${rect.left - box.left}px`);
        node.style.setProperty("--chroma-oy", `${rect.top - box.top}px`);
      });
    };
    placeRef.current = place;

    const frameHandler = (now: number) => {
      raf = 0;
      const s = settingsRef.current;
      if (!s) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      const follow = reduce ? 1 : 1 - Math.exp(-dt / Math.max(0.01, s.damping * 0.32));
      state.x += (state.tx - state.x) * follow;
      state.y += (state.ty - state.y) * follow;
      const span = state.target > state.power ? 0.1 : Math.max(0.02, s.fadeOut * 0.35);
      state.power += (state.target - state.power) * (reduce ? 1 : 1 - Math.exp(-dt / span));
      root.style.setProperty("--chroma-x", `${state.x.toFixed(2)}px`);
      root.style.setProperty("--chroma-y", `${state.y.toFixed(2)}px`);
      root.style.setProperty("--chroma-power", state.power.toFixed(4));
      const settled =
        Math.abs(state.tx - state.x) < 0.1 &&
        Math.abs(state.ty - state.y) < 0.1 &&
        Math.abs(state.target - state.power) < 0.002;
      if (settled) {
        state.power = state.target;
        root.style.setProperty("--chroma-power", state.power.toFixed(4));
        last = 0;
      } else {
        raf = requestAnimationFrame(frameHandler);
      }
    };

    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frameHandler);
    };

    const onMove = (event: PointerEvent) => {
      if (!settingsRef.current?.spotlight) return;
      const box = root.getBoundingClientRect();
      state.tx = event.clientX - box.left;
      state.ty = event.clientY - box.top;
      if (!state.primed || state.power < 0.02) {
        state.x = state.tx;
        state.y = state.ty;
        state.primed = true;
      }
      state.target = 1;
      wake();
    };

    const onLeave = () => {
      state.target = 0;
      wake();
    };

    const resizeObserver = new ResizeObserver(place);
    resizeObserver.observe(root);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerdown", onMove);
    root.addEventListener("pointerleave", onLeave);
    root.addEventListener("pointercancel", onLeave);
    place();

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerdown", onMove);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("pointercancel", onLeave);
      placeRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    placeRef.current?.();
  });

  const rootStyle: React.CSSProperties = {
    ...(THEMES[theme] ?? THEMES.light),
    ["--chroma-cols" as string]: Math.max(1, Math.round(columns)),
    ["--chroma-min" as string]: `${Math.max(80, minCardWidth)}px`,
    ["--chroma-gap" as string]: `${Math.max(0, gap)}px`,
    ["--chroma-r" as string]: `${Math.max(20, radius)}px`,
    ["--chroma-stops" as string]: falloffStops(clamp(softness, 0, 1)),
    ["--chroma-gray" as string]: clamp(grayscale, 0, 1),
    ["--chroma-dim" as string]: clamp(dim, 0, 0.9),
    ["--chroma-glow" as string]: clamp(glow, 0, 1),
    ["--chroma-border" as string]: clamp(borderGlow, 0, 1),
    ["--chroma-fade" as string]: `${Math.max(0, fadeOut)}s`,
    ["--chroma-ratio" as string]: aspectRatio,
    ["--chroma-radius" as string]: `${Math.max(0, cardRadius)}px`,
  };

  return (
    <div
      ref={rootRef}
      className={`chroma-grid${frame ? " has-frame" : ""}${className ? ` ${className}` : ""}`}
      data-reveal={reveal === "card" ? "card" : "spotlight"}
      style={rootStyle}
    >
      <div className="chroma-grid-inner">
        {data.map((item, index) => {
          const accent = item.accent ?? item.borderColor ?? "#1b4332";
          const key = item.id ?? `${item.title}-${index}`;
          const cardStyle: React.CSSProperties = {
            ["--chroma-accent" as string]: accent,
          };

          const body = (
            <>
              <span className="chroma-wash" aria-hidden="true" />
              <div className="chroma-media" data-chroma-area="">
                <img
                  className="chroma-mono"
                  src={item.image}
                  alt={item.alt ?? item.title ?? ""}
                  loading="lazy"
                />
                <img
                  className="chroma-color"
                  src={item.image}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                />
                <span className="chroma-media-rim" aria-hidden="true" />
                {renderTopRight && (
                  <div
                    className="absolute top-2.5 right-2.5 z-10"
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  >
                    {renderTopRight(item, index)}
                  </div>
                )}
              </div>
              {showInfo && (item.title || item.subtitle || renderBottom) && (
                <div className="chroma-info">
                  {item.title && <span className="chroma-title">{item.title}</span>}
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    {item.subtitle && <span className="chroma-subtitle flex-1 truncate">{item.subtitle}</span>}
                    {renderBottom && <div className="shrink-0">{renderBottom(item, index)}</div>}
                  </div>
                </div>
              )}
              <span className="chroma-card-rim" aria-hidden="true" />
              <span className="chroma-card-glow" aria-hidden="true" />
            </>
          );

          if (item.url) {
            return (
              <Link
                key={key}
                href={item.url}
                prefetch={true}
                className="chroma-card cursor-pointer"
                data-chroma-area=""
                style={cardStyle}
                onClick={(e) => {
                  if (onItemClick) {
                    onItemClick(item, index);
                  }
                }}
              >
                {body}
              </Link>
            );
          }

          return (
            <article
              key={key}
              className="chroma-card cursor-pointer"
              data-chroma-area=""
              style={cardStyle}
              onClick={() => onItemClick?.(item, index)}
            >
              {body}
            </article>
          );
        })}
      </div>
      {frame && <span className="chroma-frame-rim" aria-hidden="true" />}
    </div>
  );
};

export default ChromaGrid;
