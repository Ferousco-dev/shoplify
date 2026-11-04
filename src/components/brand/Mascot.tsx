"use client";

import React from "react";
import { cn } from "@/lib/cn";

export type MascotMood =
  | "happy"
  | "thumbsUp"
  | "excited"
  | "sad"
  | "thinking"
  | "sleeping"
  | "confident"
  | "encouraging"
  | "neutral";

export type MascotAnimation = "wave" | "float" | "breathe" | "walkIn" | "runIn" | "slideIn" | "clap";

type ArmPose = { d: string; hand: [number, number] };

const ARMS: Record<string, ArmPose> = {
  restL: { d: "M14 38C10 39 8 43 8.5 46.5", hand: [8, 49] },
  restR: { d: "M58 38C62 39 64 43 63.5 46.5", hand: [64, 49] },
  upL: { d: "M14 34C10 30 7 22 6.5 16", hand: [6, 12.5] },
  upR: { d: "M58 34C62 30 65 22 65.5 16", hand: [66, 12.5] },
  waveR: { d: "M58 35C62.5 32 66 26 67 21", hand: [67.5, 17.5] },
  thinkR: { d: "M58 40C61 38 62 34 61 30", hand: [60.5, 27] },
  clapL: { d: "M14 40C18 44 23 48 27.5 50", hand: [30, 51] },
  clapR: { d: "M58 40C54 44 49 48 44.5 50", hand: [42, 51] },
};

const THUMB = "M66 10.5V5.5";

const BROWS: Record<string, [string | null, string | null]> = {
  sad: ["M23.5 26.5 L31 28.6", "M48.5 26.5 L41 28.6"],
  surprised: ["M23.5 25.4 Q28 22.4 32.5 25.4", "M39.5 25.4 Q44 22.4 48.5 25.4"],
  excited: ["M23.8 26 Q28 23.4 32 26", "M40 26 Q44 23.4 48.2 26"],
  thinking: [null, "M39.5 25.6 Q44 23 48.5 25.2"],
  confident: ["M23.5 27.4 Q28 26.4 32.5 27.2", "M39.5 25.4 Q44 23.6 48.5 25.4"],
  encouraging: ["M23.8 27 Q28 25.6 32 27", "M40 27 Q44 25.6 48.2 27"],
};

type MoodSpec = {
  mouth: string;
  eyes: string;
  arms: [string, string];
  thumb?: boolean;
  front?: boolean;
  clap?: boolean;
  tear?: boolean;
  dots?: boolean;
  zzz?: boolean;
};

const MOODS: Record<string, MoodSpec> = {
  happy: {
    mouth: "M30 40 Q36 46.4 42 40",
    eyes: "squint",
    arms: ["restL", "restR"],
  },
  thumbsUp: {
    mouth: "M30.5 40.5 Q36 46 41.5 40.5",
    eyes: "squint",
    arms: ["restL", "upR"],
    thumb: true,
  },
  excited: {
    mouth: "open",
    eyes: "wide",
    arms: ["upL", "upR"],
  },
  sad: {
    mouth: "M30.5 44 Q36 38.6 41.5 44",
    eyes: "down",
    arms: ["restL", "restR"],
    tear: true,
  },
  thinking: {
    mouth: "M32.5 42.5 H39.5",
    eyes: "up",
    arms: ["restL", "thinkR"],
    dots: true,
  },
  sleeping: {
    mouth: "M33 42.5 Q36 44.6 39 42.5",
    eyes: "closed",
    arms: ["restL", "restR"],
    zzz: true,
  },
  confident: {
    mouth: "M30.5 41.5 Q37 45.5 42 41",
    eyes: "squint",
    arms: ["restL", "upR"],
    thumb: true,
  },
  encouraging: {
    mouth: "M30.5 40.5 Q36 45.5 41.5 40.5",
    eyes: "wide",
    arms: ["restL", "waveR"],
  },
  neutral: {
    mouth: "M31 41.5 Q36 43 41 41.5",
    eyes: "dots",
    arms: ["restL", "restR"],
  },
};

function Brows({ mood }: { mood: string }) {
  const pair = BROWS[mood];
  if (!pair) return null;
  const [left, right] = pair;
  return (
    <g stroke="var(--flo-ink)" strokeWidth={2.4}>
      {left && <path d={left} />}
      {right && <path d={right} />}
    </g>
  );
}

function Eyes({ variant }: { variant: string }) {
  if (variant === "squint") {
    return (
      <g stroke="var(--flo-ink)" strokeWidth={2.6} className="tf-mascot-eyes">
        <path d="M25 33 Q28.5 28.5 32 33" />
        <path d="M40 33 Q43.5 28.5 47 33" />
      </g>
    );
  }
  if (variant === "closed") {
    return (
      <g stroke="var(--flo-ink)" strokeWidth={2.4}>
        <path d="M25 33.5 Q28.5 36.5 32 33.5" />
        <path d="M40 33.5 Q43.5 36.5 47 33.5" />
      </g>
    );
  }
  const geometry =
    variant === "wide"
      ? { rx: 3.4, ry: 4.8, cy: 33 }
      : variant === "up"
      ? { rx: 2.8, ry: 3.6, cy: 30.5 }
      : variant === "down"
      ? { rx: 2.8, ry: 3.6, cy: 34.5 }
      : { rx: 2.8, ry: 3.8, cy: 33 };

  return (
    <g className="tf-mascot-eyes" stroke="none">
      {[28.5, 43.5].map((cx) => (
        <ellipse
          key={cx}
          cx={cx}
          cy={geometry.cy}
          rx={geometry.rx}
          ry={geometry.ry}
          fill="var(--flo-ink)"
        />
      ))}
    </g>
  );
}

function Mouth({ shape }: { shape: string }) {
  if (shape === "open") {
    return (
      <g>
        <path
          d="M31 39.5 Q36 37 41 39.5 Q36 48.5 31 39.5Z"
          fill="var(--flo-ink)"
          stroke="var(--flo-ink)"
          strokeWidth={1.8}
        />
        <path
          d="M32.6 45.6 Q36 43.2 39.4 45.6 Q38 47.4 36 47.4 Q34 47.4 32.6 45.6Z"
          fill="var(--flo-accent)"
          stroke="none"
        />
      </g>
    );
  }
  return <path d={shape} stroke="var(--flo-ink)" strokeWidth={2.6} />;
}

function Arm({ pose, thumb }: { pose: ArmPose; thumb?: boolean }) {
  const [hx, hy] = pose.hand;
  return (
    <>
      <path d={pose.d} stroke="var(--flo-ink)" strokeWidth={3} />
      {thumb && <path d={THUMB} stroke="var(--flo-ink)" strokeWidth={5.2} />}
      {thumb && <path d={THUMB} stroke="var(--flo-hi)" strokeWidth={2.2} />}
      <circle
        cx={hx}
        cy={hy}
        r={3.9}
        fill="var(--flo-hi)"
        stroke="var(--flo-ink)"
        strokeWidth={1.8}
      />
    </>
  );
}

export interface MascotProps {
  mood?: MascotMood;
  size?: number;
  animation?: MascotAnimation;
  className?: string;
  title?: string;
  showTicks?: boolean;
}

export default function Mascot({
  mood = "neutral",
  size = 96,
  animation,
  className,
  title,
  showTicks = true,
}: MascotProps) {
  const spec = MOODS[mood] ?? MOODS.neutral;
  const [armL, armR] = spec.arms;

  return (
    <svg
      viewBox="0 0 72 76"
      width={size}
      height={(size * 76) / 72}
      role={title ? "img" : "presentation"}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : "true"}
      className={cn(
        "tf-mascot shrink-0 overflow-visible",
        animation && `tf-m-${animation}`,
        className
      )}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Ground shadow */}
      <ellipse
        cx="36"
        cy="66"
        rx="19"
        ry="2.8"
        fill="var(--flo-ink)"
        opacity="0.12"
        stroke="none"
      />
      {/* Feet */}
      <g className="tf-mascot-feet" stroke="none">
        <rect x="19.5" y="58.6" width="14" height="7.4" rx="3.7" fill="var(--flo-ink)" />
        <rect x="38.5" y="58.6" width="14" height="7.4" rx="3.7" fill="var(--flo-ink)" />
      </g>

      {/* Arms behind */}
      {!spec.front && (
        <g className="tf-mascot-arms">
          <Arm pose={ARMS[armL]} />
          <Arm pose={ARMS[armR]} thumb={spec.thumb} />
        </g>
      )}

      {/* Body sheet */}
      <path
        d="M27 6H49C54.5 6 58 9.5 58 15V51C58 56.5 54.5 60 49 60H23C17.5 60 14 56.5 14 51V19Z"
        fill="var(--flo-body)"
        stroke="var(--flo-ink)"
        strokeWidth={2.6}
      />

      {/* Folded dog-ear */}
      <path
        d="M27 6V13C27 16.5 24.5 19 21 19H14Z"
        fill="var(--flo-accent)"
        stroke="var(--flo-ink)"
        strokeWidth={2.2}
      />

      {/* Lime stripe */}
      <path d="M31 19.6H51" stroke="var(--flo-hi)" strokeWidth={3.6} />

      {/* Rosy cheeks */}
      <g fill="var(--flo-accent)" opacity="0.16" stroke="none">
        <ellipse cx="22" cy="40" rx="3.6" ry="2.4" />
        <ellipse cx="50" cy="40" rx="3.6" ry="2.4" />
      </g>

      <Brows mood={mood} />
      <Eyes variant={spec.eyes} />
      <Mouth shape={spec.mouth} />

      {/* Front arms */}
      {spec.front && (
        <g className={cn("tf-mascot-arms", spec.clap && "tf-mascot-clap")}>
          <Arm pose={ARMS[armL]} />
          <Arm pose={ARMS[armR]} />
        </g>
      )}

      {/* Checkboxes on margin */}
      {showTicks && !spec.front && (
        <g strokeWidth={1.8}>
          {[45.5, 52.5].map((y) => (
            <g key={y} className="tf-mascot-tick">
              <rect
                x="19.5"
                y={y}
                width="5"
                height="5"
                rx="1.4"
                stroke="var(--flo-ink)"
                fill="#fff"
              />
              <path
                d={`M20.6 ${y + 2.5}L22 ${y + 3.9}L25 ${y + 0.6}`}
                className="tf-mascot-check"
                stroke="var(--flo-accent)"
                strokeWidth={1.9}
              />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}
