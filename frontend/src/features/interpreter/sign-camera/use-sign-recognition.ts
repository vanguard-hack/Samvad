import { useCallback, useEffect, useRef, useState } from "react"

/**
 * Reading a deaf patient's Indian Sign Language from the camera, through the ISL recognition service
 * (VITE_SIGN_SERVICE_URL, a wss:// address; VITE_SIGN_SERVICE_TOKEN if it asks for one).
 *
 * The service's protocol (its own demo page works the same way):
 *   browser → one camera frame at a time, a 640×480 JPEG, NOT mirrored (its models were trained on
 *             unmirrored frames); the next frame only after the answer to the last;
 *   browser → {"cmd": "mode", "value": "words" | "letters" | "digits"}, {"cmd": "clear"|"backspace"|"space"};
 *   service → {"type": "result", mode, text, words: [[word, confidence]], recording, hand, guess},
 *             {"type": "state", modes, mode, text}, {"type": "error", ...}.
 * `text` is everything recognised since the last "clear": the patient's sentence so far.
 */

export type SignMode = "words" | "letters" | "digits"
export const SIGN_MODES: SignMode[] = ["words", "letters", "digits"]

export type SignStatus =
  | "off"
  | "notConfigured" // no VITE_SIGN_SERVICE_URL in this build
  | "offline" // no internet: the service is online only
  | "camera" // asking for the camera
  | "cameraDenied"
  | "connecting"
  | "live"
  | "unreachable" // refused or gone (after retrying)

const SERVICE_URL = (import.meta.env.VITE_SIGN_SERVICE_URL ?? "").trim()
const SERVICE_TOKEN = (import.meta.env.VITE_SIGN_SERVICE_TOKEN ?? "").trim()
const WIDTH = 640
const HEIGHT = 480
const JPEG_QUALITY = 0.7
/** At most this many frames a second (the service answers each before the next is sent). */
const MAX_FPS = 12
/** A frame the service never answered: send the next one anyway after this. */
const ANSWER_TIMEOUT_MS = 4000
const RETRY_MS = 2000
const MAX_RETRIES = 3

export const signServiceConfigured = () => SERVICE_URL.length > 0

function serviceUrl() {
  if (!SERVICE_TOKEN) return SERVICE_URL
  return `${SERVICE_URL}${SERVICE_URL.includes("?") ? "&" : "?"}token=${encodeURIComponent(SERVICE_TOKEN)}`
}

type ServiceMessage =
  | { type: "result"; mode: SignMode; text: string; words?: [string, number][]; recording?: boolean; hand?: boolean; guess?: [string, number] | null }
  | { type: "state"; modes: SignMode[]; mode: SignMode; text: string }
  | { type: "error"; message?: string }

export type SignReading = {
  /** What the service is seeing right now ("Hello 82%"), for the camera panel. */
  guess: string | null
  /** A hand is in view. */
  hand: boolean
  /** Words mode: a sign is being recorded. */
  recording: boolean
}

/**
 * `onText` gets the patient's sentence so far each time it changes (after `start` it begins empty).
 * `start`/`stop` turn the camera and the connection on and off; nothing runs while stopped.
 */
export function useSignRecognition({ onText, onActivity }: { onText: (text: string) => void; onActivity?: () => void }) {
  const [status, setStatus] = useState<SignStatus>(signServiceConfigured() ? "off" : "notConfigured")
  const [mode, setModeState] = useState<SignMode>("words")
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [reading, setReading] = useState<SignReading>({ guess: null, hand: false, recording: false })

  const callbacks = useRef({ onText, onActivity })
  useEffect(() => {
    callbacks.current = { onText, onActivity }
  }, [onText, onActivity])

  const running = useRef(false)
  const ws = useRef<WebSocket | null>(null)
  const video = useRef<HTMLVideoElement | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const waiting = useRef(false)
  const lastSent = useRef(0)
  const answerTimer = useRef(0)
  const pumpTimer = useRef(0)
  const retries = useRef(0)
  const retryTimer = useRef(0)
  const opened = useRef(false)
  const modeRef = useRef<SignMode>("words")
  const lastText = useRef("")
  /** What was recognised before a reconnect: a new connection starts from an empty sentence. */
  const carry = useRef("")

  const send = useCallback((data: string | Blob) => {
    const socket = ws.current
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(data)
  }, [])

  const pump = useCallback(function pump() {
    window.clearTimeout(pumpTimer.current)
    const socket = ws.current
    const v = video.current
    if (!running.current || !socket || socket.readyState !== WebSocket.OPEN || waiting.current || !v || v.readyState < 2) return
    const wait = lastSent.current + 1000 / MAX_FPS - Date.now()
    if (wait > 0) {
      pumpTimer.current = window.setTimeout(pump, wait)
      return
    }
    const c = (canvas.current ??= Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT }))
    const ctx = c.getContext("2d")
    if (!ctx) return
    ctx.drawImage(v, 0, 0, WIDTH, HEIGHT) // NOT mirrored: the service's models expect unmirrored frames
    waiting.current = true
    lastSent.current = Date.now()
    c.toBlob(
      (blob) => {
        if (blob && running.current && ws.current === socket && socket.readyState === WebSocket.OPEN) {
          socket.send(blob)
          window.clearTimeout(answerTimer.current)
          answerTimer.current = window.setTimeout(() => {
            waiting.current = false
            pump()
          }, ANSWER_TIMEOUT_MS)
        } else {
          waiting.current = false
        }
      },
      "image/jpeg",
      JPEG_QUALITY,
    )
  }, [])

  const setText = useCallback((serviceText: string) => {
    const text = [carry.current, serviceText.trim()].filter(Boolean).join(" ")
    if (text === lastText.current) return
    lastText.current = text
    callbacks.current.onText(text)
  }, [])

  const connect = useCallback(function connect() {
    if (!running.current) return
    setStatus("connecting")
    opened.current = false
    let socket: WebSocket
    try {
      socket = new WebSocket(serviceUrl())
    } catch {
      setStatus("unreachable")
      return
    }
    ws.current = socket
    socket.onopen = () => {
      if (ws.current !== socket) return
      opened.current = true
      retries.current = 0
      waiting.current = false
      setStatus("live")
      // A new patient turn starts from nothing, in the mode the doctor picked.
      socket.send(JSON.stringify({ cmd: "mode", value: modeRef.current }))
      socket.send(JSON.stringify({ cmd: "clear" }))
      pump()
    }
    socket.onmessage = (ev) => {
      if (ws.current !== socket || typeof ev.data !== "string") return
      let m: ServiceMessage
      try {
        m = JSON.parse(ev.data) as ServiceMessage
      } catch {
        return
      }
      if (m.type === "state") {
        if (SIGN_MODES.includes(m.mode)) {
          modeRef.current = m.mode
          setModeState(m.mode)
        }
        setText(m.text ?? "")
        return
      }
      if (m.type === "result") {
        window.clearTimeout(answerTimer.current)
        waiting.current = false
        setText(m.text ?? "")
        const guess =
          m.mode === "words"
            ? m.words?.length
              ? m.words.map(([w, p]) => `${w} ${Math.round(p * 100)}%`).join("   ")
              : null
            : m.guess
              ? `${m.guess[0]} ${Math.round(m.guess[1] * 100)}%`
              : null
        setReading({ guess, hand: !!m.hand, recording: !!m.recording })
        if (m.hand) callbacks.current.onActivity?.()
        pump()
        return
      }
      if (m.type === "error") {
        window.clearTimeout(answerTimer.current)
        waiting.current = false
        pump()
      }
    }
    socket.onclose = (ev) => {
      if (ws.current !== socket) return
      // A refusal (e.g. 403: this site isn't allowed) closes before opening, with code 1006.
      console.warn("[sign-camera] service closed:", { code: ev.code, reason: ev.reason, opened: opened.current, url: SERVICE_URL })
      ws.current = null
      window.clearTimeout(answerTimer.current)
      waiting.current = false
      if (!running.current) return
      carry.current = lastText.current // keep what the patient signed so far
      // Refused before it opened (e.g. this site isn't allowed, or every session is taken), or dropped:
      // try again a few times, then say so.
      if (retries.current >= MAX_RETRIES) {
        setStatus("unreachable")
        return
      }
      retries.current += 1
      setStatus("connecting")
      retryTimer.current = window.setTimeout(connect, RETRY_MS)
    }
  }, [pump, setText])

  const stop = useCallback(() => {
    running.current = false
    window.clearTimeout(retryTimer.current) // else a quick stop-start would open a second connection
    window.clearTimeout(answerTimer.current)
    window.clearTimeout(pumpTimer.current)
    const socket = ws.current
    ws.current = null
    socket?.close()
    if (video.current) {
      video.current.srcObject = null
      video.current = null
    }
    setStream((s) => {
      s?.getTracks().forEach((t) => t.stop())
      return null
    })
    setReading({ guess: null, hand: false, recording: false })
    setStatus(signServiceConfigured() ? "off" : "notConfigured")
  }, [])

  /** Camera on, connect, and start reading signs. Call from a click (the camera prompt). */
  const start = useCallback(async () => {
    if (!signServiceConfigured()) {
      setStatus("notConfigured")
      return
    }
    if (running.current) return
    if (!navigator.onLine) {
      setStatus("offline")
      return
    }
    running.current = true
    retries.current = 0
    lastText.current = ""
    carry.current = ""
    setStatus("camera")
    let media: MediaStream
    try {
      media = await navigator.mediaDevices.getUserMedia({ video: { width: WIDTH, height: HEIGHT }, audio: false })
    } catch (err) {
      running.current = false
      // Why the camera didn't open: NotAllowedError (site blocked, or "by system" = macOS privacy setting),
      // NotReadableError (another app has it), NotFoundError (no camera).
      const e = err as DOMException
      const permission = await navigator.permissions?.query({ name: "camera" as PermissionName }).then((p) => p.state).catch(() => "unknown")
      const cameras = await navigator.mediaDevices?.enumerateDevices().then((d) => d.filter((x) => x.kind === "videoinput").length).catch(() => "unknown")
      console.error("[sign-camera] camera failed:", e?.name, e?.message, { permission, cameras, secure: window.isSecureContext }, err)
      setStatus("cameraDenied")
      return
    }
    if (!running.current) {
      media.getTracks().forEach((t) => t.stop()) // stopped while the prompt was open
      return
    }
    const v = document.createElement("video")
    v.muted = true
    v.playsInline = true
    v.srcObject = media
    v.onloadeddata = () => pump()
    video.current = v
    setStream(media)
    try {
      await v.play()
    } catch {
      // autoplay of a muted video is allowed; if not, frames still arrive once it plays
    }
    connect()
  }, [connect, pump])

  const setMode = useCallback(
    (next: SignMode) => {
      modeRef.current = next
      setModeState(next)
      send(JSON.stringify({ cmd: "mode", value: next }))
    },
    [send],
  )
  const command = useCallback((cmd: "clear" | "backspace" | "space") => send(JSON.stringify({ cmd })), [send])
  const clear = useCallback(() => {
    carry.current = ""
    lastText.current = ""
    callbacks.current.onText("")
    command("clear")
  }, [command])

  useEffect(() => stop, [stop])

  return {
    status,
    mode,
    setMode,
    stream,
    reading,
    start,
    stop,
    clear,
    backspace: () => command("backspace"),
    space: () => command("space"),
  }
}
