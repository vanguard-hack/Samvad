// Sends the offline outbox to Supabase when Samvad is back online: automatically (back online, tab
// shown again, app opened, something queued, every 15 s) or from the Sync button.
// Items go oldest first; each is deleted from the device only after the server confirms it.
import { useSyncExternalStore } from "react"

import { refreshInterpreterLists, replaySession, type FinishedSession } from "@/features/interpreter/sessions-api"
import { replayPatient } from "@/features/patients/offline-patients"
import { backendOnline, internetOnline } from "@/features/speech/box/connectivity"
import { supabase } from "@/lib/supabase"
import { isNetworkError, listItems, OUTBOX_EVENT, putItem, removeItem, type OutboxItem } from "./outbox"

/** How the last sync ended; the overlay shows it until dismissed. */
export type SyncOutcome = "synced" | "failed" | "paused" | "signin" | null

export interface SyncState {
  /** Items waiting to be sent (failed ones excluded). */
  pending: number
  /** Items the server refused; they stay until retried or discarded. */
  failed: number
  /** True while items are being sent: the overlay blocks the app. */
  running: boolean
  done: number
  total: number
  /** Label of the item being sent. */
  current: string | null
  outcome: SyncOutcome
  /** The overlay lists the failed items. */
  reviewing: boolean
  lastSyncedAt: number | null
  /** The last check found the internet or Samvad's server unreachable (navigator.onLine misses this). */
  offline: boolean
}

/** Fired on window after a sync that sent something, so open pages reload from Supabase. */
export const SYNCED_EVENT = "samvad:synced"

/** One item gets this long before the sync pauses (it retries later, safely: replays are idempotent). */
const ITEM_TIMEOUT_MS = 60_000
const RETRY_MS = 15_000

let state: SyncState = {
  pending: 0,
  failed: 0,
  running: false,
  done: 0,
  total: 0,
  current: null,
  outcome: null,
  reviewing: false,
  lastSyncedAt: null,
  offline: false,
}
const listeners = new Set<() => void>()

function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export const getSyncState = () => state

export function useSyncState() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    getSyncState,
  )
}

async function refreshCounts() {
  const items = await listItems().catch(() => [])
  const failed = items.filter((i) => i.error).length
  set({ pending: items.length - failed, failed })
}

/** Sends one item using the same API functions the app uses online. */
async function replay(item: OutboxItem): Promise<void> {
  if (item.kind.startsWith("patient.")) return replayPatient(item)
  if (item.kind === "interpreter.session") return replaySession(item.payload as FinishedSession)
  throw new Error(`Samvad can't sync this kind of change (${item.kind})`)
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("Timed out"), { name: "TimeoutError" })), ITEM_TIMEOUT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

function isSignInError(err: unknown) {
  const e = err as { status?: number; code?: string; message?: string } | null
  return e?.status === 401 || e?.code === "PGRST301" || /jwt/i.test(e?.message ?? "")
}

const warnBeforeLeaving = (e: BeforeUnloadEvent) => e.preventDefault()

const LISTS_EVERY_MS = 5 * 60_000
let listsAt = 0

/** Keeps the Interpreter's saved doctor and patient lists current while online. */
function refreshLists(force = false) {
  if (!force && Date.now() - listsAt < LISTS_EVERY_MS) return
  listsAt = Date.now()
  void refreshInterpreterLists().catch(() => (listsAt = 0)) // retried on the next check
}

async function work() {
  await refreshCounts()
  // Quiet checks first: while offline the overlay never flashes up.
  const reachable = (await internetOnline()) && (await backendOnline())
  set({ offline: !reachable })
  const items = await listItems()
  const blocked = new Set(items.filter((i) => i.error).map((i) => i.key))
  const queue = items.filter((i) => !i.error && !blocked.has(i.key))
  if (reachable && !queue.length) refreshLists()
  if (!queue.length || !reachable || !supabase) return
  const { error: authError } = await supabase.auth.refreshSession()
  if (authError) {
    if (!isNetworkError(authError)) set({ outcome: "signin" })
    return
  }

  set({ running: true, done: 0, total: queue.length, current: null, outcome: null, reviewing: false })
  window.addEventListener("beforeunload", warnBeforeLeaving)
  let outcome: SyncOutcome = "synced"
  let done = 0
  try {
    for (const item of queue) {
      if (blocked.has(item.key)) continue // an earlier change to the same record was refused
      set({ current: item.label })
      try {
        await withTimeout(replay(item))
        await removeItem(item.id)
        set({ done: ++done })
      } catch (err) {
        if (isNetworkError(err)) {
          set({ offline: true })
          outcome = "paused"
          break
        }
        if (isSignInError(err)) {
          outcome = "signin"
          break
        }
        await putItem({ ...item, attempts: item.attempts + 1, error: (err as Error)?.message || String(err) })
        blocked.add(item.key)
        outcome = "failed"
      }
    }
  } finally {
    window.removeEventListener("beforeunload", warnBeforeLeaving)
    await refreshCounts()
    // A pause before anything was sent stays quiet: the button already says what is waiting.
    const quiet = outcome === "paused" && done === 0
    set({
      running: false,
      current: null,
      outcome: quiet ? null : outcome,
      lastSyncedAt: outcome === "synced" ? Date.now() : state.lastSyncedAt,
    })
    if (done) {
      window.dispatchEvent(new Event(SYNCED_EVENT))
      refreshLists(true) // synced patients now have their SMV numbers
    }
  }
}

let inFlight: Promise<void> | null = null

/** Starts a sync unless one is running (in this tab or, with Web Locks, in another tab). */
export function syncNow(): Promise<void> {
  inFlight ??= (async () => {
    try {
      if (navigator.locks) await navigator.locks.request("samvad-sync", { ifAvailable: true }, async (lock) => lock && work())
      else await work()
    } catch {
      // IndexedDB unavailable or similar: nothing was deleted, the next trigger tries again.
      set({ running: false, current: null })
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

/** Closes the overlay's result (or the failed list). */
export const dismissOutcome = () => set({ outcome: null, reviewing: false })
export const openReview = () => set({ reviewing: true })

/** Sends a refused item again. */
export async function retryItem(item: OutboxItem) {
  await putItem({ ...item, error: null })
  await syncNow()
}

/** Gives up on a refused item: it is deleted from this device without being sent. */
export async function discardItem(item: OutboxItem) {
  await removeItem(item.id)
  await refreshCounts()
  if (state.failed === 0) set({ reviewing: false, outcome: state.outcome === "failed" ? null : state.outcome })
}

let started = false

/** Called once by the app shell after sign-in. */
export function startSync() {
  if (started) return
  started = true
  // Ask the browser not to clear unsynced changes when the disk runs low.
  void navigator.storage?.persist?.().catch(() => {})
  window.addEventListener("online", () => void syncNow())
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void syncNow())
  window.addEventListener(OUTBOX_EVENT, () => {
    void refreshCounts()
    if (!state.running) void syncNow()
  })
  // Also keeps the button's Offline state current when nothing is waiting (cheap: the checks are cached).
  setInterval(() => {
    if (!state.running) void syncNow()
  }, RETRY_MS)
  void syncNow()
}
