// Offline outbox: changes saved while Samvad can't reach Supabase, kept in IndexedDB until they
// sync. One database per signed-in user, so another account on this browser never sees or sends
// them. An item is removed only after the server confirms it (lib/offline/sync.ts).
// The same database also keeps copies of data loaded online that Samvad needs offline (the
// Interpreter's doctor and patient lists), refreshed while online and deleted on sign-out.
import { isUnreachable } from "@/features/speech/box/connectivity"
import { storedSession, supabase } from "@/lib/supabase"

export interface OutboxItem {
  id: number
  /** What to replay, e.g. "patient.create". */
  kind: string
  /** The record it belongs to (patient or session id): later items with the same key wait behind a failed one. */
  key: string
  /** Shown while syncing and in the failed list, e.g. the patient's name. */
  label: string
  payload: unknown
  createdAt: number
  attempts: number
  /** The server's reason when it refused the item; null while it is waiting. */
  error: string | null
}

export type NewOutboxItem = Pick<OutboxItem, "kind" | "key" | "label" | "payload">

/** Fired on window whenever the outbox changes. */
export const OUTBOX_EVENT = "samvad:outbox"

const STORE = "outbox"
const COPIES = "copies"
let opened: { userId: string; db: Promise<IDBDatabase> } | null = null

const dbName = (userId: string) => `samvad-offline-${userId}`

function open(userId: string): Promise<IDBDatabase> {
  if (opened?.userId === userId) return opened.db
  const db = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName(userId), 2)
    req.onupgradeneeded = () => {
      const d = req.result
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: "id", autoIncrement: true })
      if (!d.objectStoreNames.contains(COPIES)) d.createObjectStore(COPIES)
    }
    req.onsuccess = () => {
      // A newer version opened in another tab: let it upgrade, and reopen here next time.
      req.result.onversionchange = () => {
        req.result.close()
        if (opened?.db === db) opened = null
      }
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
  opened = { userId, db }
  db.catch(() => opened?.db === db && (opened = null)) // a failed open is retried next time
  return db
}

/**
 * The signed-in user's id, from the sign-in saved on this device: instant, also offline after the
 * hour-long token has expired (supabase-js's getSession would first retry refreshing it for 30 s).
 * It only picks this user's database on the device; the server checks every real request.
 */
export async function currentUserId(): Promise<string | null> {
  const saved = storedSession()?.user.id
  if (saved) return saved
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } }
  return data.session?.user.id ?? null
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  store = STORE,
): Promise<T | undefined> {
  const userId = await currentUserId()
  if (!userId) return undefined
  const db = await open(userId)
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = fn(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

const changed = () => window.dispatchEvent(new Event(OUTBOX_EVENT))

/** Keeps a copy of data loaded online for use offline, replacing the previous copy. */
export async function saveCopy(key: string, value: unknown): Promise<void> {
  await run("readwrite", (s) => s.put(value, key), COPIES)
}

/** The copy last saved under this key, if any. */
export async function readCopy<T>(key: string): Promise<T | undefined> {
  return run("readonly", (s) => s.get(key) as IDBRequest<T>, COPIES)
}

/** Saves a change for later. Throws if there is no signed-in user, so the caller never thinks it was kept. */
export async function enqueue(item: NewOutboxItem): Promise<void> {
  const full: Omit<OutboxItem, "id"> = { ...item, createdAt: Date.now(), attempts: 0, error: null }
  const id = await run("readwrite", (s) => s.add(full))
  if (id === undefined) throw new Error("Sign in again to save this change")
  changed()
}

/** Every item, oldest first. */
export async function listItems(): Promise<OutboxItem[]> {
  const items = (await run("readonly", (s) => s.getAll() as IDBRequest<OutboxItem[]>)) ?? []
  return items.sort((a, b) => a.id - b.id)
}

export async function putItem(item: OutboxItem): Promise<void> {
  await run("readwrite", (s) => s.put(item))
  changed()
}

export async function removeItem(id: number): Promise<void> {
  await run("readwrite", (s) => s.delete(id))
  changed()
}

/** Every waiting item of one record (patient or session), oldest first. */
export async function itemsFor(key: string): Promise<OutboxItem[]> {
  return (await listItems()).filter((i) => i.key === key)
}

/** Drops every item of one record without sending it (e.g. a patient added and deleted offline). */
export async function removeKey(key: string): Promise<void> {
  for (const item of await itemsFor(key)) await run("readwrite", (s) => s.delete(item.id))
  changed()
}

/** Returned by sendOrQueue when the change was kept for later instead of sent. */
export const QUEUED = Symbol("queued")

/**
 * Sends a change now, exactly as before, or keeps it in the outbox when the server can't be reached.
 * A record that already has changes waiting queues behind them, so they reach the server in order.
 * A refusal from the server (bad data, no permission) is thrown as before, never queued.
 */
export async function sendOrQueue<T>(item: NewOutboxItem, send: () => Promise<T>): Promise<T | typeof QUEUED> {
  if ((await itemsFor(item.key).catch(() => [])).length) {
    await enqueue(item)
    return QUEUED
  }
  try {
    return await send()
  } catch (err) {
    if (!isNetworkError(err)) throw err
    await enqueue(item)
    return QUEUED
  }
}

/** Deletes a signed-out user's offline database (it is empty: sign-out waits for the sync). */
export async function wipe(userId: string): Promise<void> {
  if (opened?.userId === userId) {
    const db = opened.db
    opened = null
    await db.then((d) => d.close()).catch(() => {})
  }
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(dbName(userId))
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })
  changed()
}

/**
 * True when a call failed because the server couldn't be reached, not because it refused.
 * fetch throws a TypeError, but supabase-js returns its network failures as error objects.
 */
export function isNetworkError(err: unknown): boolean {
  if (isUnreachable(err)) return true
  const e = err as { name?: string; message?: string; originalError?: unknown } | null
  if (!e || typeof e !== "object") return false
  if (e.name === "AuthRetryableFetchError" || e.name === "TimeoutError") return true
  if (e.originalError instanceof TypeError) return true
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(e.message ?? "")
}
