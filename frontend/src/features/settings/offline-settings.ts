// Offline mode settings (Settings → Offline mode), kept on this device. When the internet drops,
// the backend switches speech to the clinic's own speech box on the local network: AI4Bharat
// IndicConformer for speech to text and Indic-TTS for the voice. Every speech request carries these
// (speak(), the live microphone stream), and the backend decides per request (backend
// core/local_speech.py). An empty address uses the server's LOCAL_STT_URL / LOCAL_TTS_URL.
import { useSyncExternalStore } from "react"

/** auto: online services while the internet works, the speech box when it doesn't. */
export const OFFLINE_MODES = ["auto", "cloud", "local"] as const
export const OFFLINE_VOICES = ["female", "male"] as const
/** ctc is faster (about 1.5 s for 5 s of speech); rnnt a little slower. */
export const OFFLINE_DECODERS = ["ctc", "rnnt"] as const

export type OfflineSettings = {
  mode: (typeof OFFLINE_MODES)[number]
  /** The speech box's IP address or host name on the local network; "" = the server's default. */
  host: string
  /** The box's one endpoint, POST /interpreter: speech in; its text, translation and voice out. */
  interpreterPort: number
  voice: (typeof OFFLINE_VOICES)[number]
  decoder: (typeof OFFLINE_DECODERS)[number]
}

export const DEFAULT_OFFLINE_SETTINGS: OfflineSettings = {
  mode: "auto",
  host: "",
  interpreterPort: 8010,
  voice: "female",
  decoder: "ctc",
}

const KEY = "samvad.offlineSettings"
const listeners = new Set<() => void>()
let cache: { raw: string | null; value: OfflineSettings } | null = null

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

/** A port number, or null. */
export function validPort(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n < 65536 ? n : null
}

/** The address as the backend wants it: no scheme, path or port (ports have their own fields). */
export function cleanHost(value: string): string {
  let host = value.trim().replace(/^https?:\/\//i, "").split("/")[0]
  if (!host.startsWith("[") && host.split(":").length === 2) host = host.split(":")[0]
  return host.slice(0, 253)
}

function read(): OfflineSettings {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    // storage blocked: defaults
  }
  if (cache && cache.raw === raw) return cache.value
  let saved: Partial<Record<keyof OfflineSettings, unknown>> = {}
  try {
    saved = raw ? JSON.parse(raw) : {}
  } catch {
    // damaged value: defaults
  }
  const d = DEFAULT_OFFLINE_SETTINGS
  const value: OfflineSettings = {
    mode: pick(saved.mode, OFFLINE_MODES, d.mode),
    host: typeof saved.host === "string" ? cleanHost(saved.host) : d.host,
    interpreterPort: validPort(saved.interpreterPort) ?? d.interpreterPort,
    voice: pick(saved.voice, OFFLINE_VOICES, d.voice),
    decoder: pick(saved.decoder, OFFLINE_DECODERS, d.decoder),
  }
  cache = { raw, value }
  return value
}

export const getOfflineSettings = read

export function setOfflineSettings(patch: Partial<OfflineSettings> | null) {
  const next = patch === null ? DEFAULT_OFFLINE_SETTINGS : { ...read(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    cache = { raw: null, value: next }
  }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => e.key === KEY && listener()
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function useOfflineSettings(): OfflineSettings {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_OFFLINE_SETTINGS)
}

/** What each speech request sends to the backend (backend schemas/speech.py OfflinePrefs). */
export function offlineParams(): OfflineSettings {
  return read()
}
