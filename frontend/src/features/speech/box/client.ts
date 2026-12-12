// The clinic's speech box, called from the browser through the frontend server's /box relay
// (box-relay.ts: the box sends no CORS headers). No Samvad backend and no internet are involved.
//   STT  AI4Bharat IndicConformer: POST /transcribe (file, lang, decoder) -> {text, lang}. No English.
//   TTS  AI4Bharat Indic-TTS: POST /tts {text, lang, speaker} -> WAV; GET /health lists `in_memory`.
import { getOfflineSettings } from "@/features/settings/offline-settings"
import { getLanguage } from "@/i18n/languages"
import { ApiError } from "@/lib/api"

/** Languages the box's speech recognition knows, as Samvad codes (Konkani is "kok" there). */
export const BOX_STT_LANGUAGES = [
  "as", "bn", "brx", "doi", "gu", "hi", "kn", "gom", "ks", "mai", "ml", "mni", "mr", "ne", "or", "pa", "sa", "sat",
  "sd", "ta", "te", "ur",
] as const
/** Voices the box ships with; /health says which are loaded now. */
export const BOX_TTS_DEFAULT = ["en", "hi", "mr", "kn", "ta", "te", "ml", "gu", "bn"]

/** Samvad code -> the box's STT code; null when it can't hear the language (English). Bhojpuri is heard as Hindi. */
export function boxSttCode(code: string | null | undefined): string | null {
  if (code === "bho") return "hi"
  if (code === "gom") return "kok"
  return code && (BOX_STT_LANGUAGES as readonly string[]).includes(code) ? code : null
}

function headers(kind: "stt" | "tts", extra: Record<string, string> = {}): Record<string, string> {
  const s = getOfflineSettings()
  return s.host ? { ...extra, "X-Box-Host": s.host, "X-Box-Port": String(kind === "stt" ? s.sttPort : s.ttsPort) } : extra
}

async function failure(res: Response, fallback: string): Promise<ApiError> {
  let detail = fallback
  try {
    detail = ((await res.json()) as { detail?: string }).detail ?? fallback
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, typeof detail === "string" ? detail : fallback)
}

async function call(kind: "stt" | "tts", path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  try {
    return await fetch(`/box/${kind}${path}`, { ...init, headers: headers(kind, init.headers as Record<string, string>), signal, cache: "no-store" })
  } catch (err) {
    if (init.signal?.aborted) throw err
    throw new ApiError(503, "The speech box can't be reached. Check that it is on and connected to this network.")
  }
}

/** The text of one WAV recording, in a known language (the box can't detect one). */
export async function boxTranscribe(wav: Blob, language: string, signal?: AbortSignal): Promise<string> {
  const code = boxSttCode(language)
  if (!code) throw new ApiError(400, `Offline speech recognition can't hear ${getLanguage(language).englishName}`)
  const form = new FormData()
  form.append("file", wav, "speech.wav")
  form.append("lang", code)
  form.append("decoder", getOfflineSettings().decoder)
  const res = await call("stt", "/transcribe", { method: "POST", body: form, signal }, 60_000)
  if (!res.ok) throw await failure(res, "Offline speech recognition error")
  return String(((await res.json()) as { text?: string }).text ?? "").trim()
}

type Health = { ok: boolean; body: unknown }
let ttsLoaded: { key: string; until: number; languages: string[] } | null = null

export async function boxHealth(kind: "stt" | "tts", signal?: AbortSignal): Promise<Health> {
  try {
    const res = await call(kind, "/health", { signal }, 5000)
    if (!res.ok) return { ok: false, body: null }
    return { ok: true, body: await res.json().catch(() => null) }
  } catch {
    return { ok: false, body: null }
  }
}

/** The voice languages loaded on the box now (its /health `in_memory`), cached for a minute. */
export async function boxVoices(signal?: AbortSignal): Promise<string[]> {
  const s = getOfflineSettings()
  const key = `${s.host}:${s.ttsPort}`
  if (ttsLoaded && ttsLoaded.key === key && Date.now() < ttsLoaded.until) return ttsLoaded.languages
  const health = await boxHealth("tts", signal)
  const body = health.body as { in_memory?: unknown } | null
  const languages = health.ok && Array.isArray(body?.in_memory) ? body.in_memory.filter((c): c is string => typeof c === "string") : BOX_TTS_DEFAULT
  ttsLoaded = { key, until: Date.now() + 60_000, languages }
  return languages
}

/** The letters each box voice can read. Its model fails (500) on text with none of them. */
const SCRIPTS: Record<string, RegExp> = {
  en: /[A-Za-z]/,
  hi: /[\u0900-\u097F]/,
  mr: /[\u0900-\u097F]/,
  bn: /[\u0980-\u09FF]/,
  gu: /[\u0A80-\u0AFF]/,
  ta: /[\u0B80-\u0BFF]/,
  te: /[\u0C00-\u0C7F]/,
  kn: /[\u0C80-\u0CFF]/,
  ml: /[\u0D00-\u0D7F]/,
}

/**
 * Which voice reads this text. Indian-language voices read mixed text ("BP 120/80 है") but fail on
 * text with no letters of their script ("OK", "120", a drug name): English words and bare numbers
 * are read by the English voice then, which is what they are. null: nothing to say (punctuation).
 */
export function voiceFor(text: string, language: string, loaded: string[]): string | null {
  const own = SCRIPTS[language]
  if (!own || own.test(text)) return language
  if (/[A-Za-z0-9]/.test(text) && loaded.includes("en")) return "en"
  // English selected but the text is in an Indian script: the voice of that script, if loaded.
  const other = loaded.find((code) => code !== "en" && SCRIPTS[code]?.test(text))
  return other ?? null
}

/** A short silent WAV, for text with nothing to say. */
function silence(): Blob {
  const header = new DataView(new ArrayBuffer(44 + 2205 * 2))
  const put = (o: number, t: string) => [...t].forEach((c, i) => header.setUint8(o + i, c.charCodeAt(0)))
  put(0, "RIFF")
  header.setUint32(4, 36 + 4410, true)
  put(8, "WAVEfmt ")
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, 22050, true)
  header.setUint32(28, 44100, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  put(36, "data")
  header.setUint32(40, 4410, true)
  return new Blob([header.buffer], { type: "audio/wav" })
}

/** Spoken WAV in the box's voice (female or male, from Settings). 400 for a language it has no voice for. */
export async function boxSpeak(text: string, language: string, signal?: AbortSignal): Promise<Blob> {
  const loaded = await boxVoices(signal)
  if (!loaded.includes(language)) {
    // Never a stand-in voice: the page shows the text instead.
    throw new ApiError(400, `No offline voice for ${getLanguage(language).englishName}`)
  }
  const voice = voiceFor(text, language, loaded)
  if (!voice) return silence()
  // The model can't say a lone digit ("4"): say it as a word.
  const digit = /^\s*(\d)\s*[.?!]?\s*$/.exec(text)
  if (digit && voice === "en") text = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][Number(digit[1])]
  const res = await call(
    "tts",
    "/tts",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text.trim(), lang: voice, speaker: getOfflineSettings().voice }),
      signal,
    },
    60_000,
  )
  if (!res.ok) {
    throw await failure(
      res,
      res.status === 503
        ? "The offline voice is still loading, try again"
        : `The offline voice couldn't say this (speech box error ${res.status})`,
    )
  }
  return res.blob()
}
