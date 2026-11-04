import { Icon } from "@/components/ui/icon";

/**
 * The brand lockup: mark on a green tile, plus the wordmark.
 *
 * Matches the sidebar rather than using /logo.png, which is a 1536x1024 image
 * with the mark small inside a lot of empty canvas, scaled down to fit a
 * header it all but disappears.
 */
export function AlivioLockup({ size = "md" }: { size?: "md" | "lg" }) {
  const tile = size === "lg" ? "w-12 h-12 rounded-2xl" : "w-9 h-9 rounded-xl";
  const glyph = size === "lg" ? 26 : 20;
  const text = size === "lg" ? "text-2xl" : "text-lg";

  return (
    <span className="inline-flex items-center gap-sm">
      <span
        className={`flex items-center justify-center ${tile} bg-primary text-on-primary shadow-sm`}
      >
        <Icon name="spa" size={glyph} filled />
      </span>
      <span className={`font-section-heading ${text} leading-none text-primary`}>
        Alivio<span className="text-text-primary"> Plus</span>
      </span>
    </span>
  );
}
