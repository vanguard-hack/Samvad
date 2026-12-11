import { Pause, PhoneCall, Play, TriangleAlert, UserRound } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { LogoMark } from "@/components/brand/logo"
import { DataTable, type DataTableColumn } from "@/components/data-table/data-table"
import { useDataTableLabels } from "@/components/data-table/use-data-table-labels"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import { BookingRequests } from "./booking-requests"
import { CALL_STATUS_STYLE, callLength } from "./call-meta"
import { getCall, listCalls, type VoiceCall, type VoiceCallDetail } from "./voice-api"

/**
 * Every automated call to this patient, newest first. Each call with a recording has a play
 * button for the whole conversation, right in its row; a row opens the call in full: the
 * recording (Vyora keeps it up to 60 days), the transcript word for word, and everything stored.
 */
export function PatientCallHistory({ patientId, refreshKey = 0 }: { patientId: string; refreshKey?: number }) {
  const { t, i18n } = useTranslation()
  const labels = useDataTableLabels()
  const [calls, setCalls] = useState<VoiceCall[] | null>(null)
  const [failed, setFailed] = useState(false)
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
      .then(setCalls)
      .catch(() => !controller.signal.aborted && setFailed(true))
    return () => controller.abort()
  }, [patientId, refreshKey])

  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })

  const columns = useMemo<DataTableColumn<VoiceCall>[]>(
    () => [
      {
        id: "when",
        header: t("voice.history.col.when"),
        value: (c) => new Date(c.dialedAt ?? c.createdAt),
        cell: (c) => <span className="whitespace-nowrap tabular-nums">{when(c.dialedAt ?? c.createdAt)}</span>,
        sortable: true,
      },
      { id: "purpose", header: t("voice.history.col.type"), value: (c) => t(`voice.purpose.${c.purpose}`) },
      {
        id: "status",
        header: t("voice.history.col.status"),
        value: (c) => t(`voice.status.${c.status}`),
        cell: (c) => (
          <span className="flex flex-wrap gap-1">
            <Badge variant="outline" className={CALL_STATUS_STYLE[c.status]}>
              {t(`voice.status.${c.status}`)}
            </Badge>
            {c.needsReview && (
              <Badge variant="outline" className="border-caution/40 bg-caution-soft text-caution">
                {t("voice.calls.needsReview")}
              </Badge>
            )}
          </span>
        ),
      },
      {
        id: "result",
        header: t("voice.history.col.result"),
        hideBelow: "md",
        value: (c) => (c.outcome ? t(`voice.outcome.${c.outcome}`) : (c.blockedReason ?? c.error ?? "—")),
        className: "max-w-xs truncate",
      },
      { id: "length", header: t("voice.history.col.length"), numeric: true, value: (c) => c.durationSeconds ?? 0, cell: (c) => callLength(c.durationSeconds) },
      {
        id: "recording",
        header: t("voice.history.col.recording"),
        value: (c) => (c.recordingUrl && !goneIds.has(c.id) ? 1 : 0),
        cell: (c) => {
          if (!c.recordingUrl) return <span className="text-muted-foreground">—</span>
          if (goneIds.has(c.id)) return <span className="text-xs whitespace-nowrap text-muted-foreground">{t("voice.history.recordingExpired")}</span>
          const playing = playingId === c.id
          const label = playing ? t("voice.history.pauseRecording") : t("voice.history.playRecording")
          return (
            <Button
              type="button"
              variant={playing ? "secondary" : "outline"}
              size="sm"
              onClick={() => togglePlay(c)}
              aria-pressed={playing}
              aria-label={`${label}: ${t(`voice.purpose.${c.purpose}`)}, ${when(c.dialedAt ?? c.createdAt)}`}
            >
              {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              {playing ? t("voice.history.pause") : t("voice.history.listen")}
            </Button>
          )
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, i18n.language, playingId, goneIds],
  )

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-background p-4" aria-labelledby="patient-call-history">
      <div className="flex items-center gap-2">
        <PhoneCall className="size-4 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="patient-call-history" className="text-sm font-semibold">
            {t("voice.history.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("voice.history.hint")}</p>
        </div>
      </div>
      {/* Times the patient picked on booking calls, waiting for staff to confirm. Hidden when none. */}
      <BookingRequests patientId={patientId} refreshKey={refreshKey} />
      {failed ? (
        <p className="text-sm text-muted-foreground">{t("voice.history.loadError")}</p>
      ) : (
        <DataTable
          data={calls ?? []}
          columns={columns}
          rowId={(c) => c.id}
          rowLabel={(c) => `${t(`voice.purpose.${c.purpose}`)}, ${when(c.dialedAt ?? c.createdAt)}`}
          caption={t("voice.history.title")}
          defaultSort={{ columnId: "when", direction: "desc" }}
          loading={!calls}
          skeletonRows={3}
          pageSize={10}
          labels={{ ...labels, empty: t("voice.history.empty"), emptyHint: t("voice.history.emptyHint") }}
          onRowClick={(c) => {
            // The details panel has its own player; two recordings at once would talk over each other.
            stopPlaying()
            setOpenId(c.id)
          }}
        />
      )}

      <Sheet open={!!openId} onOpenChange={(open) => !open && setOpenId(null)}>
        <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {openId && <CallDetail key={openId} callId={openId} when={when} />}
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
          <SheetDescription className="sr-only">{t("voice.history.hint")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-4">
          {failed ? (
            <p role="alert" className="text-sm text-muted-foreground">{t("voice.history.detailError")}</p>
          ) : (
            <>
              <Skeleton className="h-9 w-full rounded-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-32 w-full" />
            </>
          )}
        </div>
      </>
    )
  }

  const lang = getLanguage(call.language)
  const dryRun = call.mode === "dry_run"
  const unverifiedOutcome = call.outcomeSource !== "staff" && !call.reviewedAt

  return (
    <>
      <SheetHeader className="pe-12">
        <SheetTitle>{t(`voice.purpose.${call.purpose}`)}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-1.5">
          <span className="tabular-nums">{when(call.dialedAt ?? call.createdAt)}</span>
          <Badge variant="outline" className={CALL_STATUS_STYLE[call.status]}>
            {t(`voice.status.${call.status}`)}
          </Badge>
          {dryRun && <Badge variant="outline">{t("voice.history.dryRun")}</Badge>}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col divide-y px-4 pb-6">
        {/* Recording */}
        <Block title={t("voice.history.recording")}>
          {call.recordingUrl && !audioGone ? (
            <audio
              controls
              preload="none"
              src={call.recordingUrl}
              onError={() => setAudioGone(true)}
              className="h-9 w-full"
              aria-label={t("voice.history.recording")}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {audioGone ? t("voice.history.recordingGone") : dryRun ? t("voice.history.noRecordingDryRun") : t("voice.history.noRecording")}
            </p>
          )}
        </Block>

        {call.offScriptQuote && (
          <p role="alert" className="my-3 flex gap-2 rounded-sm border border-danger/40 px-3 py-2 text-xs text-danger">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {t("voice.calls.offScript")}: <q lang={call.language}>{call.offScriptQuote}</q>
            </span>
          </p>
        )}

        {/* Transcript, word for word */}
        <Block title={t("voice.history.transcript")} hint={t("voice.calls.unverified")}>
          {call.transcript.length === 0 ? (
            <p className="text-sm text-muted-foreground">{dryRun ? t("voice.history.noTranscriptDryRun") : t("voice.history.noTranscript")}</p>
          ) : (
            <ol className="flex flex-col gap-1.5">
              {call.transcript.map((line, i) => {
                const isPatient = line.who === "patient"
                return (
                  <li key={i} className={cn("flex flex-col gap-1 rounded-md p-2.5", isPatient ? "bg-primary/5" : "bg-muted/50")}>
                    <span className="flex items-center gap-1.5 text-xs font-medium">
                      {isPatient ? <UserRound className="size-3.5 text-primary" aria-hidden="true" /> : <LogoMark className="size-3.5" />}
                      {isPatient ? t("patientDetail.patient") : t("voice.history.agent")}
                    </span>
                    <p lang={call.language} dir={lang.dir} className="text-sm break-words">
                      {line.text}
                    </p>
                  </li>
                )
              })}
            </ol>
          )}
        </Block>

        {call.message && (
          <Block title={t("voice.calls.whatItSaid")}>
            <p lang={call.language} dir={lang.dir} className="text-sm break-words">
              {call.message}
            </p>
          </Block>
        )}

        {/* What the call came to */}
        <Block title={t("voice.history.result")}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <Item label={t("voice.history.outcome")}>
              {call.outcome ? t(`voice.outcome.${call.outcome}`) : "—"}
              {call.outcome && unverifiedOutcome && <span className="block text-xs text-caution">{t("voice.history.unverified")}</span>}
            </Item>
            <Item label={t("voice.history.readBy")}>
              {call.outcomeSource ? t(`voice.history.source.${call.outcomeSource}`) : "—"}
              {call.outcomeConfidence != null && <span className="text-muted-foreground"> · {Math.round(call.outcomeConfidence * 100)}%</span>}
            </Item>
            {call.outcomeEvidence && (
              <Item label={t("voice.history.evidence")} wide>
                <q lang={call.language} dir={lang.dir}>{call.outcomeEvidence}</q>
              </Item>
            )}
            {call.outcomeNote && <Item label={t("voice.history.note")} wide>{call.outcomeNote}</Item>}
            <Item label={t("voice.history.review")}>
              {call.reviewedAt ? t("voice.history.reviewedOn", { when: when(call.reviewedAt) }) : call.needsReview ? t("voice.calls.needsReview") : "—"}
            </Item>
          </dl>
        </Block>

        {(call.summary || call.classification || call.analysisFields.length > 0) && (
          <Block title={t("voice.history.analysis")} hint={t("voice.history.analysisHint")}>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              {call.summary && <Item label={t("voice.history.summary")} wide>{call.summary}</Item>}
              {call.classification && <Item label={t("voice.history.classification")}>{call.classification}</Item>}
              {call.analysisFields.map((f) => (
                <Item key={f.name} label={f.name.replace(/_/g, " ")}>
                  {f.value}
                </Item>
              ))}
            </dl>
          </Block>
        )}

        {/* Everything else stored about the call */}
        <Block title={t("voice.history.details")}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <Item label={t("voice.history.numberCalled")}>
              <span className="tabular-nums">{call.toPhoneLast4 ? `••••• •${call.toPhoneLast4}` : "—"}</span>
            </Item>
            <Item label={t("voice.history.language")}>{lang.englishName}</Item>
            <Item label={t("voice.history.mode")}>{dryRun ? t("voice.history.dryRun") : t("voice.history.live")}</Item>
            <Item label={t("voice.history.startedBy")}>{t(`voice.history.by.${call.startedBy}`)}</Item>
            <Item label={t("voice.history.planned")}>{when(call.createdAt)}</Item>
            <Item label={t("voice.history.dialled")}>{call.dialedAt ? when(call.dialedAt) : "—"}</Item>
            <Item label={t("voice.history.ended")}>{call.completedAt ? when(call.completedAt) : "—"}</Item>
            <Item label={t("voice.history.col.length")}>{callLength(call.durationSeconds)}</Item>
            <Item label={t("voice.history.credits")}>{call.billedCreditsEstimate != null ? `~${call.billedCreditsEstimate}` : "—"}</Item>
            <Item label={t("voice.history.vyoraStatus")}>{call.vyoraStatus ?? "—"}</Item>
            {(call.followUpDate || call.appointmentId) && (
              <Item label={t("voice.history.visit")}>
                {[call.followUpDate, call.followUpTime, call.doctorName, call.appointmentId].filter(Boolean).join(" · ")}
              </Item>
            )}
            {call.blockedReason && <Item label={t("voice.history.blocked")} wide>{call.blockedReason}</Item>}
            {call.error && <Item label={t("voice.history.error")} wide>{call.error}</Item>}
            <Item label={t("voice.history.vyoraCallId")}>
              <span className="font-mono text-xs break-all">{call.vyoraCallId ?? "—"}</span>
            </Item>
            <Item label={t("voice.history.vyoraAgentId")}>
              <span className="font-mono text-xs break-all">{call.vyoraAgentId ?? "—"}</span>
            </Item>
            <Item label={t("voice.history.samvadCallId")}>
              <span className="font-mono text-xs break-all">{call.id}</span>
            </Item>
            {call.updatedAt && <Item label={t("voice.history.updated")}>{when(call.updatedAt)}</Item>}
          </dl>
        </Block>
      </div>
    </>
  )
}

function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 py-4">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Item({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", wide && "sm:col-span-2")}>
      <dt className="text-xs text-muted-foreground first-letter:uppercase">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  )
}
