import { animate } from "motion/react"

/**
 * The phone tab bar's selection bubble: a clear glass pill that glides from tab to tab. The tab bar
 * uses it to mark the current section, and the first-run tour to point at each tab.
 */

export type BubbleBox = { left: number; top: number; width: number; height: number }

/** Shape and fill. Pair it with one of the shadows below. */
export const GLASS_BUBBLE = "overflow-hidden rounded-full bg-linear-to-b from-white/25 to-white/5 backdrop-saturate-150"

// A bright rim, a soft inner glow and a shadow lifting it off the bar. Kept as whole class names so
// Tailwind finds them.
export const GLASS_SHADOW =
  "shadow-[inset_0_1px_1px_rgb(255_255_255/0.95),inset_0_-1px_1px_rgb(255_255_255/0.4),inset_0_0_0_1px_rgb(255_255_255/0.5),inset_0_0_14px_rgb(255_255_255/0.3),0_0_0_1px_rgb(255_255_255/0.35),0_8px_20px_-6px_rgb(0_0_0/0.45)]"
/** The same, with a spread that dims everything outside the bubble (the tour's scrim). */
export const GLASS_SHADOW_SCRIM =
  "shadow-[inset_0_1px_1px_rgb(255_255_255/0.95),inset_0_-1px_1px_rgb(255_255_255/0.4),inset_0_0_0_1px_rgb(255_255_255/0.5),inset_0_0_14px_rgb(255_255_255/0.3),0_0_0_1px_rgb(255_255_255/0.35),0_8px_20px_-6px_rgb(0_0_0/0.45),0_0_0_9999px_rgb(0_0_0/0.5)]"

/** The highlight across the bubble's top. */
export function GlassShine() {
  return <span aria-hidden="true" className="absolute inset-x-[18%] top-[3px] h-[42%] rounded-full bg-linear-to-b from-white/55 to-white/0" />
}

/**
 * Moves the bubble to `box`: it pops in when there was nothing before, and otherwise glides there,
 * stretching as it goes and settling with a little give. With reduced motion it just appears.
 */
export function glideBubble(el: HTMLElement, box: BubbleBox, prev: BubbleBox | null, reduced: boolean) {
  const frame = { x: box.left, y: box.top, width: box.width, height: box.height }
  if (!prev || reduced) {
    animate(el, frame, { duration: 0 })
    if (!prev) {
      animate(el, { scale: reduced ? 1 : [0.7, 1], opacity: [0, 1] }, reduced ? { duration: 0.12 } : { type: "spring", stiffness: 420, damping: 24 })
    }
  } else if (Math.abs(prev.left - box.left) > 1 || Math.abs(prev.width - box.width) > 1) {
    animate(el, frame, { type: "spring", stiffness: 320, damping: 28 })
    animate(el, { scaleX: [1, 1.22, 1], scaleY: [1, 0.86, 1] }, { duration: 0.46, ease: "easeInOut" })
  } else {
    animate(el, frame, { duration: 0 })
  }
}

/** Fades the bubble out where nothing is selected. */
export function hideBubble(el: HTMLElement, reduced: boolean) {
  animate(el, { opacity: 0, scale: reduced ? 1 : 0.85 }, { duration: reduced ? 0.08 : 0.16 })
}
