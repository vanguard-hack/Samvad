import { animate } from "motion/react"

/**
 * The phone tab bar's glass bubble: a light glass pill around a tab's icon and label (a circle
 * around the round voice button). The tab bar marks the current section with it, and the
 * first-run tour points with it. It has no flourish of its own: it just slides from tab to tab.
 */

export type BubbleBox = { left: number; top: number; width: number; height: number }

const PILL_PAD_X = 8
const PILL_PAD_Y = 4
const VOICE_PAD = 4
const GLIDE = { duration: 0.38, ease: [0.22, 1, 0.36, 1] as const }

/**
 * Shape and fill: one even, see-through tint (no gradient, no glow at the edges), which lifts and
 * richens what shows through it. Pair it with one of the shadows below.
 */
export const GLASS_BUBBLE = "rounded-full bg-white/[0.14] backdrop-brightness-110 backdrop-saturate-150"

// No rim: a soft sheen along the top, as light catches glass, and a shadow under it. Kept as whole
// class names so Tailwind finds them.
/** On the bar itself. */
export const GLASS_SHADOW = "shadow-[inset_0_1px_3px_rgb(255_255_255/0.35),0_4px_12px_-6px_rgb(0_0_0/0.25)]"
/** In the tour, with a spread that dims everything outside the bubble. */
export const GLASS_SHADOW_SCRIM = "shadow-[inset_0_1px_3px_rgb(255_255_255/0.45),0_6px_16px_-6px_rgb(0_0_0/0.35),0_0_0_9999px_rgb(0_0_0/0.5)]"

/** The box around what a tab shows (its icon and label), not the whole slot it sits in. */
function contentBox(el: HTMLElement): BubbleBox {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const child of Array.from(el.children)) {
    const c = child.getBoundingClientRect()
    if (c.width === 0) continue
    left = Math.min(left, c.left)
    top = Math.min(top, c.top)
    right = Math.max(right, c.right)
    bottom = Math.max(bottom, c.bottom)
  }
  if (left === Infinity) return el.getBoundingClientRect()
  return { left, top, width: right - left, height: bottom - top }
}

/** Where the bubble goes for a tab, in viewport coordinates. */
export function bubbleBox(el: HTMLElement, voice = false): BubbleBox {
  if (voice) {
    const b = (el.querySelector("button") ?? el).getBoundingClientRect()
    return { left: b.left - VOICE_PAD, top: b.top - VOICE_PAD, width: b.width + VOICE_PAD * 2, height: b.height + VOICE_PAD * 2 }
  }
  const c = contentBox(el)
  return { left: c.left - PILL_PAD_X, top: c.top - PILL_PAD_Y, width: c.width + PILL_PAD_X * 2, height: c.height + PILL_PAD_Y * 2 }
}

/** Puts the bubble at `box`: straight there the first time, a smooth slide after that. */
export function slideBubble(el: HTMLElement, box: BubbleBox, prev: BubbleBox | null, reduced: boolean) {
  el.style.opacity = "1"
  animate(el, { x: box.left, y: box.top, width: box.width, height: box.height }, prev && !reduced ? GLIDE : { duration: 0 })
}
