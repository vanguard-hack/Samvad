// The clinic's speech box, called from the browser through the frontend server's /box relay
// (box-relay.ts: the box sends no CORS headers). No Samvad backend and no internet are involved.
//   STT  AI4Bharat IndicConformer: POST /transcribe (file, lang, decoder) -> {text, lang}. No English.
//   TTS  AI4Bharat Indic-TTS: POST /tts {text, lang, speaker} -> WAV; GET /health lists `in_memory`.
//   Interpreter (port 8007): POST /interpreter (file, src_lang, tgt_lang, speaker, decoder, speech)
//        -> {source: {lang, text}, translation: {lang, text, route}, speech: {mime, audio_base64, ...}, warnings}
import { getOfflineSettings } from "@/features/settings/offline-settings"
import { numbersToDigits } from "@/features/interpreter/numbers"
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

type Kind = "stt" | "tts" | "interp"

function headers(_kind: Kind, extra: Record<string, string> = {}): Record<string, string> {
  const s = getOfflineSettings()
  // One server: /interpreter, with its /health (and /transcribe, /tts for the odd step on its own).
  return s.host ? { ...extra, "X-Box-Host": s.host, "X-Box-Port": String(s.interpreterPort) } : extra
}

async function failure(res: Response, fallback: string): Promise<ApiError> {
  let detail = fallback
  try {
    const body = (await res.json()) as { detail?: unknown }
    // The interpreter says which step failed: {detail: {message, stage}}.
    const d = body.detail as { message?: unknown; stage?: unknown } | string | undefined
    if (typeof d === "string") detail = d
    else if (d && typeof d.message === "string") detail = typeof d.stage === "string" ? `${d.message} (${d.stage})` : d.message
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, detail)
}

async function call(kind: Kind, path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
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
/** /health of the gateway (8010): {status, services: {stt, translate, tts: {status, info: {in_memory}}, llm}}; older boxes put these at the top. */
export type BoxHealthBody = {
  status?: string
  in_memory?: unknown
  stt?: { status?: string }
  tts?: { status?: string; in_memory?: unknown }
  services?: Record<string, { status?: string; info?: { in_memory?: unknown }; model?: string } | undefined>
}

/** Whether a part of the box (stt, translate, tts, llm) says it is working. Unknown parts count as working. */
export function boxPartOk(health: Health, part: "stt" | "translate" | "tts" | "llm"): boolean {
  if (!health.ok) return false
  const body = health.body as BoxHealthBody | null
  const entry = body?.services?.[part] ?? (part === "stt" || part === "tts" ? body?.[part] : undefined)
  return !entry || entry.status === "ok"
}
let ttsLoaded: { key: string; until: number; languages: string[] } | null = null

export async function boxHealth(kind: Kind, signal?: AbortSignal): Promise<Health> {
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
  const key = `${s.host}:${s.interpreterPort}`
  if (ttsLoaded && ttsLoaded.key === key && Date.now() < ttsLoaded.until) return ttsLoaded.languages
  const health = await boxHealth("interp", signal)
  const body = health.body as BoxHealthBody | null
  const list = body?.services?.tts?.info?.in_memory ?? body?.tts?.in_memory ?? body?.in_memory
  const languages = health.ok && Array.isArray(list) ? list.filter((c): c is string => typeof c === "string") : BOX_TTS_DEFAULT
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

let noTts = false

/** The box's /text-translate: text to its translation and voice (src_lang = tgt_lang only speaks it). */
async function textTranslate(text: string, source: string, target: string, speech: boolean, signal?: AbortSignal) {
  const res = await call(
    "interp",
    "/text-translate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, src_lang: source === "gom" ? "kok" : source, tgt_lang: target === "gom" ? "kok" : target, speaker: getOfflineSettings().voice, speech }),
      signal,
    },
    60_000,
  )
  if (!res.ok) throw await failure(res, `Offline translation error ${res.status}`)
  const body = (await res.json()) as { translation?: { text?: string }; speech?: unknown; warnings?: unknown }
  return { translation: norm(String(body.translation?.text ?? "")), audio: audioFrom(body.speech) }
}

async function textSpeak(text: string, language: string, signal?: AbortSignal): Promise<Blob> {
  const out = await textTranslate(text, language, language, true, signal)
  if (!out.audio) throw new ApiError(400, `No offline voice for ${getLanguage(language).englishName}`)
  return out.audio
}

/** Text translation on the box (a turn its /interpreter didn't translate whole); its voice is kept for speak(). */
export async function boxTextTranslate(text: string, source: string, target: string, signal?: AbortSignal): Promise<string> {
  const loaded = await boxVoices(signal).catch(() => BOX_TTS_DEFAULT)
  const out = await textTranslate(text, source, target, loaded.includes(target), signal)
  if (!out.translation) throw new ApiError(503, "Offline translation returned nothing")
  if (out.audio) voices.set(`${target}:${out.translation}`, { audio: out.audio, at: Date.now() })
  return out.translation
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
  if (noTts) return textSpeak(text.trim(), voice, signal)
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
  if (res.status === 404 || res.status === 405) {
    // The gateway (8010) has no /tts: its /text-translate speaks text in its own language.
    noTts = true
    return textSpeak(text.trim(), voice, signal)
  }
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

/**
 * The box's interpreter: one recording in, what was said, its translation and the translation's
 * voice out. Results are kept (a few minutes) so the interpreter's own translate and speak steps
 * find them by text instead of going to Samvad's server: see boxTranslation and boxSpeech.
 */
export type BoxInterpretation = { text: string; language: string; translation: string; target: string; audio: Blob | null; route: string; timings: Record<string, number>; warnings: string[] }

const KEEP_MS = 5 * 60_000
const translations = new Map<string, { source: string; target: string; translation: string; at: number }>()
const voices = new Map<string, { audio: Blob; at: number }>()
const norm = (text: string) => text.trim().replace(/\s+/g, " ")

function prune() {
  const old = Date.now() - KEEP_MS
  for (const [k, v] of translations) if (v.at < old) translations.delete(k)
  for (const [k, v] of voices) if (v.at < old) voices.delete(k)
}

function audioFrom(speech: unknown): Blob | null {
  const s = speech as { audio_base64?: unknown; mime?: unknown } | null
  if (!s || typeof s.audio_base64 !== "string" || !s.audio_base64) return null
  const bytes = Uint8Array.from(atob(s.audio_base64), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: typeof s.mime === "string" ? s.mime : "audio/wav" })
}

/** Speech (WAV, in `language`) to its text, translation into `target`, and the translation's voice. */
export async function boxInterpret(
  wav: Blob,
  language: string,
  target: string,
  signal?: AbortSignal,
  /** Ask for the translation's voice; by default when the box has a voice for `target`. */
  speech?: boolean,
): Promise<BoxInterpretation> {
  const code = boxSttCode(language)
  if (!code) throw new ApiError(400, `Offline speech recognition can't hear ${getLanguage(language).englishName}`)
  const settings = getOfflineSettings()
  const loaded = await boxVoices(signal).catch(() => BOX_TTS_DEFAULT)
  const form = new FormData()
  form.append("file", wav, "speech.wav")
  form.append("src_lang", code)
  form.append("tgt_lang", target === "gom" ? "kok" : target)
  form.append("speaker", settings.voice)
  form.append("decoder", settings.decoder)
  form.append("speech", String(speech ?? loaded.includes(target)))
  const res = await call("interp", "/interpreter", { method: "POST", body: form, signal }, 90_000)
  if (!res.ok) throw await failure(res, `Offline interpreter error ${res.status}`)
  const body = (await res.json()) as {
    source?: { lang?: string; text?: string }
    translation?: { lang?: string; text?: string; route?: string }
    speech?: unknown
    timings_s?: Record<string, number>
    warnings?: unknown
  }
  const out: BoxInterpretation = {
    text: norm(String(body.source?.text ?? "")),
    language,
    translation: norm(String(body.translation?.text ?? "")),
    target,
    // null speech: no voice for the target language (the reason is in warnings); the text is shown.
    audio: audioFrom(body.speech),
    route: String(body.translation?.route ?? ""),
    timings: body.timings_s && typeof body.timings_s === "object" ? body.timings_s : {},
    warnings: Array.isArray(body.warnings) ? body.warnings.map(String) : [],
  }
  prune()
  if (out.text && out.translation && target !== language) {
    translations.set(`${language}>${target}:${out.text}`, { source: out.text, target, translation: out.translation, at: Date.now() })
    // The interpreter writes spoken numbers as digits ("teen" stays, "one forty" -> 140) before it
    // translates: the same recording must be found under that text too.
    const digits = norm(numbersToDigits(out.text))
    if (digits !== out.text) translations.set(`${language}>${target}:${digits}`, { source: digits, target, translation: out.translation, at: Date.now() })
    if (out.audio) voices.set(`${target}:${out.translation}`, { audio: out.audio, at: Date.now() })
  }
  return out
}

/**
 * The box's translation of `text`, if the box interpreted it (or, for a turn that runs on over
 * several recordings, each of its parts, joined). null when it didn't.
 */
export function boxTranslation(text: string, source: string, target: string): string | null {
  const whole = norm(text)
  const exact = translations.get(`${source}>${target}:${whole}`)
  if (exact) return exact.translation
  const parts = [...translations.entries()]
    .filter(([k]) => k.startsWith(`${source}>${target}:`))
    .map(([, v]) => v)
    .sort((a, b) => a.at - b.at)
  const found: string[] = []
  let rest = whole
  while (rest) {
    const part = parts.find((p) => rest === p.source || rest.startsWith(`${p.source} `))
    if (!part) return null
    found.push(part.translation)
    rest = rest.slice(part.source.length).trimStart()
  }
  return found.length ? found.join(" ") : null
}

const untranslated = new Map<string, number>()

/** The box heard `text` but couldn't translate it (its translate step failed). */
export function markUntranslated(text: string, source: string, target: string) {
  const old = Date.now() - KEEP_MS
  for (const [k, at] of untranslated) if (at < old) untranslated.delete(k)
  untranslated.set(`${source}>${target}:${norm(text)}`, Date.now())
  untranslated.set(`${source}>${target}:${norm(numbersToDigits(text))}`, Date.now())
}

/** Whether the box couldn't translate `text` (or any part of it). */
export function boxUntranslated(text: string, source: string, target: string): boolean {
  const whole = norm(text)
  for (const key of untranslated.keys()) {
    const [pair, ...rest] = key.split(":")
    const part = rest.join(":")
    if (pair === `${source}>${target}` && part && whole.includes(part)) return true
  }
  return false
}

/** The box's voice for a translation it made, if it has one. */
export function boxSpeech(text: string, language: string): Blob | null {
  return voices.get(`${language}:${norm(text)}`)?.audio ?? null
}
