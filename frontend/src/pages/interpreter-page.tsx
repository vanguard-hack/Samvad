import { LoaderCircle, VolumeX } from "lucide-react"
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router"
import { VoiceBeam } from "voice-glow"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { InterpreterChat } from "@/features/interpreter/interpreter-chat"
import { registerInterpreterControl } from "@/features/interpreter/interpreter-control"
import { LiveBars, LiveOrb, VoiceSessionChips, type VoiceOrbState } from "@/features/interpreter/live-orb"
import { OfflineStatus } from "@/features/interpreter/offline-status"
import { OfflineDrafts } from "@/features/interpreter/offline-drafts"
import { SessionRecorder } from "@/features/interpreter/session-recorder"
import { SessionSetupDialog } from "@/features/interpreter/session-setup-dialog"
import { SignCameraPanel } from "@/features/interpreter/sign-camera/sign-camera-panel"
import { useSignRecognition } from "@/features/interpreter/sign-camera/use-sign-recognition"
import { requestSummary, saveSession, type FinishedSession, type SessionSetup } from "@/features/interpreter/sessions-api"
import { draftSessionSummary } from "@/features/speech/box/inference"
import { backendOnline, boxAllowed, internetOnline } from "@/features/speech/box/connectivity"
import { enqueue, QUEUED, sendOrQueue } from "@/lib/offline/outbox"
import { IDLE_MINUTES, useInterpreter } from "@/features/interpreter/use-interpreter"
import { pauseSeconds, useSpeechSettings } from "@/features/settings/speech-settings"
import { MicControl } from "@/features/speech/mic-control"
import { useDeviceAudioChosen } from "@/features/speech/audio-input"
import { useIsMobile } from "@/hooks/use-mobile"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

// The signing avatar brings three.js (about 600 KB): loaded only for a deaf patient.
const SignAvatarPanel = lazy(() =>
  import("@/features/interpreter/sign-avatar/sign-avatar-panel").then((m) => ({
    default: m.SignAvatarPanel,
  })),
)

/** The avatar signs from English, so a deaf patient's sentences are translated into it. */
const SIGN_SOURCE = "en"
/** The avatar and the patient's camera: columns beside the conversation on wide screens; the active side's one above it on smaller ones. */
const SIDE_PANEL = "mx-4 mt-4 h-[42%] shrink-0 rounded-xl md:mx-6 md:mt-6 lg:my-6 lg:ms-0 lg:h-auto"
/** Translations still on their way when the session ends are waited for this long before saving. */
const SETTLE_MS = 10_000

/** Resolves once `ready()` is true, or after `maxMs` at the latest. */
function waitUntil(ready: () => boolean, maxMs: number) {
  return new Promise<void>((resolve) => {
    const until = Date.now() + maxMs
    const check = () => (ready() || Date.now() > until ? resolve() : window.setTimeout(check, 150))
    check()
  })
}

type Finished = FinishedSession

/**
 * Live interpreter for a doctor and a patient who don't share a language. Each visit starts by
 * asking for both languages, whether the patient is deaf, the doctor and the patient. Samvad then
 * listens to both, says each sentence aloud in the other person's language and shows the
 * conversation as a chat. When the doctor stops, the whole session (conversation and recording)
 * is saved under the patient and Claude writes a summary of it.
 */
export function InterpreterPage() {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const location = useLocation()

  const [setup, setSetup] = useState<SessionSetup | null>(null)
  const [asking, setAsking] = useState(true)
  // A fresh dialog each time it opens, starting from the last answers.
  const [askCount, setAskCount] = useState(0)
  const [saving, setSaving] = useState(false)

  const deaf = setup?.deaf ?? false
  const pair = useMemo(
    () => ({
      doctor: setup?.doctorLanguage ?? "",
      patient: setup ? (setup.deaf ? SIGN_SOURCE : (setup.patientLanguage ?? "")) : "",
    }),
    [setup],
  )

  // The whole session is recorded: the room, mixed with Samvad's spoken translations.
  const [recorder] = useState(() => new SessionRecorder())
  const onVoice = useCallback((blob: Blob) => void recorder.addClip(blob), [recorder])
  const onVoiceStop = useCallback(() => recorder.stopClips(), [recorder])
  const interp = useInterpreter(pair, {
    deafPatient: deaf,
    onVoice,
    onVoiceStop,
  })
  const speechSettings = useSpeechSettings()

  const { active, start, end, clear, stream, startedAt, turns } = interp
  const turnsRef = useRef(turns)
  const setupRef = useRef(setup)
  useEffect(() => {
    turnsRef.current = turns
    setupRef.current = setup
  }, [turns, setup])

  // Recording starts with the microphone (a new stream each session).
  useEffect(() => {
    if (stream) recorder.start(stream)
  }, [stream, recorder])

  /**
   * Saves a finished session under the patient, step by step in a progress toast, then asks
   * Claude for its summary. `toastId` continues the toast the session's end opened.
   */
  const save = useCallback(
    async function saveIt(done: Finished, toastId?: string) {
      setSaving(true)
      const id = toastId ?? toast.loading(t("interpreter.session.saving"))
      try {
        // Offline: the clinic box writes the summary and prescription now, and the session waits on this
        // device as text (no recording) until it syncs; Claude then rewrites the summary as online.
        const offline = !((await internetOnline()) && (await backendOnline()))
        let payload: FinishedSession = { ...done, audio: null }
        if (offline && boxAllowed()) {
          toast.update(id, { description: t("interpreter.session.step.boxSummary") })
          const { summary, medicines } = await draftSessionSummary(done.turns).catch(() => ({ summary: null, medicines: [] }))
          const findings = medicines.length ? { medicines: medicines.map((text) => ({ text, turn: 0, at: null })), remarks: [] } : null
          payload = { ...payload, summary, findings }
        }
        const item = { kind: "interpreter.session", key: done.setup.patient.id, label: done.setup.patient.full_name, payload }
        // Also queued online while the patient is still waiting to sync.
        const result = offline
          ? (await enqueue(item), QUEUED)
          : await sendOrQueue(item, () =>
            saveSession(done.setup, done, {
              id: done.id,
              onStep: (step) => toast.update(id, { description: t(`interpreter.session.step.${step}`) }),
            }),
        )
        if (result === QUEUED) {
          toast.update(id, {
            status: "success",
            title: t(payload.summary ? "sync.sessionSavedOfflineSummary" : "sync.sessionSavedOffline", {
              name: done.setup.patient.full_name,
            }),
            description: undefined,
            duration: 6000,
          })
          return
        }
        const { id: sessionId, audioSaved } = result
        toast.update(id, {
          status: "success",
          title: t("interpreter.session.saved", { name: done.setup.patient.full_name }),
          description: audioSaved ? t("interpreter.session.summaryComing") : t("interpreter.session.audioNotSaved"),
          duration: 6000,
          action: {
            label: t("interpreter.session.open"),
            onClick: () => navigate(`/patients/${done.setup.patient.id}?tab=interpreter`),
          },
        })
        // In the background: the patient's record shows it when it is ready, and can ask again.
        void requestSummary(sessionId).catch(() => {})
      } catch {
        toast.update(id, {
          status: "error",
          title: t("interpreter.session.saveFailed"),
          description: undefined,
          duration: 0,
          action: {
            label: t("interpreter.retry"),
            onClick: () => {
              toast.dismiss(id)
              void saveIt(done)
            },
          },
        })
      } finally {
        setSaving(false)
      }
    },
    [navigate, t],
  )

  const sessionStart = useRef<number | null>(null)
  /**
   * Ends the session's recording and gathers it, once the last translations are in (`settle`).
   * Null when there is no session to save, or nothing was said.
   */
  const collect = useCallback(
    async (settle: boolean): Promise<{ done: Finished; toastId: string } | null> => {
      const began = sessionStart.current
      sessionStart.current = null
      const current = setupRef.current
      if (began === null || !current) return null
      const endedAt = Date.now()
      setSaving(true)
      const toastId = toast.loading(t("interpreter.session.saving"), {
        description: settle ? t("interpreter.session.step.translations") : undefined,
      })
      const audio = recorder.finish()
      if (settle) await waitUntil(() => !turnsRef.current.some((x) => x.status === "translating"), SETTLE_MS)
      const said = turnsRef.current.filter((x) => x.at >= began && x.text.trim())
      const recording = await audio
      if (!said.length) {
        setSaving(false)
        toast.update(toastId, { status: "info", title: t("interpreter.session.nothingSaid"), description: undefined, duration: 4000 })
        return null
      }
      return { done: { id: crypto.randomUUID(), setup: current, turns: said, startedAt: began, endedAt, audio: recording }, toastId }
    },
    [recorder, t],
  )

  // The session ended (Stop, the idle pause or a lost connection): save it.
  const finishSession = useCallback(
    async (settle: boolean) => {
      const gathered = await collect(settle)
      if (gathered) await save(gathered.done, gathered.toastId)
    },
    [collect, save],
  )

  useEffect(() => {
    if (active) {
      sessionStart.current = startedAt ?? Date.now()
      return
    }
    if (sessionStart.current !== null) void finishSession(true)
  }, [active, startedAt, finishSession])

  // Moving to another section mid-session: ask whether to save the conversation first.
  const [leavingTo, setLeavingTo] = useState<string | null>(null)
  const [leavingBusy, setLeavingBusy] = useState(false)
  useEffect(() => {
    if (!active) return
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = (e.target as Element | null)?.closest?.("a[href]")
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return
      const url = new URL(link.href, window.location.href)
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return
      // Before React Router's own handler (capture, on the document): the link waits for the answer.
      e.preventDefault()
      e.stopPropagation()
      setLeavingTo(url.pathname + url.search + url.hash)
    }
    document.addEventListener("click", onClick, true)
    return () => document.removeEventListener("click", onClick, true)
  }, [active])
  // Closing or reloading the tab mid-session or mid-save: the browser asks first.
  useEffect(() => {
    if (!active && !saving) return
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", onUnload)
    return () => window.removeEventListener("beforeunload", onUnload)
  }, [active, saving])

  /** Saves the conversation and goes: the save finishes in the background, in its progress toast. */
  const saveAndLeave = async () => {
    const to = leavingTo
    if (!to) return
    setLeavingBusy(true)
    end()
    const gathered = await collect(true) // already saved if the session ended meanwhile: null
    setLeavingBusy(false)
    setLeavingTo(null)
    navigate(to)
    if (gathered) void save(gathered.done, gathered.toastId)
  }
  /** Goes without saving: the conversation and its recording are dropped. */
  const discardAndLeave = () => {
    const to = leavingTo
    if (!to) return
    sessionStart.current = null // nothing to save when the session ends
    recorder.stop()
    end()
    setLeavingTo(null)
    navigate(to)
  }

  // Leaving the page mid-session still saves what was said.
  const finishRef = useRef(finishSession)
  useEffect(() => {
    finishRef.current = finishSession
  }, [finishSession])
  useEffect(() => () => void finishRef.current(false), [])

  // Clicking Interpreter in the menu again asks again (between sessions).
  const [lastKey, setLastKey] = useState(location.key)
  if (location.key !== lastKey) {
    setLastKey(location.key)
    if (!active && !saving) {
      setAsking(true)
      setAskCount((n) => n + 1)
    }
  }

  const onSetupDone = (next: SessionSetup) => {
    clear() // a new visit starts with an empty conversation
    setSetup(next)
    setAsking(false)
  }
  const onSetupCancel = () => {
    setAsking(false)
    if (!setup) navigate("/")
  }

  // Each session's conversation is saved under the patient: the next one starts empty.
  const begin = useCallback(async () => {
    if (turnsRef.current.length) clear()
    await start()
  }, [clear, start])

  // A deaf patient answers in signs: on the patient's side the microphone rests and the camera reads them.
  const { beginSigning, setSignedText, endSigning, keepAlive } = interp
  const sign = useSignRecognition({ onText: setSignedText, onActivity: keepAlive })
  const { start: startCamera, stop: stopCamera } = sign
  const [side, setSide] = useState<"doctor" | "patient">("doctor")
  if (!active && side === "patient") setSide("doctor") // the session ended (its sign turn is kept by end())
  useEffect(() => {
    if (!active) stopCamera()
  }, [active, stopCamera])
  useEffect(() => stopCamera, [stopCamera])
  const toPatient = async () => {
    if (!active) await begin()
    if (!beginSigning()) return // the session couldn't start
    setSide("patient")
    await startCamera()
  }
  const toDoctor = () => {
    stopCamera()
    endSigning()
    setSide("doctor")
  }

  // Samvad couldn't speak a translation: say so once each time it happens.
  const { voiceError } = interp
  useEffect(() => {
    if (voiceError) toast.error(t("interpreter.ttsError"))
  }, [voiceError, t])

  // On phones the tab bar's middle button starts and ends the session (no mic button here).
  const canStart = !!setup && !asking && !saving && interp.micSupported
  useEffect(
    () =>
      registerInterpreterControl({
        active,
        canStart,
        start: () => void begin(),
        end: () => end(),
      }),
    [active, canStart, begin, end],
  )

  const micFailed = interp.micState === "denied" || interp.micState === "unsupported" || interp.micState === "error" || interp.micState === "noAudio"
  const deviceAudio = useDeviceAudioChosen()

  const orbState: VoiceOrbState = interp.phase === "listening" && interp.translating ? "thinking" : interp.phase
  const statusText =
    interp.phase === "error"
      ? micFailed
        ? t(`interpreter.mic.${interp.micState}`)
        : t("interpreter.sttUnavailable")
      : interp.phase === "idle"
        ? saving
          ? t("interpreter.session.saving")
          : interp.pausedIdle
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
        <p className="text-sm font-medium max-md:text-2xl max-md:font-semibold">{t("interpreter.emptyTitle")}</p>
        <p className="text-xs text-muted-foreground max-md:text-base max-md:text-balance">
          {t(
            deaf
              ? isMobile
                ? "interpreter.emptyBodyDeafShort"
                : "interpreter.emptyBodyDeaf"
              : isMobile
                ? "interpreter.emptyBodyShort"
                : "interpreter.emptyBody",
          )}
        </p>
      </div>
    </div>
  )

  const languages = setup ? (deaf ? [setup.doctorLanguage] : [setup.doctorLanguage, setup.patientLanguage ?? ""].filter(Boolean)) : []

  const conversation = (
    // Phones: room at the bottom for the tab bar's raised button, which starts the interpreter here.
    <div className={cn("flex flex-col gap-3 p-4 pb-6 md:p-6 md:pb-3", deaf ? "min-h-0 min-w-0 flex-1" : "h-full")}>
      {/* Offline mode: the clinic's speech box stands in for the online services (Settings → Offline mode). */}
      <OfflineStatus languages={languages} className="self-start" />
      {/* Offline: draft the report and prescription on the clinic box's model (Samvad's server can't be reached). */}
      <OfflineDrafts turns={turns} disabled={active} patientLanguage={deaf ? undefined : (setup?.patientLanguage ?? undefined)} />

      <section aria-label={t("interpreter.emptyTitle")} className="flex min-h-0 flex-1 flex-col">
        <InterpreterChat turns={turns} speakingId={interp.speakingId} empty={empty} onReplay={interp.replay} onRetry={interp.retry} />
      </section>

      <footer className="-mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* Recording indicator: orb-ui bars, live while the session runs. */}
          {active && <LiveBars level={interp.level} state={orbState} label={statusText} />}
          <div className="flex min-w-0 flex-col">
            {/* Nothing to say while idle; the round button speaks for itself. Phones show no
                status or hint (still announced to screen readers), except when something went wrong. */}
            {(interp.phase !== "idle" || interp.pausedIdle || saving) && (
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
          <MicControl active={active} deviceAudio={deviceAudio} startDisabled={!canStart} onStart={() => void begin()} onEnd={end} />
        )}
        <div className="flex items-center justify-end gap-2">
          {active && <VoiceSessionChips state={orbState} startedAt={startedAt} className="max-sm:hidden" />}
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

  // A deaf patient: who has the turn on top, then the conversation, the signing avatar (the doctor's
  // words) and the patient's camera (their signs). Smaller screens show only the active side's panel,
  // above the conversation.
  const patientSide = side === "patient"
  const page = deaf ? (
    <div className="flex h-full flex-col">
      <Tabs
        value={side}
        onValueChange={(value) => void (value === "patient" ? toPatient() : toDoctor())}
        className="mx-4 mt-4 self-center md:mx-6 md:mt-6"
      >
        <TabsList aria-label={t("interpreter.signCamera.turn")}>
          <TabsTab value="doctor" className="px-6">
            {t("interpreter.doctor")}
          </TabsTab>
          <TabsTab value="patient" className="px-6" disabled={saving || (!active && !canStart)}>
            {t("interpreter.patient")}
          </TabsTab>
        </TabsList>
      </Tabs>
      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-3">
        <Suspense fallback={<Skeleton className={cn(SIDE_PANEL, patientSide && "max-lg:hidden")} />}>
          <SignAvatarPanel turns={turns} className={cn(SIDE_PANEL, "lg:order-2", patientSide && "max-lg:hidden")} />
        </Suspense>
        <SignCameraPanel sign={sign} className={cn(SIDE_PANEL, "lg:order-3", !patientSide && "max-lg:hidden")} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:order-1">{conversation}</div>
      </div>
    </div>
  ) : (
    conversation
  )

  const dialog = (
    <>
      <SessionSetupDialog key={askCount} open={asking} initial={setup} onDone={onSetupDone} onCancel={onSetupCancel} />
      <Dialog open={leavingTo !== null} onOpenChange={(open) => !open && !leavingBusy && setLeavingTo(null)}>
        <DialogContent showCloseButton={false} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("interpreter.leave.title")}</DialogTitle>
            <DialogDescription>{t("interpreter.leave.description", { name: setup?.patient.full_name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" className="text-danger hover:text-danger" onClick={discardAndLeave} disabled={leavingBusy}>
              {t("interpreter.leave.discard")}
            </Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="outline" onClick={() => setLeavingTo(null)} disabled={leavingBusy}>
                {t("interpreter.leave.stay")}
              </Button>
              <Button onClick={() => void saveAndLeave()} disabled={leavingBusy} autoFocus>
                {leavingBusy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                {t("interpreter.leave.save")}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )

  // Phone: the Voice Glow rises from the bottom edge while the microphone is live.
  if (isMobile) {
    return (
      <>
        <VoiceBeam type="mobile" stream={stream} theme={theme === "system" ? "auto" : theme} className="h-full">
          {page}
        </VoiceBeam>
        {dialog}
      </>
    )
  }
  return (
    <>
      {page}
      {dialog}
    </>
  )
}
