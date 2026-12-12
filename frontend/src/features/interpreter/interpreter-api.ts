import { boxTextTranslate, boxTranslation, boxUntranslated } from "@/features/speech/box/client"
import { boxActive, internetOnline, isUnreachable } from "@/features/speech/box/connectivity"
import { api, ApiError } from "@/lib/api"
import type { Role } from "./speaker"

/** Offline, nothing could translate a turn: the page shows "Translation not available". */
export const TRANSLATION_UNAVAILABLE = "Translation not available"

export const translationUnavailable = (err: unknown) => err instanceof ApiError && err.message === TRANSLATION_UNAVAILABLE

/** Who translated: Claude, Sarvam's translator as a fallback (to be checked), the clinic's speech box (offline), or nobody (same language). */
export type Engine = "claude" | "sarvam" | "same" | "box"

/**
 * One utterance in the listener's language (Samvad codes): `text` to show, and `spoken` to say,
 * which has numbers written out as words (Sarvam's voice misreads some digits).
 *
 * With `detect`, `source` and `target` are the two people's languages and Claude decides which one
 * the utterance is really in (speech recognition labels short Hindi as English, "Koi hai?"):
 * `language` names it, and the translation is in the other one.
 */
export async function interpret(
  text: string,
  source: string,
  target: string,
  speaker: Role,
  signal?: AbortSignal,
  detect = false,
): Promise<{ text: string; spoken: string; engine: Engine; language?: string }> {
  // Offline: the clinic's speech box already translated what it heard (its /interpreter).
  const local = source !== target ? boxTranslation(text, source, target) : null
  if (local) return { text: local, spoken: local, engine: "box", language: source }
  if (source !== target && boxUntranslated(text, source, target)) throw new ApiError(503, TRANSLATION_UNAVAILABLE)
  // Offline, a turn the box didn't translate whole (one that ran on over several recordings): its text translation.
  if (source !== target && (await boxActive())) {
    try {
      const out = await boxTextTranslate(text, source, target, signal)
      return { text: out, spoken: out, engine: "box", language: source }
    } catch (err) {
      if (signal?.aborted) throw err
      throw new ApiError(503, TRANSLATION_UNAVAILABLE)
    }
  }
  // Translation needs the internet (Claude, Sarvam): offline, fail at once and let the doctor Retry later.
  if (source !== target && !(await internetOnline())) {
    throw new ApiError(503, "Translation needs the internet, which is down. Retry when it is back.")
  }
  let res: Response
  try {
    res = await api("/interpreter/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, source, target, speaker, detect }),
      signal,
    })
  } catch (err) {
    if (signal?.aborted || !isUnreachable(err) || (err instanceof ApiError && err.status === 503 && err.message.includes("internet"))) throw err
    // On the speech box with no server to translate: nothing can.
    if (await boxActive()) throw new ApiError(503, TRANSLATION_UNAVAILABLE)
    throw new ApiError(503, "Translation needs Samvad's server, which can't be reached. Start the backend, or check the internet.")
  }
  return (await res.json()) as { text: string; spoken: string; engine: Engine; language?: string }
}
