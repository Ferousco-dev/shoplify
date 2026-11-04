import React from "react";
import { cn } from "@/lib/cn";

export default function Logo({
  size = 26,
  withWordmark = false,
  className,
}: {
  size?: number;
  withWordmark?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2 select-none", className)}>
      <span
        className="flex items-center justify-center rounded-[8px] bg-[#1b4332] text-[#d6e87c] font-bold shadow-sm shrink-0"
        style={{
          width: size,
          height: size,
          fontSize: Math.max(12, Math.round(size * 0.48)),
        }}
        aria-hidden="true"
      >
        A
      </span>
      {withWordmark ? (
        <span className="text-[16px] font-semibold tracking-tight text-[#1b4332]">
          Alivio<span className="font-normal text-[#6f7a73]"> Plus</span>
        </span>
      ) : null}
    </span>
  );
}
