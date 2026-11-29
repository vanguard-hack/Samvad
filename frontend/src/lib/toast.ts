// App-wide toasts for notifications and background work (Spectrum UI toast stack, mounted once by
// <Toaster />). Callable from anywhere, including outside React:
//
//   const id = toast.loading("Translating into Hindi…")
//   toast.update(id, { status: "success", title: "Translated" })   // or toast.dismiss(id)
//   toast.error("Couldn't save", { action: { label: "Retry", onClick: retry } })
import type { ToastInput } from "@/components/motion/animated-toast-stack"

type Options = Omit<ToastInput, "id" | "title" | "status">

export type ToastApi = {
  show: (input: ToastInput) => string
  update: (id: string, patch: Partial<ToastInput>) => void
  dismiss: (id: string) => void
}

let api: ToastApi | null = null
// Calls made before the toaster has mounted run as soon as it does.
let pending: ((api: ToastApi) => void)[] = []
let seed = 0

/** Called by <Toaster /> when it mounts (null when it unmounts). */
export function registerToaster(next: ToastApi | null) {
  api = next
  if (next) {
    const queued = pending
    pending = []
    queued.forEach((run) => run(next))
  }
}

function run(fn: (api: ToastApi) => void) {
  if (api) fn(api)
  else pending.push(fn)
}

function show(input: ToastInput) {
  const id = input.id ?? `samvad-toast-${Date.now()}-${seed++}`
  run((a) => a.show({ ...input, id }))
  return id
}

export const toast = {
  show,
  /** Background work in progress; stays until updated or dismissed. */
  loading: (title: string, options?: Options) => show({ duration: 0, ...options, title, status: "loading" }),
  success: (title: string, options?: Options) => show({ ...options, title, status: "success" }),
  error: (title: string, options?: Options) => show({ duration: 7000, ...options, title, status: "error" }),
  info: (title: string, options?: Options) => show({ ...options, title, status: "info" }),
  /** Change a toast, e.g. loading → success. Restarts its timer when `duration` is given. */
  update: (id: string, patch: Partial<ToastInput>) => run((a) => a.update(id, patch)),
  dismiss: (id: string) => run((a) => a.dismiss(id)),
}
