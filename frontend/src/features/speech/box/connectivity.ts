// Is the internet reachable from this browser? Decides when voice goes to the clinic's speech box.
//
// navigator.onLine only knows about the local network, so a tiny no-cors request to Sarvam's API
// host answers it (opaque: nothing is read, no key is sent). Cached: "online" for 20 s, "offline"
// for 5 s, so Samvad notices quickly when the internet is back. A failed online speech call
// (reportOffline) switches to the box at once.
import { getOfflineSettings } from "@/features/settings/offline-settings"

const PROBE_URL = "https://api.sarvam.ai/"
const PROBE_TIMEOUT_MS = 3000
const ONLINE_TTL_MS = 20_000
const OFFLINE_TTL_MS = 5_000

let state: { online: boolean; until: number } | null = null
let pending: Promise<boolean> | null = null

async function probe(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false
  try {
    await fetch(PROBE_URL, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return true
  } catch {
    return false
  }
}

function set(online: boolean) {
  state = { online, until: Date.now() + (online ? ONLINE_TTL_MS : OFFLINE_TTL_MS) }
  return online
}

export async function internetOnline(): Promise<boolean> {
  if (state && Date.now() < state.until) return state.online
  pending ??= probe()
    .then(set)
    .finally(() => (pending = null))
  return pending
}

/** An online speech call just failed to reach its service: use the box until the next check. */
export function reportOffline() {
  set(false)
  backend = { up: false, until: Date.now() + OFFLINE_TTL_MS }
}

if (typeof window !== "undefined") {
  window.addEventListener("offline", () => set(false))
  window.addEventListener("online", () => (state = null))
}

// The online voice also needs Samvad's backend (it holds the Sarvam key). When the laptop runs
// only the frontend, or the backend is down, voice goes to the box even with the internet up.
let backend: { up: boolean; until: number } | null = null
let backendPending: Promise<boolean> | null = null

export async function backendOnline(): Promise<boolean> {
  if (backend && Date.now() < backend.until) return backend.up
  backendPending ??= fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    .then(async (r) => r.ok && ((await r.json().catch(() => null)) as { speech?: boolean } | null)?.speech !== false)
    .catch(() => false)
    .then((up) => {
      backend = { up, until: Date.now() + (up ? ONLINE_TTL_MS : OFFLINE_TTL_MS) }
      return up
    })
    .finally(() => (backendPending = null))
  return backendPending
}

/** Whether voice should go to the speech box now (Settings → Offline mode → Use the speech box). */
export async function boxActive(): Promise<boolean> {
  const { mode } = getOfflineSettings()
  if (mode === "local") return true
  if (mode === "cloud") return false
  const [internet, api] = await Promise.all([internetOnline(), backendOnline()])
  return !internet || !api
}

/** Errors that mean the online path is unreachable (not an answer it gave). */
export function isUnreachable(err: unknown): boolean {
  if (err instanceof TypeError) return true // fetch's network failure
  const status = (err as { status?: number } | null)?.status
  return status === 502 || status === 503 || status === 504
}

/** True when Settings allow the box to stand in for a failed online call. */
export function boxAllowed(): boolean {
  return getOfflineSettings().mode !== "cloud"
}
