import { useSyncExternalStore } from "react"

/**
 * Lets controls outside the floating assistant (the phone tab bar's voice button) turn voice mode
 * on and off, and show whether it is on. The assistant registers its toggle and reports its state.
 */

let active = false
const subscribers = new Set<() => void>()
let toggler: (() => void) | null = null

export function setVoiceActive(next: boolean) {
  if (active === next) return
  active = next
  subscribers.forEach((notify) => notify())
}

function subscribe(notify: () => void) {
  subscribers.add(notify)
  return () => subscribers.delete(notify)
}

export function useVoiceActive() {
  return useSyncExternalStore(subscribe, () => active, () => false)
}

/** The assistant registers what Ctrl+Space does; returns the unregister function. */
export function registerVoiceToggle(fn: () => void): () => void {
  toggler = fn
  return () => {
    if (toggler === fn) toggler = null
  }
}

/** Call from a click handler, so the browser allows the microphone and spoken replies. */
export function toggleVoiceMode() {
  toggler?.()
}
