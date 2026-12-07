import { useSyncExternalStore } from "react"

/**
 * Lets the phone tab bar's middle button start and end the interpreter while the interpreter page
 * is open (on phones the page has no mic button of its own). The page registers its controls and
 * reports whether a session is running and whether one can start.
 */

export type InterpreterControl = {
  active: boolean
  canStart: boolean
  start: () => void
  end: () => void
}

let control: InterpreterControl | null = null
const subscribers = new Set<() => void>()

function notify() {
  subscribers.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  subscribers.add(fn)
  return () => subscribers.delete(fn)
}

/** The page registers (and re-registers on every change); returns the unregister function. */
export function registerInterpreterControl(next: InterpreterControl): () => void {
  control = next
  notify()
  return () => {
    if (control === next) {
      control = null
      notify()
    }
  }
}

/** The interpreter page's controls, or null when the page isn't open. */
export function useInterpreterControl() {
  return useSyncExternalStore(subscribe, () => control, () => null)
}
