import { api } from "@/lib/api"
import type { Role } from "./speaker"

/** Who translated: Claude, Sarvam's translator as a fallback (to be checked), or nobody (same language). */
export type Engine = "claude" | "sarvam" | "same"

/**
 * One utterance in the listener's language (Samvad codes): `text` to show, and `spoken` to say,
 * which has numbers written out as words (Sarvam's voice misreads some digits). Nothing is stored.
 */
export async function interpret(text: string, source: string, target: string, speaker: Role, signal?: AbortSignal) {
  const res = await api("/interpreter/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, source, target, speaker }),
    signal,
  })
  return (await res.json()) as { text: string; spoken: string; engine: Engine }
}
