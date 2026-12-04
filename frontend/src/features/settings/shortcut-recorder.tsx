import { Keyboard, RotateCcw } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  DEFAULT_VOICE_SHORTCUT,
  formatShortcut,
  setRecordingShortcut,
  shortcutFromEvent,
  shortcutLabel,
  shortcutProblem,
} from "@/features/settings/voice-shortcut"

/**
 * Shows a keyboard shortcut and records a new one: press "Change", then the keys together.
 * Esc cancels, Tab leaves. While recording, the current shortcut doesn't open the assistant.
 */
export function ShortcutRecorder({ id, value, onChange }: { id: string; value: string; onChange: (shortcut: string) => void }) {
  const { t } = useTranslation()
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  useEffect(() => {
    if (!recording) return
    setRecordingShortcut(true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        setRecording(false) // let focus move on as usual
        return
      }
      e.preventDefault()
      e.stopPropagation()
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        setError(null)
        setRecording(false)
        return
      }
      const shortcut = shortcutFromEvent(e)
      if (!shortcut) return // only modifiers so far: wait for the main key
      const text = formatShortcut(shortcut)
      const problem = shortcutProblem(shortcut)
      if (problem) {
        setError(t(`settings.shortcutErrors.${problem}`, { shortcut: shortcutLabel(text) }))
        return
      }
      setError(null)
      setRecording(false)
      onChange(text)
      setSaved(t("settings.shortcutSaved", { shortcut: shortcutLabel(text) }))
    }
    // Capture phase, so nothing else on the page reacts to the keys being recorded.
    window.addEventListener("keydown", onKey, true)
    return () => {
      window.removeEventListener("keydown", onKey, true)
      setRecordingShortcut(false)
    }
  }, [recording, onChange, t])

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex items-center gap-1.5">
        <kbd
          aria-hidden={recording || undefined}
          className="inline-flex h-8 min-w-24 items-center justify-center rounded-[5px] border bg-muted px-2.5 font-mono text-xs"
        >
          {recording ? t("settings.shortcutRecording") : shortcutLabel(value)}
        </kbd>
        <Button
          id={id}
          variant="outline"
          size="sm"
          aria-pressed={recording}
          onClick={() => {
            setSaved(null)
            setError(null)
            setRecording((r) => !r)
          }}
          onBlur={() => setRecording(false)}
        >
          <Keyboard />
          {t("settings.shortcutChange")}
        </Button>
        {value !== DEFAULT_VOICE_SHORTCUT && !recording && (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => {
              onChange(DEFAULT_VOICE_SHORTCUT)
              setSaved(t("settings.shortcutSaved", { shortcut: shortcutLabel(DEFAULT_VOICE_SHORTCUT) }))
            }}
          >
            <RotateCcw />
            {t("settings.shortcutReset", { shortcut: shortcutLabel(DEFAULT_VOICE_SHORTCUT) })}
          </Button>
        )}
      </div>
      <p aria-live="polite" className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
        {error ?? (recording ? t("settings.shortcutRecordingHint") : saved)}
      </p>
    </div>
  )
}
