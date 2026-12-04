// The doctor's voice and interpreter settings (Settings page), kept on this device. Every voice
// path reads them: speak() for the interpreter and assistant, the New patient voice intake, the
// live microphone stream, and the interpreter's starting language for the doctor.
import { useSyncExternalStore } from "react"

import { DEFAULT_VOICE_SHORTCUT, shortcutLabel, validShortcut } from "@/features/settings/voice-shortcut"
import { LANGUAGES } from "@/i18n/languages"

/** Sarvam bulbul:v3 voices; the backend accepts exactly these. "ishita" is Samvad's default. */
export const VOICES = [
  "ishita", "anand", "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan", "simran", "kavya",
  "amit", "dev", "shubh", "shreya", "ratan", "varun", "manan", "sumit", "roopa", "kabir", "aayan",
  "ashutosh", "advait", "tanya", "tarun", "sunny", "mani", "gokul", "vijay", "shruti", "suhani", "mohit",
  "kavitha", "rehan", "soham", "rupali",
] as const

/** Sarvam pace (0.5–2.0). */
export const SPEEDS = { slow: 0.85, normal: 1, fast: 1.2 } as const
/** Sarvam loudness (0.5–2.0 accepted by Samvad's backend). */
export const VOLUMES = { soft: 0.8, normal: 1, loud: 1.5 } as const
/** Extra quiet the interpreter waits after Sarvam hears the end of speech (~1 s), before speaking. */
export const PAUSES = { short: 400, normal: 1000, long: 2000 } as const
/**
 * A custom pause, in seconds of quiet in all (Sarvam's ~1 s included, so 1 s is the shortest).
 * Capped well below the interpreter's 15 s safety limit on waiting.
 */
export const CUSTOM_PAUSE = { min: 1, max: 10, step: 0.5, fallback: 2 } as const
/** Sarvam's speech-detection threshold; null leaves Sarvam's own default. */
export const NOISE = { normal: null, noisy: 0.7 } as const

export type SpeechSettings = {
  /** Samvad language code the interpreter starts with for the doctor; "" = the interface language. */
  doctorLanguage: string
  voice: (typeof VOICES)[number]
  speed: keyof typeof SPEEDS
  volume: keyof typeof VOLUMES
  pause: keyof typeof PAUSES | "custom"
  /** Seconds, used when `pause` is "custom". */
  customPause: number
  noise: keyof typeof NOISE
  /** Where Samvad listens: "" = the system default microphone, a microphone's deviceId, or
   *  "device-audio" = this device's own audio (interpreter only; see features/speech/audio-input). */
  inputDevice: string
  /** Keys that open the voice assistant, e.g. "Ctrl+Space" (see features/settings/voice-shortcut). */
  voiceShortcut: string
}

export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = {
  doctorLanguage: "",
  voice: "ishita",
  speed: "normal",
  volume: "normal",
  pause: "normal",
  customPause: CUSTOM_PAUSE.fallback,
  noise: "normal",
  inputDevice: "",
  voiceShortcut: DEFAULT_VOICE_SHORTCUT,
}

const KEY = "samvad.speechSettings"
/** Where the interpreter page used to remember the doctor's language; carried over once. */
const OLD_DOCTOR_LANGUAGE_KEY = "samvad.interpreter.doctorLanguage"
const LANGUAGE_CODES = LANGUAGES.map((l) => l.code)
const listeners = new Set<() => void>()
let cache: { raw: string | null; value: SpeechSettings } | null = null

/** A custom pause in range, to a tenth of a second; null otherwise. */
export function validCustomPause(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value.replace(",", ".")) : value
  if (typeof n !== "number" || !Number.isFinite(n) || n < CUSTOM_PAUSE.min || n > CUSTOM_PAUSE.max) return null
  return Math.round(n * 10) / 10
}

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

function read(): SpeechSettings {
  let raw: string | null = null
  let oldDoctorLanguage: string | null = null
  try {
    raw = localStorage.getItem(KEY)
    oldDoctorLanguage = localStorage.getItem(OLD_DOCTOR_LANGUAGE_KEY)
  } catch {
    // storage blocked: defaults
  }
  if (cache && cache.raw === raw) return cache.value
  let saved: Partial<Record<keyof SpeechSettings, unknown>> = {}
  try {
    saved = raw ? JSON.parse(raw) : {}
  } catch {
    // damaged value: defaults
  }
  const d = DEFAULT_SPEECH_SETTINGS
  const value: SpeechSettings = {
    doctorLanguage: pick(saved.doctorLanguage ?? oldDoctorLanguage, LANGUAGE_CODES, d.doctorLanguage),
    voice: pick(saved.voice, VOICES, d.voice),
    speed: pick(saved.speed, Object.keys(SPEEDS) as SpeechSettings["speed"][], d.speed),
    volume: pick(saved.volume, Object.keys(VOLUMES) as SpeechSettings["volume"][], d.volume),
    pause: pick(saved.pause, [...Object.keys(PAUSES), "custom"] as SpeechSettings["pause"][], d.pause),
    customPause: validCustomPause(saved.customPause) ?? d.customPause,
    noise: pick(saved.noise, Object.keys(NOISE) as SpeechSettings["noise"][], d.noise),
    inputDevice: typeof saved.inputDevice === "string" && saved.inputDevice.length <= 256 ? saved.inputDevice : d.inputDevice,
    voiceShortcut: saved.voiceShortcut === undefined ? d.voiceShortcut : validShortcut(saved.voiceShortcut),
  }
  cache = { raw, value }
  return value
}

export const getSpeechSettings = read

export function setSpeechSettings(patch: Partial<SpeechSettings> | null) {
  const next = patch === null ? DEFAULT_SPEECH_SETTINGS : { ...read(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage blocked: the change lasts until reload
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

export function useSpeechSettings(): SpeechSettings {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_SPEECH_SETTINGS)
}

/** What each text-to-speech request sends to the backend. */
export function voiceParams() {
  const s = read()
  return { speaker: s.voice, pace: SPEEDS[s.speed], loudness: VOLUMES[s.volume] }
}

/** Extra wait (ms) the interpreter allows after Sarvam reports the end of speech, before it speaks. */
export function quietMs() {
  const s = read()
  return s.pause === "custom" ? Math.max(0, Math.round(s.customPause * 1000) - 1000) : PAUSES[s.pause]
}

/** The whole pause in seconds, as the interpreter's hint states it (presets to the nearest half second). */
export function pauseSeconds(s: SpeechSettings) {
  return s.pause === "custom" ? s.customPause : Math.round((1000 + PAUSES[s.pause]) / 500) / 2
}

/** The voice assistant's shortcut as the doctor sees it, e.g. "Ctrl+Space"; follows Settings. */
export function useVoiceShortcutLabel(): string {
  return shortcutLabel(useSpeechSettings().voiceShortcut)
}

/** Added to the live microphone stream's start message. */
export function noiseParams(): { threshold?: number } {
  const threshold = NOISE[read().noise]
  return threshold === null ? {} : { threshold }
}
