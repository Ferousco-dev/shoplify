import { cn } from "@/lib/cn";

export interface AppleSpinnerProps {
  /** Size in pixels or standard presets ('sm' = 16, 'md' = 24, 'lg' = 32, 'xl' = 48) */
  size?: "sm" | "md" | "lg" | "xl" | number;
  /** Optional caption displayed next to or below the spinner */
  label?: string;
  /** Layout orientation: 'row' (default) or 'column' */
  layout?: "row" | "column";
  /** Number of radial slashes: 8 or 12 (default: 12, Apple standard) */
  blades?: 8 | 12;
  /** Custom classes for colors, layout or sizing (e.g. text-primary, text-text-muted) */
  className?: string;
}

const SIZE_MAP = {
  sm: 16,
  md: 24,
  lg: 32,
  xl: 48,
};

/**
 * Apple iOS / macOS style Activity Indicator with radial slashes.
 * Staggered negative delays produce the smooth sequential fade trail
 * familiar from native iOS and macOS UI.
 */
export function AppleSpinner({
  size = "md",
  label,
  layout = "row",
  blades = 12,
  className,
}: AppleSpinnerProps) {
  const pixelSize = typeof size === "number" ? size : SIZE_MAP[size] ?? 24;
  const count = blades === 8 ? 8 : 12;
  const stepAngle = 360 / count;

  return (
    <div
      role="status"
      aria-label={label || "Loading"}
      className={cn(
        "inline-flex items-center justify-center text-text-muted",
        layout === "column" ? "flex-col gap-2" : "gap-2.5",
        className
      )}
    >
      <svg
        width={pixelSize}
        height={pixelSize}
        viewBox="0 0 24 24"
        fill="currentColor"
        className="shrink-0"
        aria-hidden="true"
      >
        <style>
          {`
            @keyframes apple-spinner-fade {
              0% { opacity: 1; }
              100% { opacity: 0.15; }
            }
          `}
        </style>
        {Array.from({ length: count }).map((_, i) => (
          <rect
            key={i}
            x="11"
            y="2"
            width="2"
            height="5.5"
            rx="1"
            transform={`rotate(${i * stepAngle} 12 12)`}
            style={{
              animation: "apple-spinner-fade 1s linear infinite",
              animationDelay: `-${((count - i) / count).toFixed(3)}s`,
            }}
          />
        ))}
      </svg>
      {label && (
        <span className="font-ui-label text-ui-label text-text-muted select-none">
          {label}
        </span>
      )}
    </div>
  );
}

export default AppleSpinner;
