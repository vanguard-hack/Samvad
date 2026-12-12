import { ArrowLeftRight, Trash2, VolumeX } from "lucide-react"
import { lazy, Suspense, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { VoiceBeam } from "voice-glow"

import { useAuth } from "@/auth/auth-provider"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { InterpreterChat } from "@/features/interpreter/interpreter-chat"
import { registerInterpreterControl } from "@/features/interpreter/interpreter-control"
import { LanguageSelect } from "@/features/interpreter/language-select"
import { LiveBars, LiveOrb, VoiceSessionChips, type VoiceOrbState } from "@/features/interpreter/live-orb"
import { HEARD_AS, soundAlike } from "@/features/interpreter/speaker"
import { demoKeepFor, IDLE_MINUTES, saveDemoKeep, useInterpreter } from "@/features/interpreter/use-interpreter"
import { getSpeechSettings, pauseSeconds, useSpeechSettings } from "@/features/settings/speech-settings"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"
import { getLanguage } from "@/i18n/languages"
import { toast } from "@/lib/toast"
import { MicControl } from "@/features/speech/mic-control"
import { OfflineStatus } from "@/features/interpreter/offline-status"
import { OfflineDrafts } from "@/features/interpreter/offline-drafts"
import { useDeviceAudioChosen } from "@/features/speech/audio-input"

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
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 md:flex-none">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      {/* On a phone the two pickers share one row, so they stretch to fit and show only the English name. */}
      <LanguageSelect
        id={id}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className="w-full min-w-0 md:w-52 max-md:[&_[data-slot=select-value]_span]:hidden"
      />
    </div>
  )
}

/**
 * Live interpreter for a doctor and a patient who don't share a language: each picks a
 * language, then Samvad listens to both, works out who spoke from the language, says each
 * sentence aloud in the other person's language and shows the conversation as a chat.
 */
// The signing avatar brings three.js (about 600 KB): loaded only when the Deaf patient toggle is on.
const SignAvatarPanel = lazy(() => import("@/features/interpreter/sign-avatar/sign-avatar-panel").then((m) => ({ default: m.SignAvatarPanel })))

/** The avatar signs from English, so a deaf patient's sentences are translated into it. */
const SIGN_SOURCE = "en"
/** Right of the conversation on wide screens; above it on smaller ones. */
const AVATAR_PANEL = "mx-4 mt-4 h-[42%] shrink-0 rounded-xl md:mx-6 md:mt-6 lg:order-last lg:my-6 lg:ms-0 lg:h-auto lg:w-[40%] lg:max-w-xl"

export function InterpreterPage() {
  const { t, i18n } = useTranslation()
  const isMobile = useIsMobile()
  const { theme } = useTheme()
  // Opens with the doctor's language from Settings (else the interface language); a change here
  // lasts for this visit only. The patient's language is chosen for each patient.
  const [doctorLang, setDoctorLang] = useState(() => getLanguage(getSpeechSettings().doctorLanguage || i18n.language).code)
  // TEMPORARY (demo): the patient's language is kept with this account's conversation. Remove after the demo.
  const { user } = useAuth()
  const [patientLang, setPatientLangState] = useState(() => demoKeepFor(user?.id).patientLanguage)
  const setPatientLang = (code: string) => {
    demoKeepFor(user?.id).patientLanguage = code
    saveDemoKeep()
    setPatientLangState(code)
  }
  // A deaf patient: Samvad listens only to the doctor, and a 3D avatar beside the conversation signs
  // each sentence in Indian Sign Language (from its English translation) instead of Samvad speaking
  // it. Kept with the conversation, like the patient's language.
  const [deaf, setDeafState] = useState(() => demoKeepFor(user?.id).deafPatient)
  const setDeaf = (on: boolean) => {
    demoKeepFor(user?.id).deafPatient = on
    saveDemoKeep()
    setDeafState(on)
  }
  const pair = useMemo(() => ({ doctor: doctorLang, patient: deaf ? SIGN_SOURCE : patientLang }), [deaf, doctorLang, patientLang])
  const interp = useInterpreter(pair, { deafPatient: deaf })
  // How long a pause Samvad waits for before speaking (Settings), for the hint.
  const speechSettings = useSpeechSettings()

  const same = !deaf && !!doctorLang && doctorLang === patientLang
  const ready = !!doctorLang && (deaf || (!!patientLang && !same))

  // What this pair of languages can't do, said up front (any pair works, within these limits).
  const name = (code: string) => getLanguage(code).englishName
  const notes: string[] = []
  // With a deaf patient only the doctor is heard and nothing is spoken to the patient, so only the
  // doctor's side can fall short.
  if (ready) {
    if (!deaf && !getLanguage(patientLang).voice) notes.push(t("interpreter.textOnlyPatient", { language: name(patientLang) }))
    if (!deaf && !getLanguage(doctorLang).voice) notes.push(t("interpreter.textOnlyDoctor", { language: name(doctorLang) }))
    for (const code of deaf ? [doctorLang] : [doctorLang, patientLang]) {
      if (HEARD_AS[code]) notes.push(t("interpreter.heardAs", { language: name(code), via: name(HEARD_AS[code]) }))
    }
    if (!deaf && soundAlike(doctorLang, patientLang)) notes.push(t("interpreter.soundAlike", { a: name(doctorLang), b: name(patientLang) }))
  }
  // Samvad couldn't speak a translation: say so once each time it happens.
  const { voiceError } = interp
  useEffect(() => {
    if (voiceError) toast.error(t("interpreter.ttsError"))
  }, [voiceError, t])

  // On phones the tab bar's middle button starts and ends the session (no mic button here).
  const canStart = ready && interp.micSupported
  const { active, start, end } = interp
  useEffect(
    () => registerInterpreterControl({ active, canStart, start: () => void start(), end: () => end() }),
    [active, canStart, start, end],
  )

  const micFailed = interp.micState === "denied" || interp.micState === "unsupported" || interp.micState === "error" || interp.micState === "noAudio"
  const deviceAudio = useDeviceAudioChosen()

  // Like Google Translate's swap button: the two languages change places.
  const swapLanguages = () => {
    setDoctorLang(patientLang)
    setPatientLang(doctorLang)
  }

  const orbState: VoiceOrbState = interp.phase === "listening" && interp.translating ? "thinking" : interp.phase
  const statusText =
    interp.phase === "error"
      ? micFailed
        ? t(`interpreter.mic.${interp.micState}`)
        : t("interpreter.sttUnavailable")
      : interp.phase === "idle"
        ? interp.pausedIdle
          ? t("interpreter.idlePaused", { minutes: IDLE_MINUTES })
          : t("interpreter.phase.idle")
        : orbState === "thinking"
          ? t("interpreter.phase.translating")
          : t(`interpreter.phase.${interp.phase}`)
  const hint =
    interp.phase === "speaking"
      ? t("interpreter.hint.speaking")
      : interp.phase === "listening"
        ? t(deaf ? "interpreter.hint.listeningDeaf" : "interpreter.hint.listening", { seconds: pauseSeconds(speechSettings) })
        : micFailed
          ? t(interp.micState === "noAudio" ? "audioInput.noAudioHelp" : "interpreter.micHelp")
          : null

  const empty = (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <LiveOrb level={interp.level} state={orbState} label={statusText} className="w-36 lg:w-44" />
      <div className="max-w-md space-y-1 max-md:space-y-2">
        {/* Phones: a big title and one short line. */}
        <p className="text-sm font-medium max-md:text-2xl max-md:font-semibold">{t("interpreter.emptyTitle")}</p>
        <p className="text-xs text-muted-foreground max-md:text-base max-md:text-balance">
          {t(deaf ? (isMobile ? "interpreter.emptyBodyDeafShort" : "interpreter.emptyBodyDeaf") : isMobile ? "interpreter.emptyBodyShort" : "interpreter.emptyBody")}
        </p>
      </div>
    </div>
  )

  const conversation = (
    // Phones: room at the bottom for the tab bar's raised button, which starts the interpreter here.
    <div className={cn("flex flex-col gap-3 p-4 pb-6 md:p-6 md:pb-3", deaf ? "min-h-0 min-w-0 flex-1" : "h-full")}>
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex w-full items-end gap-2 md:w-auto md:gap-3">
          <LanguagePicker
            id="interp-doctor"
            label={t("interpreter.doctorSpeaks")}
            value={doctorLang}
            onChange={setDoctorLang}
            disabled={interp.active}
          />
          {/* A deaf patient's language is Indian Sign Language: the avatar, not a picker. */}
          {!deaf && (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-muted-foreground"
                onClick={swapLanguages}
                disabled={interp.active || !doctorLang || !patientLang}
                aria-label={t("interpreter.swapLanguages")}
                title={t("interpreter.swapLanguages")}
              >
                <ArrowLeftRight />
              </Button>
              <LanguagePicker
                id="interp-patient"
                label={t("interpreter.patientSpeaks")}
                value={patientLang}
                onChange={setPatientLang}
                disabled={interp.active}
              />
            </>
          )}
        </div>
        {/* Set before a session, like the languages. */}
        <div className="flex h-8 items-center gap-2 md:mb-0.5" title={t("interpreter.deafPatientHint")}>
          <Switch id="interp-deaf" checked={deaf} onCheckedChange={setDeaf} disabled={interp.active} aria-describedby="interp-deaf-hint" />
          <Label htmlFor="interp-deaf" className="text-sm font-normal">
            {t("interpreter.deafPatient")}
          </Label>
          <span id="interp-deaf-hint" className="sr-only">
            {t("interpreter.deafPatientHint")}
          </span>
        </div>
        {same && <p className="pb-1.5 text-xs text-caution">{t("interpreter.sameLanguage")}</p>}
        {!interp.active && interp.turns.length > 0 && (
          <Button
            variant="ghost"
            size="xs"
            className="ms-auto mb-1 text-muted-foreground max-md:size-8 max-md:px-0 max-md:[&_svg:not([class*='size-'])]:size-4"
            onClick={interp.clear}
            title={t("interpreter.clear")}
          >
            <Trash2 />
            {/* Phones: just the bin. */}
            <span className="max-md:sr-only">{t("interpreter.clear")}</span>
          </Button>
        )}
        {/* Offline mode: the clinic's speech box stands in for the online services (Settings → Offline mode). */}
        <OfflineStatus languages={deaf ? [doctorLang] : [doctorLang, patientLang].filter(Boolean)} />
        {/* Offline: draft the report and prescription on the clinic box's model (Samvad's server can't be reached). */}
        <OfflineDrafts turns={interp.turns} disabled={interp.active} patientLanguage={deaf ? undefined : patientLang} />
        {notes.length > 0 && (
          <ul role="note" className="w-full space-y-0.5 text-xs text-caution">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </header>

      <section aria-label={t("interpreter.emptyTitle")} className="flex min-h-0 flex-1 flex-col">
        <InterpreterChat
          turns={interp.turns}
          speakingId={interp.speakingId}
          empty={empty}
          onReplay={interp.replay}
          onRetry={interp.retry}
        />
      </section>

      <footer className="-mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* Recording indicator: orb-ui bars, live while the session runs. */}
          {interp.active && <LiveBars level={interp.level} state={orbState} label={statusText} />}
          <div className="flex min-w-0 flex-col">
            {/* Nothing to say while idle; the round button speaks for itself. Phones show no
                status or hint (still announced to screen readers), except when something went wrong. */}
            {(interp.phase !== "idle" || interp.pausedIdle) && (
              <p role="status" aria-live="polite" className={cn("text-sm font-medium", isMobile && interp.phase !== "error" && "sr-only")}>
                {statusText}
              </p>
            )}
            {hint && (!isMobile || interp.phase === "error") && <p className="text-xs text-muted-foreground">{hint}</p>}
          </div>
        </div>
        {isMobile ? (
          <span />
        ) : (
          <MicControl
            active={interp.active}
            deviceAudio={deviceAudio}
            startDisabled={!canStart}
            onStart={() => void interp.start()}
            onEnd={interp.end}
          />
        )}
        <div className="flex items-center justify-end gap-2">
          {interp.active && <VoiceSessionChips state={orbState} startedAt={interp.startedAt} className="max-sm:hidden" />}
          {interp.speakingId !== null && (
            <Button variant="outline" size="sm" onClick={interp.stopVoice}>
              <VolumeX />
              <span className="max-sm:sr-only">{t("interpreter.stopVoice")}</span>
            </Button>
          )}
        </div>
      </footer>
    </div>
  )

  // A deaf patient: the signing avatar splits the screen, on the right (above the conversation on
  // smaller screens, where there is no room beside it).
  const page = deaf ? (
    <div className="flex h-full flex-col lg:flex-row">
      <Suspense fallback={<Skeleton className={AVATAR_PANEL} />}>
        <SignAvatarPanel turns={interp.turns} className={AVATAR_PANEL} />
      </Suspense>
      {conversation}
    </div>
  ) : (
    conversation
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
