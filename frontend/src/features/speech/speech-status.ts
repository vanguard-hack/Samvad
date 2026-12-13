import { useEffect, useState } from "react"

import { getOfflineSettings, type OfflineSettings } from "@/features/settings/offline-settings"
import { BOX_STT_LANGUAGES, boxHealth, boxPartOk, boxVoices } from "./box/client"
import { backendOnline, internetOnline } from "./box/connectivity"

/** Speech right now, as this browser sees it (no backend needed). */
export type SpeechStatus = {
  /** Whether the internet (the online speech and translation services) can be reached; null when not checked (box only). */
  internet: boolean | null
  /** Who handles speech now: the online services, the local speech box, or nobody. */
  speech: "cloud" | "local" | "none"
  mode: OfflineSettings["mode"]
  local: {
    stt: boolean
    tts: boolean
    /** The box's translator (IndicTrans2) and language model (report and prescription drafts). */
    translate: boolean
    llm: boolean
    sttLanguages: string[]
    ttsLanguages: string[]
    voice: string
    decoder: string
  }
}

/** Checks the internet and the speech box (through the frontend server's /box relay). */
export async function fetchSpeechStatus(
  settings: OfflineSettings = getOfflineSettings(),
  signal?: AbortSignal,
  /** Check only the speech box: nothing goes to the internet or Samvad's server (Settings → Test connection). */
  boxOnly = false,
): Promise<SpeechStatus> {
  const [internetUp, api, health, voices] = await Promise.all([
    boxOnly ? Promise.resolve(null) : internetOnline(),
    boxOnly ? Promise.resolve(null) : backendOnline(),
    boxHealth("interp", signal),
    boxVoices(signal),
  ])
  const internet = internetUp
  const stt = { ok: boxPartOk(health, "stt") }
  const tts = { ok: boxPartOk(health, "tts") }
  const box = boxOnly || settings.mode === "local" || (settings.mode === "auto" && !(internet && api))
  const speech = box ? (stt.ok || tts.ok ? "local" : "none") : internet && api ? "cloud" : "none"
  return {
    internet,
    speech,
    mode: settings.mode,
    local: {
      stt: stt.ok,
      tts: tts.ok,
      translate: boxPartOk(health, "translate"),
      llm: boxPartOk(health, "llm"),
      sttLanguages: stt.ok ? [...BOX_STT_LANGUAGES, "bho"] : [],
      ttsLanguages: tts.ok ? voices : [],
      voice: settings.voice,
      decoder: settings.decoder,
    },
  }
}

/** How often the interpreter re-checks while it is open (the browser's online/offline events check at once). */
const POLL_MS = 15_000

/**
 * The speech status while `enabled` (the interpreter page): re-checked every 15 s and whenever the
 * browser says the network changed. null until the first answer, or when the check itself fails.
 */
export function useSpeechStatus(enabled = true, settings?: OfflineSettings): SpeechStatus | null {
  const [status, setStatus] = useState<SpeechStatus | null>(null)
  const key = JSON.stringify(settings ?? null)
  useEffect(() => {
    if (!enabled) return
    const chosen = key === "null" ? undefined : (JSON.parse(key) as OfflineSettings)
    let ctrl = new AbortController()
    const check = () => {
      ctrl.abort()
      ctrl = new AbortController()
      fetchSpeechStatus(chosen ?? getOfflineSettings(), ctrl.signal)
        .then(setStatus)
        .catch(() => !ctrl.signal.aborted && setStatus(null))
    }
    check()
    const timer = window.setInterval(check, POLL_MS)
    window.addEventListener("online", check)
    window.addEventListener("offline", check)
    return () => {
      ctrl.abort()
      window.clearInterval(timer)
      window.removeEventListener("online", check)
      window.removeEventListener("offline", check)
    }
  }, [enabled, key])
  return status
}
