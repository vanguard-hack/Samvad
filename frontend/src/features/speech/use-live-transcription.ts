import { useCallback, useEffect, useRef, useState } from "react"

import { accessToken } from "@/lib/api"
import { noiseParams } from "@/features/settings/speech-settings"
import { offlineParams } from "@/features/settings/offline-settings"
import { startPcmCapture } from "./pcm-capture"
import { boxAllowed, boxActive, reportOffline } from "./box/connectivity"
import { startBoxLive, type BoxSession } from "./box/live"

export type LiveState = "idle" | "connecting" | "listening" | "finishing" | "error"

type Options = {
  /** Samvad language code, or "auto" to let Sarvam detect it (doctors code-mix). */
  language?: string
  /** "codemix" keeps English words (BP, sugar) in English script — Critical Rule 6. */
  mode?: "transcribe" | "codemix"
  /**
   * Called once per finished utterance with the final text. With "auto", `language` is
   * Sarvam's detected code (e.g. "ta-IN") and `confidence` how sure it is of it (0–1).
   */
  onFinal?: (text: string, language: string | null, confidence: number | null) => void
  /** Sarvam's voice activity detection: someone started (true) or stopped (false) speaking. */
  onSpeech?: (speaking: boolean) => void
  /** While this returns true, silence is streamed instead of the microphone. */
  muted?: () => boolean
  /** Reconnect (a few tries) when the connection drops before stop(). */
  reconnect?: boolean
  /** Transcription stopped for good with an error (after any reconnect tries). */
  onError?: (error: string) => void
  /**
   * The languages that may be spoken (Samvad codes, the doctor's first), read at each (re)connect.
   * Offline, the local speech recognition can't detect the language, so with "auto" it uses these.
   */
  languages?: () => string[]
  /** Offline: the language to translate speech heard in `language` into, on the speech box itself. */
  targetFor?: (language: string) => string | null
  /** Always the clinic's speech box, whatever the mode and connection (Settings → Offline mode → Try it). */
  boxOnly?: boolean
}

type ServerMessage = {
  type: string
  text?: string
  language?: string | null
  confidence?: number | null
  message?: string
}

const MAX_RETRIES = 3

/**
 * Live speech-to-text through the Samvad backend (Sarvam saaras:v4).
 * `start(stream)` streams the microphone; `stop()` flushes the last utterance.
 * Transcripts only live in React state: nothing is stored.
 */
export function useLiveTranscription({
  language = "auto",
  mode = "codemix",
  onFinal,
  onSpeech,
  muted,
  reconnect = false,
  onError,
  languages,
  targetFor,
  boxOnly = false,
}: Options = {}) {
  const [state, setState] = useState<LiveState>("idle")
  const [partial, setPartial] = useState("")
  const [partialLanguage, setPartialLanguage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ws = useRef<WebSocket | null>(null)
  const stopCapture = useRef<(() => void) | null>(null)
  // Offline voice mode: the session on the clinic's speech box (no backend, no internet).
  const box = useRef<BoxSession | null>(null)
  // The stream to keep transcribing until stop(), so a dropped connection can reconnect.
  const wanted = useRef<MediaStream | null>(null)
  const retryTimer = useRef(0)
  const callbacks = useRef({ onFinal, onSpeech, muted, onError, languages, targetFor })
  useEffect(() => {
    callbacks.current = { onFinal, onSpeech, muted, onError, languages, targetFor }
  }, [onFinal, onSpeech, muted, onError, languages, targetFor])

  const cleanup = useCallback(() => {
    window.clearTimeout(retryTimer.current)
    stopCapture.current?.()
    stopCapture.current = null
    box.current?.cancel()
    box.current = null
    const socket = ws.current
    ws.current = null
    if (socket && socket.readyState <= WebSocket.OPEN) socket.close()
  }, [])

  const start = useCallback(
    (stream: MediaStream) => {
      wanted.current = stream
      setError(null)
      let retries = 0

      const fail = (reason: string) => {
        wanted.current = null
        setError(reason)
        setState("error")
        callbacks.current.onError?.(reason)
      }
      const clearPartial = () => {
        setPartial("")
        setPartialLanguage(null)
      }

      /** Offline: listen in the browser and transcribe each utterance on the speech box. */
      const connectBox = async () => {
        let session: BoxSession | null = null
        try {
          session = await startBoxLive({
            stream,
            language,
            hints: callbacks.current.languages?.() ?? [],
            targetFor: callbacks.current.targetFor ? (code) => callbacks.current.targetFor?.(code) ?? null : undefined,
            noisy: noiseParams().threshold !== undefined,
            muted: () => callbacks.current.muted?.() ?? false,
            onSpeech: (speaking) => callbacks.current.onSpeech?.(speaking),
            onFinal: (text, lang) => callbacks.current.onFinal?.(text, lang, null),
            onError: (err) => {
              if (box.current !== session) return
              box.current = null
              session?.cancel()
              callbacks.current.onSpeech?.(false)
              if (wanted.current !== stream) return
              // The box went away: try again (maybe the internet is back), a few times.
              if (reconnect && retries < MAX_RETRIES) {
                retries += 1
                setState("connecting")
                retryTimer.current = window.setTimeout(() => void connect(), 700 * retries)
              } else fail(err.message)
            },
          })
        } catch (err) {
          if (wanted.current === stream) fail(err instanceof Error ? err.message : "capture")
          return
        }
        if (wanted.current !== stream) return session.cancel()
        box.current = session
        retries = 0
        setState("listening")
      }

      const connect = async () => {
        cleanup()
        clearPartial()
        setState("connecting")
        if (boxOnly || (await boxActive())) {
          if (wanted.current === stream) await connectBox()
          return
        }
        // Which path this session took, for checking offline mode in the console.
        console.info("[samvad-box] not used: online speech through Samvad's server (mode", `${offlineParams().mode}, internet and server reachable)`)
        let token: string
        try {
          token = await accessToken()
        } catch {
          if (wanted.current === stream) fail("auth")
          return
        }
        if (wanted.current !== stream) return // stopped meanwhile
        const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/stt/stream`)
        socket.binaryType = "arraybuffer"
        ws.current = socket
        let failure: string | null = null
        let fatal = false // the microphone itself failed: reconnecting won't help

        socket.onopen = () =>
          socket.send(
            JSON.stringify({
              type: "start",
              token,
              language,
              mode,
              ...noiseParams(),
              // Offline mode (Settings): the backend may use the clinic's speech box instead of Sarvam.
              offline: offlineParams(),
              languages: callbacks.current.languages?.() ?? [],
            }),
          )
        socket.onmessage = async (e) => {
          if (typeof e.data !== "string" || ws.current !== socket) return
          const msg = JSON.parse(e.data) as ServerMessage
          if (msg.type === "ready") {
            try {
              const stop = await startPcmCapture(stream, (pcm) => {
                if (socket.readyState !== WebSocket.OPEN) return
                // Zeros keep the stream's timing, so Sarvam's turn detection still works.
                socket.send(callbacks.current.muted?.() ? new ArrayBuffer(pcm.byteLength) : pcm)
              })
              if (ws.current !== socket) {
                stop()
                return
              }
              stopCapture.current = stop
              retries = 0
              setState("listening")
            } catch {
              failure = "capture"
              fatal = true
              socket.close()
            }
          } else if (msg.type === "partial") {
            setPartial(msg.text ?? "")
            setPartialLanguage(msg.language ?? null)
          } else if (msg.type === "final") {
            clearPartial()
            const text = (msg.text ?? "").trim()
            if (text) callbacks.current.onFinal?.(text, msg.language ?? null, msg.confidence ?? null)
          } else if (msg.type === "speech_start") {
            callbacks.current.onSpeech?.(true)
          } else if (msg.type === "speech_end") {
            callbacks.current.onSpeech?.(false)
          } else if (msg.type === "error") {
            failure = msg.message ?? "error"
          }
        }
        socket.onerror = () => {
          failure ??= "connection"
        }
        socket.onclose = () => {
          if (ws.current !== socket) return // replaced, or closed by cleanup()
          ws.current = null
          stopCapture.current?.()
          stopCapture.current = null
          clearPartial()
          callbacks.current.onSpeech?.(false)
          if (wanted.current !== stream) {
            setState("idle") // stop() was called: this is the normal end
            return
          }
          // Never got going (the backend or the internet is down): the retry goes to the speech box.
          if (failure === "connection" && boxAllowed()) reportOffline()
          if (reconnect && !fatal && retries < MAX_RETRIES) {
            retries += 1
            setState("connecting")
            retryTimer.current = window.setTimeout(() => void connect(), 700 * retries)
            return
          }
          if (failure) fail(failure)
          else {
            wanted.current = null
            setState("idle")
          }
        }
      }

      void connect()
    },
    [cleanup, language, mode, reconnect, boxOnly],
  )

  /** Stop sending audio and let the server flush the last utterance. */
  const stop = useCallback(() => {
    wanted.current = null
    window.clearTimeout(retryTimer.current)
    const session = box.current
    if (session) {
      box.current = null
      setState("finishing")
      // Finish what was already heard, then stop.
      void session.stop().finally(() => setState("idle"))
      return
    }
    stopCapture.current?.()
    stopCapture.current = null
    const socket = ws.current
    if (socket?.readyState === WebSocket.OPEN) {
      setState("finishing")
      socket.send(JSON.stringify({ type: "end" }))
      // Safety net if the server never answers.
      window.setTimeout(() => socket.readyState <= WebSocket.OPEN && socket.close(), 6000)
    } else {
      cleanup()
      setState("idle")
    }
  }, [cleanup])

  useEffect(() => cleanup, [cleanup])

  return { state, partial, partialLanguage, error, start, stop }
}
