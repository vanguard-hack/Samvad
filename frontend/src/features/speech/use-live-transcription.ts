import { useCallback, useEffect, useRef, useState } from "react"

import { accessToken } from "@/lib/api"
import { noiseParams } from "@/features/settings/speech-settings"
import { startPcmCapture } from "./pcm-capture"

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
export function useLiveTranscription({ language = "auto", mode = "codemix", onFinal, onSpeech, muted, reconnect = false, onError }: Options = {}) {
  const [state, setState] = useState<LiveState>("idle")
  const [partial, setPartial] = useState("")
  const [partialLanguage, setPartialLanguage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ws = useRef<WebSocket | null>(null)
  const stopCapture = useRef<(() => void) | null>(null)
  // The stream to keep transcribing until stop(), so a dropped connection can reconnect.
  const wanted = useRef<MediaStream | null>(null)
  const retryTimer = useRef(0)
  const callbacks = useRef({ onFinal, onSpeech, muted, onError })
  useEffect(() => {
    callbacks.current = { onFinal, onSpeech, muted, onError }
  }, [onFinal, onSpeech, muted, onError])

  const cleanup = useCallback(() => {
    window.clearTimeout(retryTimer.current)
    stopCapture.current?.()
    stopCapture.current = null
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

      const connect = async () => {
        cleanup()
        clearPartial()
        setState("connecting")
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

        socket.onopen = () => socket.send(JSON.stringify({ type: "start", token, language, mode, ...noiseParams() }))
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
    [cleanup, language, mode, reconnect],
  )

  /** Stop sending audio and let the server flush the last utterance. */
  const stop = useCallback(() => {
    wanted.current = null
    window.clearTimeout(retryTimer.current)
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
