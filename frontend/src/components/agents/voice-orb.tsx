"use client";
// beui.dev/components/agents/voice-orb

import {
  isMotionValue,
  motion,
  type MotionValue,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import {
  type ComponentProps,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createOrbRenderer } from "@/components/agents/voice-orb/renderer";
import { SPRING_GLIDE } from "@/lib/ease";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const voiceOrbMessages = {
  unavailable: "Orb rendering unavailable",
};

export type VoiceOrbMessages = typeof voiceOrbMessages;

export type VoiceOrbProps = Omit<
  ComponentProps<"div">,
  "children" | "onError"
> & {
  /** Normalized activity, from 0 to 1. A MotionValue avoids React render loops. */
  activity?: number | MotionValue<number>;
  /** Optional caller-owned audio analyser. The component never requests a microphone. */
  analyser?: AnalyserNode | null;
  /** Base pigment, highlight and shadow, as #RGB or #RRGGBB hex colors. */
  colors?: readonly [string, string, string];
  /** Pause the material while keeping the current surface visible. */
  active?: boolean;
  speed?: number;
  /** Follow the system's reduced-motion setting (the default). Pass false where the motion is the point. */
  respectReducedMotion?: boolean;
  onError?: (error: Error) => void;
  /** Override any built-in string. */
  labels?: Partial<VoiceOrbMessages>;
};

const DEFAULT_COLORS = ["#e8754d", "#ffe0ac", "#346b52"] as const;
const level = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

/** A grainy liquid sphere whose surface and silhouette respond to voice activity. */
export function VoiceOrb({
  activity = 0,
  analyser = null,
  colors = DEFAULT_COLORS,
  active = true,
  speed = 1,
  respectReducedMotion = true,
  onError,
  className,
  style,
  "aria-label": label,
  labels,
  ...props
}: VoiceOrbProps) {
  const t = useMessages("voiceOrb", voiceOrbMessages, labels);
  const systemReducedMotion = useReducedMotion();
  const reducedMotion = respectReducedMotion && !!systemReducedMotion;
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof createOrbRenderer> | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const target = useMotionValue(0);
  const smooth = useSpring(target, SPRING_GLIDE);
  const transform = useTransform(
    smooth,
    (value) =>
      `translate3d(0, ${-value * 2}px, 0) scale(${1 + value * 0.04}, ${1 - value * 0.018})`,
  );
  const latest = useRef({
    activity,
    analyser,
    colors,
    active,
    speed,
    reducedMotion,
    onError,
  });
  useLayoutEffect(() => {
    latest.current = {
      activity,
      analyser,
      colors,
      active,
      speed,
      reducedMotion,
      onError,
    };
    const value =
      active && !reducedMotion
        ? level(isMotionValue(activity) ? activity.get() : activity)
        : 0;
    if (reducedMotion) {
      smooth.jump(0);
      target.set(0);
    } else target.set(value);
    renderer.current?.requestDraw();
  });

  useEffect(() => {
    if (!isMotionValue(activity)) return;
    return activity.on("change", (value) => {
      if (latest.current.active && !latest.current.reducedMotion)
        target.set(level(value));
      renderer.current?.requestDraw();
    });
  }, [activity, target]);

  useEffect(
    () => smooth.on("change", () => renderer.current?.requestDraw()),
    [smooth],
  );

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let sample: Uint8Array<ArrayBuffer> | null = null;
    let audioSource: AnalyserNode | null = null;
    const failed = (failure: Error) => {
      setError(failure);
      latest.current.onError?.(failure);
    };
    try {
      renderer.current = createOrbRenderer(
        element,
        () => {
          const current = latest.current;
          if (current.analyser && current.active && !current.reducedMotion) {
            if (
              audioSource !== current.analyser ||
              sample?.length !== current.analyser.fftSize
            ) {
              audioSource = current.analyser;
              sample = new Uint8Array(
                new ArrayBuffer(current.analyser.fftSize),
              );
            }
            if (sample) {
              current.analyser.getByteTimeDomainData(sample);
              let sum = 0;
              for (const byte of sample) sum += ((byte - 128) / 128) ** 2;
              target.set(level(Math.sqrt(sum / sample.length) * 3));
            }
          }
          return {
            activity:
              current.active && !current.reducedMotion
                ? level(smooth.get())
                : 0,
            colors: current.colors,
            speed: Number.isFinite(current.speed)
              ? Math.max(0, current.speed)
              : 1,
            animated:
              current.active &&
              !current.reducedMotion &&
              (current.speed > 0 || !!current.analyser),
          };
        },
        failed,
      );
    } catch (failure) {
      failed(failure instanceof Error ? failure : new Error(String(failure)));
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [smooth, target]);

  return (
    <div
      {...props}
      role="img"
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-slot="voice-orb"
      data-render-state={error ? "error" : "ready"}
      className={cn("relative aspect-square w-64 shrink-0", className)}
      style={style}
    >
      <motion.div
        className="size-full"
        style={{ transform: reducedMotion ? "none" : transform }}
      >
        {error ? (
          // Samvad: without WebGL (hardware acceleration off, macOS GPU switching, Safari's
          // context limit) draw the orb with CSS in the same colours, instead of an error.
          <CssOrb colors={colors} moving={active && !reducedMotion && speed > 0} label={t("unavailable")} />
        ) : (
          <canvas ref={canvas} className="block size-full" />
        )}
      </motion.div>
    </div>
  );
}

/** The orb drawn with CSS gradients, for browsers where WebGL is unavailable. */
function CssOrb({
  colors,
  moving,
  label,
}: {
  colors: readonly [string, string, string];
  moving: boolean;
  label: string;
}) {
  const [base, light, dark] = colors;
  return (
    <div
      data-fallback="css"
      title={label}
      className="relative size-full overflow-hidden rounded-full"
      style={{
        background: `radial-gradient(circle at 34% 30%, ${light} 0%, ${base} 48%, ${dark} 100%)`,
      }}
    >
      <div
        className={cn(
          "absolute -inset-1/4 opacity-55 blur-lg",
          moving && "animate-spin [animation-duration:14s]",
        )}
        style={{
          background: `conic-gradient(from 0deg, ${light}, ${base}, ${dark}, ${base}, ${light})`,
          mixBlendMode: "soft-light",
        }}
      />
      <div
        className="absolute inset-0 rounded-full"
        style={{
          background:
            "radial-gradient(circle at 30% 24%, rgba(255,255,255,0.55), transparent 42%)",
        }}
      />
    </div>
  );
}
