import { ChevronRight, Pause, Play, TriangleAlert } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import { BookingRequests } from "./booking-requests"
import { callLength, CHAT_LEFT, CHAT_RIGHT } from "./call-meta"
import { getCall, listCalls, type VoiceCall, type VoiceCallDetail } from "./voice-api"

const SHOWN = 5
/** Calls that never reached the patient: folded away until staff ask for them. */
const NOT_PLACED = new Set(["planned", "blocked", "dry_run"])

/** The one thing staff need from a call: what came of it, or else where it stands. */
function resultText(c: VoiceCall, t: (key: string) => string) {
  return c.outcome ? t(`voice.outcome.${c.outcome}`) : t(`voice.status.${c.status}`)
}

function resultTone(c: VoiceCall) {
  if (c.status === "failed") return "text-danger"
  if (c.status === "blocked") return "text-caution"
  if (c.outcome) return "text-foreground"
  return "text-muted-foreground"
}

/**
 * Every automated call to this patient, newest first: what it was, when, and what came of it,
 * with a play button for the recording. A row opens the call: recording, outcome and transcript,
 * with the transcript as a chat.
 */
export function PatientCallHistory({ patientId, refreshKey = 0 }: { patientId: string; refreshKey?: number }) {
  const { t, i18n } = useTranslation()
  const [calls, setCalls] = useState<VoiceCall[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  // One player for the list, so starting a call's recording stops the one playing before it.
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [goneIds, setGoneIds] = useState<ReadonlySet<string>>(new Set())

  const stopPlaying = () => {
    audio.current?.pause()
    setPlayingId(null)
  }

  const togglePlay = (call: VoiceCall) => {
    if (!call.recordingUrl) return
    if (playingId === call.id) return stopPlaying()
    audio.current?.pause()
    const player = new Audio(call.recordingUrl)
    audio.current = player
    player.onended = () => setPlayingId((id) => (id === call.id ? null : id))
    player.onerror = () => {
      setGoneIds((ids) => new Set(ids).add(call.id))
      setPlayingId((id) => (id === call.id ? null : id))
    }
    setPlayingId(call.id)
    player.play().catch((err: unknown) => {
      // A pause before playback starts rejects with AbortError: not a missing recording.
      if (err instanceof DOMException && err.name === "AbortError") return
      player.onerror?.(new Event("error"))
    })
  }

  // Leaving the page stops the recording.
  useEffect(() => () => audio.current?.pause(), [])

  useEffect(() => {
    const controller = new AbortController()
    listCalls({ patientId, limit: 200 }, controller.signal)
      .then((rows) => setCalls([...rows].sort((a, b) => +new Date(b.dialedAt ?? b.createdAt) - +new Date(a.dialedAt ?? a.createdAt))))
      .catch(() => !controller.signal.aborted && setFailed(true))
    return () => controller.abort()
  }, [patientId, refreshKey])

  const [thisYear] = useState(() => new Date().getFullYear())
  const when = (iso: string, full = false) => {
    const d = new Date(iso)
    return d.toLocaleString(i18n.language, {
      day: "numeric",
      month: "short",
      year: full || d.getFullYear() !== thisYear ? "numeric" : undefined,
      hour: "numeric",
      minute: "2-digit",
    })
  }

  const placed = calls?.filter((c) => !NOT_PLACED.has(c.status)) ?? []
  const visible = calls && (showAll ? calls : placed.slice(0, SHOWN))
  const hidden = calls && visible ? calls.length - visible.length : 0

  return (
    <section className="flex flex-col gap-3" aria-labelledby="patient-call-history">
      <h2 id="patient-call-history" className="text-sm font-semibold">
        {t("voice.history.title")}
      </h2>

      {/* Times the patient picked on booking calls, waiting for staff to confirm. Hidden when none. */}
      <BookingRequests patientId={patientId} refreshKey={refreshKey} />

      {failed ? (
        <p className="text-sm text-muted-foreground">{t("voice.history.loadError")}</p>
      ) : !visible ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : (
        <>
          {visible.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              {calls.length === 0 ? t("voice.history.empty") : t("voice.history.nonePlaced")}
            </p>
          ) : (
          <ul className="divide-y overflow-hidden rounded-lg border bg-background">
            {visible.map((c) => {
              const purpose = t(`voice.purpose.${c.purpose}`)
              const at = when(c.dialedAt ?? c.createdAt)
              const playable = !!c.recordingUrl && !goneIds.has(c.id)
              const playing = playingId === c.id
              return (
                <li key={c.id} className="flex items-center gap-1 pe-1">
                  <button
                    type="button"
                    onClick={() => {
                      // The call panel has its own player; two recordings at once would talk over each other.
                      stopPlaying()
                      setOpenId(c.id)
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-start outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">{purpose}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {at}
                        {c.durationSeconds ? ` · ${callLength(c.durationSeconds)}` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5 text-end">
                      <span className={cn("text-sm", resultTone(c))}>{resultText(c, t)}</span>
                      {c.needsReview && <span className="text-xs text-caution">{t("voice.calls.needsReview")}</span>}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                  </button>
                  {playable ? (
                    <Button
                      type="button"
                      variant={playing ? "secondary" : "ghost"}
                      size="icon-sm"
                      onClick={() => togglePlay(c)}
                      aria-pressed={playing}
                      aria-label={`${playing ? t("voice.history.pauseRecording") : t("voice.history.playRecording")}: ${purpose}, ${at}`}
                    >
                      {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                    </Button>
                  ) : (
                    // Keeps the rows lined up when a call has nothing to play.
                    <span className="size-7 shrink-0" aria-hidden="true" />
                  )}
                </li>
              )
            })}
          </ul>
          )}
          {(showAll || hidden > 0) && (
            <Button type="button" variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={() => setShowAll((v) => !v)}>
              {showAll ? t("voice.history.showFewer") : t("voice.history.showAll", { count: calls.length })}
            </Button>
          )}
        </>
      )}

      <Sheet open={!!openId} onOpenChange={(open) => !open && setOpenId(null)}>
        <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          {openId && <CallDetail key={openId} callId={openId} when={(iso) => when(iso, true)} />}
        </SheetContent>
      </Sheet>
    </section>
  )
}

function CallDetail({ callId, when }: { callId: string; when: (iso: string) => string }) {
  const { t } = useTranslation()
  const [call, setCall] = useState<VoiceCallDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const [audioGone, setAudioGone] = useState(false)

  useEffect(() => {
    // A new call remounts this panel (key), so its state always starts empty.
    const controller = new AbortController()
    getCall(callId, controller.signal)
      .then(setCall)
      .catch(() => !controller.signal.aborted && setFailed(true))
    return () => controller.abort()
  }, [callId])

  if (failed || !call) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>{t("voice.history.detailTitle")}</SheetTitle>
          <SheetDescription className="sr-only">{t("voice.history.detailTitle")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-4">
          {failed ? (
            <p role="alert" className="text-sm text-muted-foreground">{t("voice.history.detailError")}</p>
          ) : (
            <>
              <Skeleton className="h-9 w-full rounded-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-32 w-full" />
            </>
          )}
        </div>
      </>
    )
  }

  const lang = getLanguage(call.language)
  const problem = call.blockedReason ?? call.error

  return (
    <>
      <SheetHeader className="pe-12">
        <SheetTitle>{t(`voice.purpose.${call.purpose}`)}</SheetTitle>
        <SheetDescription className="tabular-nums">
          {[when(call.dialedAt ?? call.createdAt), call.durationSeconds ? callLength(call.durationSeconds) : null, t(`voice.status.${call.status}`)]
            .filter(Boolean)
            .join(" · ")}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-5 px-4 pb-6">
        {call.offScriptQuote && (
          <p role="alert" className="flex gap-2 rounded-md border border-danger/40 px-3 py-2 text-xs text-danger">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {t("voice.calls.offScript")}: <q lang={call.language}>{call.offScriptQuote}</q>
            </span>
          </p>
        )}

        {call.recordingUrl && !audioGone && (
          <audio
            controls
            preload="none"
            src={call.recordingUrl}
            onError={() => setAudioGone(true)}
            className="h-9 w-full"
            aria-label={t("voice.history.recording")}
          />
        )}
        {call.recordingUrl && audioGone && <p className="text-sm text-muted-foreground">{t("voice.history.recordingGone")}</p>}

        {/* What came of it: the outcome, and whether anyone has checked it. */}
        {(call.outcome || problem) && (
          <div className="flex flex-col gap-1.5 rounded-lg bg-muted/50 p-3">
            {call.outcome && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-medium">{t(`voice.outcome.${call.outcome}`)}</span>
                {call.reviewedAt ? (
                  <span className="text-xs text-muted-foreground">{t("voice.history.reviewedOn", { when: when(call.reviewedAt) })}</span>
                ) : call.needsReview ? (
                  <Badge variant="outline" className="border-caution/40 bg-caution-soft text-caution">
                    {t("voice.calls.needsReview")}
                  </Badge>
                ) : null}
              </div>
            )}
            {call.outcomeNote && <p className="text-sm">{call.outcomeNote}</p>}
            {problem && <p className={cn("text-sm", call.error ? "text-danger" : "text-caution")}>{problem}</p>}
          </div>
        )}

        {/* Transcript, word for word */}
        {call.transcript.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t("voice.history.transcript")}</h3>
            <ol className="flex flex-col gap-2">
              {call.transcript.map((line, i) => {
                const isPatient = line.who === "patient"
                return (
                  <li key={i} className={cn("max-w-[85%]", isPatient ? "self-end" : "self-start")}>
                    <span className="sr-only">{isPatient ? t("patientDetail.patient") : t("voice.history.agentShort")}: </span>
                    <p
                      lang={call.language}
                      dir={lang.dir}
                      className={cn("rounded-2xl px-3 py-2 text-sm break-words", isPatient ? CHAT_RIGHT : CHAT_LEFT)}
                    >
                      {line.text}
                    </p>
                  </li>
                )
              })}
            </ol>
          </section>
        ) : null}

      </div>
    </>
  )
}

