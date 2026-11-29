import { Mic, Square, Trash2, VolumeX } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { VoiceBeam } from "voice-glow"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { InterpreterChat } from "@/features/interpreter/interpreter-chat"
import { LiveOrb, VoiceSessionChips, type VoiceOrbState } from "@/features/interpreter/live-orb"
import { HEARD_AS, soundAlike, type Role } from "@/features/interpreter/speaker"
import { IDLE_MINUTES, useInterpreter } from "@/features/interpreter/use-interpreter"
import { useIsMobile } from "@/hooks/use-mobile"
import { getLanguage, LANGUAGES } from "@/i18n/languages"
import { fromSarvamCode } from "@/lib/api"

const DOCTOR_LANGUAGE_KEY = "samvad.interpreter.doctorLanguage"

/** Any language can be picked; those Samvad can speak come first, the rest are text only. */
const PICKABLE = [...LANGUAGES].sort((a, b) => Number(b.voice) - Number(a.voice))
const ITEMS = PICKABLE.map((l) => ({ value: l.code, label: l.englishName }))

/** The doctor's language is remembered on this device; the patient's is chosen for each patient. */
function savedDoctorLanguage(fallback: string) {
  const saved = localStorage.getItem(DOCTOR_LANGUAGE_KEY)
  if (saved && getLanguage(saved).code === saved) return saved
  return getLanguage(fallback).code
}

function LanguagePicker({
  id,
  label,
  value,
  onChange,
  disabled,
}: {
  id: string
  label: string
  value: string
  onChange: (code: string) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <Select value={value || null} onValueChange={(v) => onChange((v as string) ?? "")} items={ITEMS} disabled={disabled}>
        <SelectTrigger id={id} size="sm" className="w-44 rounded-sm">
          <SelectValue placeholder={t("interpreter.choose")} />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {PICKABLE.map((l) => (
            <SelectItem key={l.code} value={l.code}>
              {l.englishName}
              {l.code !== "en" && (
                <span lang={l.code} dir={l.dir} className="text-muted-foreground">
                  {l.nativeName}
                </span>
              )}
              {!l.voice && <span className="text-muted-foreground">· {t("interpreter.textOnly")}</span>}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * Live interpreter for a doctor and a patient who don't share a language: each picks a
 * language, then Samvad listens to both, works out who spoke from the language, says each
 * sentence aloud in the other person's language and shows the conversation as a chat.
 */
export function InterpreterPage() {
  const { t, i18n } = useTranslation()
  const isMobile = useIsMobile()
  const { theme } = useTheme()
  const [doctorLang, setDoctorLang] = useState(() => savedDoctorLanguage(i18n.language))
  const [patientLang, setPatientLang] = useState("")
  const pair = useMemo(() => ({ doctor: doctorLang, patient: patientLang }), [doctorLang, patientLang])
  const interp = useInterpreter(pair)

  const same = !!doctorLang && doctorLang === patientLang
  const ready = !!doctorLang && !!patientLang && !same

  // What this pair of languages can't do, said up front (any pair works, within these limits).
  const name = (code: string) => getLanguage(code).englishName
  const notes: string[] = []
  if (ready) {
    if (!getLanguage(patientLang).voice) notes.push(t("interpreter.textOnlyPatient", { language: name(patientLang) }))
    if (!getLanguage(doctorLang).voice) notes.push(t("interpreter.textOnlyDoctor", { language: name(doctorLang) }))
    for (const code of [doctorLang, patientLang]) {
      if (HEARD_AS[code]) notes.push(t("interpreter.heardAs", { language: name(code), via: name(HEARD_AS[code]) }))
    }
    if (soundAlike(doctorLang, patientLang)) notes.push(t("interpreter.soundAlike", { a: name(doctorLang), b: name(patientLang) }))
  }
  const micFailed = interp.micState === "denied" || interp.micState === "unsupported" || interp.micState === "error"

  const chooseDoctor = (code: string) => {
    setDoctorLang(code)
    if (code) localStorage.setItem(DOCTOR_LANGUAGE_KEY, code)
  }

  // What is being said right now, on the side of whoever's language it sounds like.
  const partialLang = fromSarvamCode(interp.partial?.language)
  const partialSpeaker: Role | null = partialLang === doctorLang ? "doctor" : partialLang === patientLang ? "patient" : null
  const partial = interp.partial?.text ? { text: interp.partial.text, speaker: partialSpeaker } : null

  const orbState: VoiceOrbState = interp.phase === "listening" && interp.translating ? "thinking" : interp.phase
  const statusText =
    interp.phase === "error"
      ? micFailed
        ? t(`interpreter.mic.${interp.micState}`)
        : t("interpreter.sttUnavailable")
      : interp.phase === "idle"
        ? interp.pausedIdle
          ? t("interpreter.idlePaused", { minutes: IDLE_MINUTES })
          : ready
            ? t("interpreter.phase.idle")
            : t("interpreter.phase.pick")
        : orbState === "thinking"
          ? t("interpreter.phase.translating")
          : t(`interpreter.phase.${interp.phase}`)
  const hint =
    interp.phase === "speaking"
      ? t("interpreter.hint.speaking")
      : interp.phase === "listening"
        ? t("interpreter.hint.listening")
        : micFailed
          ? t("interpreter.micHelp")
          : null

  const empty = (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <LiveOrb level={interp.level} state={orbState} label={statusText} className="w-36 lg:w-44" />
      <div className="max-w-md space-y-1">
        <p className="text-sm font-medium">{t("interpreter.emptyTitle")}</p>
        <p className="text-xs text-muted-foreground">{t("interpreter.emptyBody")}</p>
      </div>
    </div>
  )
  const hasChat = interp.turns.length > 0 || !!partial

  const page = (
    <div className="flex h-full flex-col gap-3 p-4 md:p-6">
      <header className="flex flex-wrap items-end gap-3">
        <LanguagePicker
          id="interp-doctor"
          label={t("interpreter.doctorSpeaks")}
          value={doctorLang}
          onChange={chooseDoctor}
          disabled={interp.active}
        />
        <LanguagePicker
          id="interp-patient"
          label={t("interpreter.patientSpeaks")}
          value={patientLang}
          onChange={setPatientLang}
          disabled={interp.active}
        />
        {same && <p className="pb-1.5 text-xs text-caution">{t("interpreter.sameLanguage")}</p>}
        {!interp.active && interp.turns.length > 0 && (
          <Button variant="ghost" size="xs" className="ms-auto mb-1 text-muted-foreground" onClick={interp.clear}>
            <Trash2 />
            {t("interpreter.clear")}
          </Button>
        )}
        {notes.length > 0 && (
          <ul role="note" className="w-full space-y-0.5 text-xs text-caution">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </header>

      <section aria-label={t("interpreter.emptyTitle")} className="flex min-h-0 flex-1 flex-col rounded-lg border bg-background">
        <InterpreterChat
          turns={interp.turns}
          partial={partial}
          speakingId={interp.speakingId}
          empty={empty}
          onReplay={interp.replay}
          onSwap={interp.swap}
          onRetry={interp.retry}
        />
      </section>

      <footer className="flex flex-wrap items-center gap-3">
        {hasChat && <LiveOrb level={interp.level} state={orbState} className="size-11 shrink-0" />}
        <div className="flex min-w-0 flex-1 flex-col">
          <p role="status" aria-live="polite" className="text-sm font-medium">
            {statusText}
          </p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
          {interp.voiceError && <p className="text-xs text-destructive">{t("interpreter.ttsError")}</p>}
        </div>
        {interp.active && <VoiceSessionChips state={orbState} startedAt={interp.startedAt} className="max-sm:hidden" />}
        <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1">
          {interp.speakingId !== null && (
            <Button variant="outline" size="sm" onClick={interp.stopVoice}>
              <VolumeX />
              {t("interpreter.stopVoice")}
            </Button>
          )}
          {interp.active ? (
            <Button variant="destructive" size="sm" onClick={interp.end}>
              <Square />
              {t("interpreter.end")}
            </Button>
          ) : (
            <Button size="sm" onClick={() => void interp.start()} disabled={!ready || !interp.micSupported}>
              <Mic />
              {t("interpreter.start")}
            </Button>
          )}
        </div>
      </footer>
      <p className="-mt-1 text-[11px] text-muted-foreground">{t("interpreter.privacy")}</p>
    </div>
  )

  // Phone: the Voice Glow rises from the bottom edge while the microphone is live.
  if (isMobile) {
    return (
      <VoiceBeam type="mobile" stream={interp.stream} theme={theme === "system" ? "auto" : theme} className="h-full">
        {page}
      </VoiceBeam>
    )
  }
  return page
}
