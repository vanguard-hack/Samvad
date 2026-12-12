import { BorderBeam } from "border-beam"
import { ArrowUp, Check, Mic, Square, X } from "lucide-react"
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

import { useTheme } from "@/components/theme-provider"
import { useIsMobile } from "@/hooks/use-mobile"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { LiveOrb } from "@/features/interpreter/live-orb"
import { useMicLevel } from "@/features/interpreter/use-mic-level"
import { useChatDictation } from "./use-chat-dictation"
import { useVoiceShortcutLabel } from "@/features/settings/speech-settings"

const MAX_LENGTH = 500

/** Typed text with the spoken words appended (as in Sentinel's composer). */
function composeDictated(existing: string, final: string, interim: string) {
  const base = existing.replace(/\s+$/, "")
  const spoken = [final, interim]
    .filter((s) => s && s.trim())
    .join(" ")
    .trim()
  if (!spoken) return base
  return base ? `${base} ${spoken}` : spoken
}

function useIsDark() {
  const { theme } = useTheme()
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches)
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const on = () => setSystemDark(mq.matches)
    mq.addEventListener("change", on)
    return () => mq.removeEventListener("change", on)
  }, [])
  return theme === "dark" || (theme === "system" && systemDark)
}

export interface ComposerHandle {
  focus: () => void
  /** Start / stop dictation (the page's Ctrl+Space). */
  toggleVoice: () => void
  /** Voice mode: open the microphone for the next question, or close it. */
  startVoice: () => void
  stopVoice: () => void
}

type Props = {
  onSend: (text: string) => void
  onStop: () => void
  pending: boolean
  autoFocus?: boolean
  /** Voice mode: each spoken question is sent as soon as the doctor pauses. */
  autoSend?: boolean
  /** The microphone closed (silence, a send, or the doctor stopped it). */
  onVoiceEnd?: () => void
  ref?: Ref<ComposerHandle>
}

/**
 * The Samvad Assistant prompt bar.
 * - Beam from libraries.dev (`border-beam`), exactly as its docs show: always
 *   running with fixed props. Toggling `active` (or changing props) makes it
 *   fade out and back in, which reads as flicker, so nothing here changes it.
 * - Dictation appends the spoken words to whatever was typed; nothing is sent
 *   until the doctor sends it.
 */
export function ChatComposer({ onSend, onStop, pending, autoFocus, autoSend = false, onVoiceEnd, ref }: Props) {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const shortcut = useVoiceShortcutLabel()
  const isDark = useIsDark()
  const [value, setValue] = useState("")
  const area = useRef<HTMLTextAreaElement>(null)
  // What was typed, held while dictation appends to it, so speaking after
  // typing half a question doesn't overwrite the typed half.
  const typed = useRef("")

  // The words still being recognised (shown dimmed on the phone voice screen), and the text
  // before dictation began (what "cancel" there puts back).
  const [interim, setInterim] = useState("")
  const beforeVoice = useRef("")
  const latest = useRef({ autoSend, onVoiceEnd, onSend })
  useEffect(() => {
    latest.current = { autoSend, onVoiceEnd, onSend }
  })

  const dictation = useChatDictation({
    onInterim: (words) => {
      setInterim(words)
      setValue(composeDictated(typed.current, "", words).slice(0, MAX_LENGTH))
    },
    onFinal: (final) => {
      setInterim("")
      typed.current = composeDictated(typed.current, final, "").slice(0, MAX_LENGTH)
      setValue(typed.current)
      // Voice mode: the pause ends the question; it goes now, and the microphone waits for the answer.
      if (latest.current.autoSend && typed.current.trim()) {
        const question = typed.current
        typed.current = ""
        setValue("")
        stopDictationRef.current()
        latest.current.onSend(question)
      }
    },
    onEnd: () => {
      setInterim("")
      area.current?.focus()
      latest.current.onVoiceEnd?.()
    },
  })
  const { listening, toggle, start: startDictation, stop: stopDictation } = dictation
  const stopDictationRef = useRef(stopDictation)
  useEffect(() => {
    stopDictationRef.current = stopDictation
  })

  const toggleVoice = () => {
    if (!listening) {
      typed.current = value
      beforeVoice.current = value
    }
    toggle()
  }
  const startDictationRef = useRef(startDictation)
  useEffect(() => {
    startDictationRef.current = startDictation
  })
  const toggleRef = useRef(toggleVoice)
  useEffect(() => {
    toggleRef.current = toggleVoice
  })

  useImperativeHandle(
    ref,
    () => ({
      focus: () => area.current?.focus(),
      toggleVoice: () => toggleRef.current(),
      startVoice: () => {
        typed.current = ""
        void startDictationRef.current()
      },
      stopVoice: () => stopDictationRef.current(),
    }),
    [],
  )

  // Grow with the text up to the max height, then scroll.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight}px`
  }, [value])

  const submit = () => {
    if (pending || !value.trim()) return
    stopDictation() // sending ends dictation; the question has gone
    onSend(value)
    setValue("")
    typed.current = ""
  }

  if (isMobile) {
    const hasText = !!value.trim()
    const round = "size-9 shrink-0 rounded-full [&_svg:not([class*='size-'])]:size-[18px]"
    // Stop an answer, or send. No voice button here: on phones the tab bar's blue button opens
    // voice mode on this page (the full-screen voice view below).
    const action = pending ? (
      <Button type="button" variant="secondary" className={round} onClick={onStop}>
        <Square className="size-3.5 fill-current" />
        <span className="sr-only">{t("assistant.composer.stop")}</span>
      </Button>
    ) : (
      <Button type="submit" className={round} disabled={!hasText}>
        <ArrowUp />
        <span className="sr-only">{t("assistant.composer.send")}</span>
      </Button>
    )

    return (
      <>
        {dictation.error && <p className="px-3 pb-1.5 text-xs text-destructive">{t("assistant.composer.voiceError")}</p>}
        {/* Phones, after the Claude app: one rounded card, the text on top and the button row under it,
            inside the same colourful beam as on wide screens (it takes the card's corner radius). */}
        <BorderBeam size="md" colorVariant="colorful" strength={0.7} theme={isDark ? "dark" : "light"}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
          className="flex flex-col rounded-[24px] bg-card p-2 shadow-[0_2px_12px_-4px_rgb(0_0_0/0.12)] ring-1 ring-foreground/10"
        >
          <textarea
            ref={area}
            rows={1}
            value={value}
            maxLength={MAX_LENGTH}
            autoFocus={autoFocus}
            onChange={(e) => {
              setValue(e.target.value)
              if (listening) typed.current = e.target.value
            }}
            aria-label={t("assistant.composer.label")}
            placeholder={t("assistant.composer.placeholderShort")}
            className="block max-h-40 min-h-11 w-full resize-none bg-transparent px-2 pt-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:outline-none"
          />
          <div className="flex items-center justify-end gap-1">{action}</div>
        </form>
        </BorderBeam>
        {listening && (
          <VoiceScreen
            stream={dictation.stream}
            value={value}
            interim={interim}
            onCancel={() => {
              stopDictation()
              setValue(beforeVoice.current)
              typed.current = beforeVoice.current
            }}
            onDone={stopDictation}
            onSend={submit}
          />
        )}
      </>
    )
  }

  return (
    <BorderBeam size="md" colorVariant="colorful" strength={0.7} theme={isDark ? "dark" : "light"}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="relative rounded-2xl border bg-card shadow-sm"
      >
        <textarea
          ref={area}
          rows={1}
          value={value}
          maxLength={MAX_LENGTH}
          autoFocus={autoFocus}
          onChange={(e) => {
            setValue(e.target.value)
            // A correction typed mid-dictation becomes the base the next words append to.
            if (listening) typed.current = e.target.value
          }}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter is a new line; never interrupt an IME composition.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          aria-label={t("assistant.composer.label")}
          placeholder={t(isMobile ? "assistant.composer.placeholderShort" : "assistant.composer.placeholder")}
          className="block max-h-32 min-h-10 w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-sm outline-none placeholder:text-muted-foreground max-md:text-base md:placeholder:text-xs focus-visible:outline-none"
        />
        <div className="flex items-center justify-between gap-2 px-2.5 pb-1.5">
          {/* Says the microphone is open; the words themselves are already in the bar. */}
          {listening ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              <span className="size-1.5 animate-pulse rounded-full bg-destructive" />
              {t("assistant.composer.listening")}
            </span>
          ) : dictation.error ? (
            <span className="text-xs text-destructive">{t("assistant.composer.voiceError")}</span>
          ) : (
            <span />
          )}
          <span className="flex items-center gap-1.5">
            {value.length > MAX_LENGTH * 0.8 && (
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {value.length}/{MAX_LENGTH}
              </span>
            )}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className={cn(
                "rounded-full max-md:size-9 max-md:[&_svg:not([class*='size-'])]:size-5",
                listening && "bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive",
              )}
              onClick={toggleVoice}
              aria-pressed={listening}
              title={listening ? t("assistant.composer.voiceStop") : t("assistant.composer.voice", { shortcut })}
            >
              <Mic />
              <span className="sr-only">{listening ? t("assistant.composer.voiceStop") : t("assistant.composer.voice", { shortcut })}</span>
            </Button>
            {pending ? (
              <Button type="button" size="icon-sm" variant="secondary" className="rounded-full max-md:size-9" onClick={onStop}>
                <Square className="size-3 fill-current max-md:size-4" />
                <span className="sr-only">{t("assistant.composer.stop")}</span>
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-sm"
                className="rounded-full max-md:size-9 max-md:[&_svg:not([class*='size-'])]:size-5"
                disabled={!value.trim()}
              >
                <ArrowUp />
                <span className="sr-only">{t("assistant.composer.send")}</span>
              </Button>
            )}
          </span>
        </div>
      </form>
    </BorderBeam>
  )
}

/**
 * Phones: dictation takes the whole screen. A live orb that moves with the voice, "Listening…",
 * the words under it (the part still being recognised dimmed), and three controls: cancel (puts
 * the earlier text back), done (keeps the words in the bar to edit) and send.
 */
function VoiceScreen({
  stream,
  value,
  interim,
  onCancel,
  onDone,
  onSend,
}: {
  stream: MediaStream | null
  value: string
  interim: string
  onCancel: () => void
  onDone: () => void
  onSend: () => void
}) {
  const { t } = useTranslation()
  const level = useMicLevel(stream)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onCancel])

  // The words already firm, then the ones still being recognised.
  const pendingWords = interim.trim()
  const firm = pendingWords && value.endsWith(pendingWords) ? value.slice(0, value.length - pendingWords.length).trimEnd() : value
  const shownInterim = pendingWords && value.endsWith(pendingWords) ? pendingWords : ""
  const status = t("assistant.composer.listening")
  const side = "size-14 rounded-full bg-foreground/[0.06] text-foreground hover:bg-foreground/10 [&_svg:not([class*='size-'])]:size-6"

  return createPortal(
    // After the Claude app's voice mode: the orb in the middle of a plain screen, the words under
    // it, and a row of equal round buttons at the bottom.
    <div
      role="dialog"
      aria-modal="true"
      aria-label={status}
      className="fixed inset-0 z-50 flex flex-col items-center bg-background px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]"
    >
      <p aria-live="polite" className="text-sm font-medium text-muted-foreground">
        {status}
      </p>

      <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-8 overflow-y-auto py-6">
        <LiveOrb level={level} state={stream ? "listening" : "connecting"} label={status} className="w-52" />
        <p className="max-w-sm text-center text-xl leading-snug font-medium text-balance break-words">
          {firm || shownInterim ? (
            <>
              {firm}
              {firm && shownInterim ? " " : ""}
              {shownInterim && <span className="text-muted-foreground">{shownInterim}</span>}
            </>
          ) : (
            <span className="text-muted-foreground">{t("assistant.composer.placeholderShort")}</span>
          )}
        </p>
      </div>

      <div className="flex items-center gap-5">
        <Button type="button" variant="ghost" className={side} onClick={onCancel} aria-label={t("assistant.close")} title={t("assistant.close")}>
          <X />
        </Button>
        <Button type="button" variant="ghost" className={side} onClick={onDone} aria-label={t("assistant.composer.voiceStop")} title={t("assistant.composer.voiceStop")}>
          <Check />
        </Button>
        <Button
          type="button"
          className="size-14 rounded-full [&_svg:not([class*='size-'])]:size-6"
          onClick={onSend}
          disabled={!value.trim()}
          aria-label={t("assistant.composer.send")}
          title={t("assistant.composer.send")}
        >
          <ArrowUp />
        </Button>
      </div>
    </div>,
    document.body,
  )
}
