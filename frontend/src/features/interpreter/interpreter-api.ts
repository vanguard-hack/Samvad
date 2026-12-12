import { internetOnline, isUnreachable } from "@/features/speech/box/connectivity"
import { api, ApiError } from "@/lib/api"
import type { Role } from "./speaker"

/** Who translated: Claude, Sarvam's translator as a fallback (to be checked), or nobody (same language). */
export type Engine = "claude" | "sarvam" | "same"

/**
 * One utterance in the listener's language (Samvad codes): `text` to show, and `spoken` to say,
 * which has numbers written out as words (Sarvam's voice misreads some digits).
 *
 * With `detect`, `source` and `target` are the two people's languages and Claude decides which one
 * the utterance is really in (speech recognition labels short Hindi as English, "Koi hai?"):
 * `language` names it, and the translation is in the other one.
 */
export async function interpret(text: string, source: string, target: string, speaker: Role, signal?: AbortSignal, detect = false) {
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
    throw new ApiError(503, "Translation needs Samvad's server, which can't be reached. Start the backend, or check the internet.")
  }
  return (await res.json()) as { text: string; spoken: string; engine: Engine; language?: string }
}
