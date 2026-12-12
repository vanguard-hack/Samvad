import { storedSession, supabase } from "@/lib/supabase"
import { voiceParams } from "@/features/settings/speech-settings"
import { offlineParams } from "@/features/settings/offline-settings"
import { boxSpeak, boxSpeech } from "@/features/speech/box/client"
import { boxAllowed, isUnreachable, reportOffline, boxActive } from "@/features/speech/box/connectivity"

/** The signed-in doctor's Supabase access token (refreshed by supabase-js). */
export async function accessToken(): Promise<string> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } }
  // Offline with an expired token: the stored one, so the call fails as offline (and is kept), not as signed out.
  const token = data.session?.access_token ?? storedSession()?.access_token
  if (!token) throw new ApiError(401, "Sign in required")
  return token
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** How long a backend call may take before it fails (AI calls pass a longer `timeoutMs`). */
export const DEFAULT_TIMEOUT_MS = 30_000

/**
 * Calls the Samvad backend (/api/*) with the doctor's token. A call that gets no answer within
 * `timeoutMs` fails with ApiError 504, so the page can show an error instead of loading forever.
 */
export async function api(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init
  const headers = new Headers(rest.headers)
  headers.set("Authorization", `Bearer ${await accessToken()}`)
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout
  let res: Response
  try {
    res = await fetch(`/api${path}`, { ...rest, headers, signal, cache: "no-store" })
  } catch (err) {
    if (timeout.aborted && !rest.signal?.aborted) {
      throw new ApiError(504, "The server did not answer in time. Check that the backend is running, then try again.")
    }
    throw err
  }
  if (!res.ok) {
    let detail = res.statusText
    try {
      detail = ((await res.json()) as { detail?: string }).detail ?? detail
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail)
  }
  return res
}

/** Sarvam language codes back to Samvad's ("hi-IN" → "hi", "od-IN" → "or", "kok-IN" → "gom"). */
export function fromSarvamCode(code: string | null | undefined): string | null {
  if (!code) return null
  const base = code.split("-")[0]
  return base === "od" ? "or" : base === "kok" ? "gom" : base
}

/**
 * Speaks text in the voice, speed and volume chosen in Settings. Returns WAV audio. `preprocess`
 * has Sarvam normalise English words and numbers before speaking (the interpreter turns it on).
 */
export async function speak(
  text: string,
  language: string,
  { preprocess = false, speaker, signal }: { preprocess?: boolean; speaker?: string; signal?: AbortSignal } = {},
): Promise<Blob> {
  // The speech box already voiced this translation (its /interpreter).
  const ready = boxSpeech(text, language)
  if (ready) return ready
  // Offline voice mode: the clinic's speech box, straight from the browser (no backend, no internet).
  if (await boxActive()) return boxSpeak(text, language, signal)
  // `speaker` previews another voice (Settings); speed and volume still come from Settings.
  const voice = voiceParams()
  let res: Response
  try {
    res = await api("/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, language, preprocess, ...voice, ...(speaker ? { speaker } : {}), offline: offlineParams() }),
      signal,
    })
  } catch (err) {
    // The online voice can't be reached (internet or backend down): the box speaks instead.
    if (signal?.aborted || !isUnreachable(err) || !boxAllowed()) throw err
    reportOffline()
    return boxSpeak(text, language, signal)
  }
  return res.blob()
}
