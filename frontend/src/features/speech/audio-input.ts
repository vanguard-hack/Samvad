// Where Samvad listens from: the system's default microphone, a chosen microphone, or (for the
// interpreter) this device's own audio, i.e. a tab or the screen shared with sound, such as a
// patient on a video call. Chosen from the interpreter's microphone menu or the user menu, saved
// with the other speech settings on this device.
import { useCallback, useEffect, useRef, useState } from "react"

import { getSpeechSettings, useSpeechSettings } from "@/features/settings/speech-settings"

/** The `inputDevice` value for this device's own audio (a shared tab or screen). */
export const DEVICE_AUDIO = "device-audio"

/** Voice processing for a microphone in a room (echo, noise, level). */
export const VOICE_CONSTRAINTS: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }

/** Device audio was chosen, but the share picker was cancelled or shared no sound. */
export class NoSharedAudioError extends Error {
  constructor() {
    super("No audio was shared")
    this.name = "NoSharedAudioError"
  }
}

const canShareAudio = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia

async function openDeviceAudio(): Promise<MediaStream> {
  let shared: MediaStream
  try {
    // Browsers only offer audio together with a tab, window or screen; the picture is dropped.
    shared = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: "include",
    } as DisplayMediaStreamOptions)
  } catch (err) {
    if ((err as Error).name === "NotAllowedError") throw new NoSharedAudioError()
    throw err
  }
  shared.getVideoTracks().forEach((t) => t.stop())
  const audio = shared.getAudioTracks()
  if (!audio.length) throw new NoSharedAudioError()
  return new MediaStream(audio)
}

/**
 * Opens the chosen audio input. Only the interpreter passes `allowDeviceAudio`: the assistant,
 * voice intake and dictation listen to the doctor, so they always use a microphone.
 */
export async function openAudioInput({
  constraints = VOICE_CONSTRAINTS,
  allowDeviceAudio = false,
}: { constraints?: MediaTrackConstraints; allowDeviceAudio?: boolean } = {}): Promise<MediaStream> {
  const choice = getSpeechSettings().inputDevice
  if (choice === DEVICE_AUDIO && allowDeviceAudio && canShareAudio()) return openDeviceAudio()
  const deviceId = choice && choice !== DEVICE_AUDIO ? choice : undefined
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...constraints, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } })
  } catch (err) {
    // The chosen microphone was unplugged: use the default one rather than failing.
    const name = (err as Error).name
    if (deviceId && (name === "OverconstrainedError" || name === "NotFoundError")) {
      return navigator.mediaDevices.getUserMedia({ audio: constraints })
    }
    throw err
  }
}

export type AudioInputState = "idle" | "requesting" | "live" | "denied" | "unsupported" | "error" | "noAudio"

/**
 * The interpreter's input, shaped like voice-glow's `useMicrophone` (which only does microphones).
 * `onEnded` runs when the browser ends the input: unplugged, permission revoked, or "Stop sharing".
 */
export function useAudioInput({
  constraints = VOICE_CONSTRAINTS,
  allowDeviceAudio = false,
  onEnded,
}: { constraints?: MediaTrackConstraints; allowDeviceAudio?: boolean; onEnded?: () => void } = {}) {
  const supported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [state, setState] = useState<AudioInputState>(supported ? "idle" : "unsupported")
  const [error, setError] = useState<Error | null>(null)
  const current = useRef<MediaStream | null>(null)
  const ended = useRef(onEnded)
  useEffect(() => {
    ended.current = onEnded
  }, [onEnded])

  const stop = useCallback(() => {
    current.current?.getTracks().forEach((t) => t.stop())
    current.current = null
    setStream(null)
    setState((s) => (s === "unsupported" ? s : "idle"))
  }, [])

  const start = useCallback(async () => {
    if (!supported) return null
    stop()
    setState("requesting")
    setError(null)
    try {
      const next = await openAudioInput({ constraints, allowDeviceAudio })
      current.current = next
      next.getAudioTracks().forEach((track) =>
        track.addEventListener("ended", () => {
          if (current.current !== next) return
          stop()
          ended.current?.()
        }),
      )
      setStream(next)
      setState("live")
      return next
    } catch (err) {
      setError(err as Error)
      const name = (err as Error).name
      setState(err instanceof NoSharedAudioError ? "noAudio" : name === "NotAllowedError" || name === "SecurityError" ? "denied" : "error")
      return null
    }
  }, [allowDeviceAudio, constraints, stop, supported])

  useEffect(() => () => current.current?.getTracks().forEach((t) => t.stop()), [])

  return { stream, state, error, supported, start, stop }
}

/** The microphones on this device. Their names appear once microphone access has been given. */
export function useAudioInputs() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])

  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    const all = await navigator.mediaDevices.enumerateDevices()
    // "default" / "communications" are Windows aliases; Samvad lists "System default" itself.
    setDevices(all.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications"))
  }, [])

  useEffect(() => {
    const md = navigator.mediaDevices
    if (!md?.enumerateDevices) return
    const onChange = () => void refresh()
    queueMicrotask(onChange)
    md.addEventListener("devicechange", onChange)
    return () => md.removeEventListener("devicechange", onChange)
  }, [refresh])

  /** Asks for microphone access once, so the list can show real names (as Google Meet does). */
  const reveal = useCallback(async () => {
    await refresh()
    const all = await navigator.mediaDevices?.enumerateDevices?.()
    if (!all?.some((d) => d.kind === "audioinput" && !d.label)) return
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
      probe.getTracks().forEach((t) => t.stop())
      await refresh()
    } catch {
      // No access: the list keeps generic names.
    }
  }, [refresh])

  return { devices, refresh, reveal, canShareAudio: canShareAudio() }
}

/** True when this device's audio (a shared tab or screen) is chosen instead of a microphone. */
export function useDeviceAudioChosen() {
  return useSpeechSettings().inputDevice === DEVICE_AUDIO
}
