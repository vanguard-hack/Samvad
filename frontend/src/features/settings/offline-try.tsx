import { ArrowRight } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { TRANSLATION_UNAVAILABLE, translationUnavailable } from "@/features/interpreter/interpreter-api"
import { LanguageSelect } from "@/features/interpreter/language-select"
import { LiveOrb, type VoiceOrbState } from "@/features/interpreter/live-orb"
import { useMicLevel } from "@/features/interpreter/use-mic-level"
import { useLiveTranscription } from "@/features/speech/use-live-transcription"
import { usePlayback } from "@/features/speech/use-playback"
import { boxSpeak, boxSpeech, boxTextTranslate, boxTranslation, boxUntranslated } from "@/features/speech/box/client"
import { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"

/** The box's translation of what it heard (its /interpreter answer), else its /text-translate. */
async function boxOnlyTranslate(text: string, source: string, target: string): Promise<string> {
  const ready = boxTranslation(text, source, target)
  if (ready) return ready
  if (boxUntranslated(text, source, target)) throw new ApiError(503, TRANSLATION_UNAVAILABLE)
  try {
    return await boxTextTranslate(text, source, target)
  } catch {
    throw new ApiError(503, TRANSLATION_UNAVAILABLE)
  }
}

type Line = {
  id: number
  heard: string
  translation: string | null
  status: "translating" | "speaking" | "done" | "failed" | "silent"
  error?: string
  /** Offline and nothing could translate it. */
  unavailable?: boolean
}

/**
 * Try it talks only to the clinic's speech box, whatever the mode or connection: the microphone
 * goes to its /interpreter, a translation it didn't make whole to its /text-translate, and the
 * voice comes from its answer (or its own voice). Nothing goes to Samvad's server or the internet.
 *
 * Settings → Offline mode → Try it: a small live interpreter. Tap the orb and talk; each sentence
 * shows what Samvad heard, then its translation, which is spoken in the other language. It uses
 * the same speech path as the interpreter, so with "Always (to test it)" it exercises the speech
 * box end to end. Offline, the box's interpreter translates and voices each recording itself.
 * Nothing is kept.
 */
export function OfflineTry({ defaultLanguage, className }: { defaultLanguage: string; className?: string }) {
  const { t } = useTranslation()
  const [from, setFrom] = useState(defaultLanguage === "en" ? "hi" : defaultLanguage)
  const [to, setTo] = useState(defaultLanguage === "en" ? "en" : "hi")
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const playback = usePlayback()
  const { play, stop: stopPlayback, unlock, playing } = playback
  const micLevel = useMicLevel(stream)
  const nextId = useRef(1)
  const voices = useRef<Promise<void>>(Promise.resolve())
  const pair = useRef({ from, to })
  useEffect(() => {
    pair.current = { from, to }
  }, [from, to])
  const playingRef = useRef(false)
  useEffect(() => {
    playingRef.current = playing
  }, [playing])

  const update = (id: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)))

  const onFinal = useCallback(
    (text: string) => {
      const id = nextId.current++
      const { from: source, to: target } = pair.current
      setLines((ls) => [...ls.slice(-5), { id, heard: text, translation: null, status: "translating" }])
      const translated =
        source === target ? Promise.resolve(text) : boxOnlyTranslate(text, source, target)
      translated
        .then((translation) => {
          update(id, { translation, status: "speaking" })
          // One voice at a time, in order.
          voices.current = voices.current.then(async () => {
            try {
              await play(boxSpeech(translation, target) ?? (await boxSpeak(translation, target)))
              update(id, { status: "done" })
            } catch (err) {
              update(id, { status: "silent", error: err instanceof Error ? err.message : String(err) })
            }
          })
        })
        .catch((err) => {
          // No translation (offline): say back what was heard, so the voice can still be checked.
          const unavailable = translationUnavailable(err)
          update(id, { status: "failed", unavailable, error: unavailable ? undefined : err instanceof Error ? err.message : String(err) })
          voices.current = voices.current.then(async () => {
            try {
              await play(await boxSpeak(text, source))
            } catch (e) {
              const first = translationUnavailable(err) ? "" : err instanceof Error ? err.message : String(err)
              update(id, { error: `${first} ${e instanceof Error ? e.message : ""}`.trim() })
            }
          })
        })
    },
    [play],
  )

  const transcription = useLiveTranscription({
    language: from,
    mode: "codemix",
    reconnect: true,
    onFinal,
    // Samvad doesn't listen to itself while it speaks.
    muted: () => playingRef.current,
    languages: () => [pair.current.from],
    // Offline, the speech box translates each recording itself (its /interpreter).
    targetFor: () => pair.current.to,
    boxOnly: true,
    onError: (error) => setFailure(error),
  })
  const { start: startListening, stop: stopListening, state } = transcription

  const end = () => {
    stopListening()
    stopPlayback()
    stream?.getTracks().forEach((track) => track.stop())
    setStream(null)
  }
  useEffect(() => () => stream?.getTracks().forEach((track) => track.stop()), [stream])

  const begin = async () => {
    unlock() // inside the tap, so the voice is allowed to play later
    setFailure(null)
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      setStream(mic)
      startListening(mic)
    } catch {
      setFailure(t("offline.try.micError"))
    }
  }

  const active = stream !== null
  const busy = lines.some((l) => l.status === "translating")
  const orbState: VoiceOrbState = !active
    ? "idle"
    : playing
      ? "speaking"
      : state === "connecting"
        ? "connecting"
        : busy
          ? "thinking"
          : state === "error"
            ? "error"
            : "listening"
  const label = t(`offline.try.state.${orbState}`)

  return (
    <div className={cn("flex w-full flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <LanguageSelect id="offline-try-language" value={from} onChange={(code) => code && setFrom(code)} disabled={active} className="w-40" />
        <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
        <LanguageSelect id="offline-try-target" value={to} onChange={(code) => code && setTo(code)} disabled={active} className="w-40" />
      </div>
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => (active ? end() : void begin())}
          className="shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-pressed={active}
          aria-label={t(active ? "offline.try.stop" : "offline.try.start")}
          title={t(active ? "offline.try.stop" : "offline.try.start")}
        >
          <LiveOrb level={playing ? playback.level : micLevel} state={orbState} className="w-24" />
        </button>
        <div role="status" aria-live="polite" className="min-w-0 text-sm">
          <p className="font-medium">{active ? label : t("offline.try.tap")}</p>
          {failure && <p className="text-xs text-destructive">{failure}</p>}
        </div>
      </div>
      {lines.length > 0 && (
        <ul className="flex flex-col gap-2">
          {lines.map((line) => (
            <li key={line.id} className="rounded-lg border bg-muted/40 p-2.5 text-sm">
              <p>
                <span className="text-xs text-muted-foreground">{t("offline.try.youSaid")} </span>
                {line.heard}
              </p>
              {line.status === "translating" && <p className="mt-1 text-xs text-muted-foreground">{t("offline.try.translating")}</p>}
              {line.translation && (
                <p className="mt-1 font-medium">
                  <span className="text-xs font-normal text-muted-foreground">{t("offline.try.translation")} </span>
                  {line.translation}
                </p>
              )}
              {line.unavailable && <p className="mt-1 text-xs text-muted-foreground italic">{t("offline.try.unavailable")}</p>}
              {line.error && <p className="mt-1 text-xs text-destructive">{line.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
