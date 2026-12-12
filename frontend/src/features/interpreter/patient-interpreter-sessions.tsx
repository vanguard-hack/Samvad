import { ChevronRight, FileDown, LoaderCircle, RotateCw, Sparkles } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { useAuth } from "@/auth/auth-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { callLength } from "@/features/voice/call-meta"
import { getLanguage } from "@/i18n/languages"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { downloadSessionPdf, listSessions, requestSummary, sessionAudioUrl, summarySections, type InterpreterSession } from "./sessions-api"

/** While a summary is being written the list checks again this often… */
const POLL_MS = 5000
/** …for this long after the session ended; a summary still pending after that was lost on the way. */
const PENDING_MAX_MS = 3 * 60_000

const seconds = (s: InterpreterSession) => Math.max(0, Math.round((+new Date(s.ended_at) - +new Date(s.started_at)) / 1000))
const stillWriting = (s: InterpreterSession) => s.summary_status === "pending" && Date.now() - +new Date(s.ended_at) < PENDING_MAX_MS

/**
 * Every Interpreter session saved under this patient, newest first: when, with which doctor, in
 * which languages. A row opens the session: its recording, Claude's summary (marked as not checked
 * by a doctor), the whole conversation word for word, and a PDF of it.
 */
export function PatientInterpreterSessions({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation()
  const [sessions, setSessions] = useState<InterpreterSession[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback(
    (signal?: { gone: boolean }) =>
      listSessions(patientId)
        .then((rows) => {
          if (signal?.gone) return
          setSessions(rows)
          setFailed(false)
        })
        .catch(() => !signal?.gone && setFailed(true)),
    [patientId],
  )

  useEffect(() => {
    const signal = { gone: false }
    void load(signal)
    return () => {
      signal.gone = true
    }
  }, [load])

  // A summary on its way: check again until it is written.
  const writing = !!sessions?.some(stillWriting)
  useEffect(() => {
    if (!writing) return
    const signal = { gone: false }
    const timer = window.setInterval(() => void load(signal), POLL_MS)
    return () => {
      signal.gone = true
      window.clearInterval(timer)
    }
  }, [writing, load])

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
  const languages = (s: InterpreterSession) =>
    [getLanguage(s.doctor_language).englishName, s.deaf ? t("interpreter.avatar.title") : getLanguage(s.patient_language ?? "").englishName].join(
      " ↔ ",
    )

  const open = sessions?.find((s) => s.id === openId) ?? null

  return (
    <section className="flex flex-col gap-3" aria-labelledby="patient-interpreter-sessions">
      <h2 id="patient-interpreter-sessions" className="text-sm font-semibold">
        {t("patientSessions.title")}
      </h2>

      {failed && !sessions ? (
        <p className="text-sm text-muted-foreground">{t("patientSessions.loadError")}</p>
      ) : !sessions ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("patientSessions.empty")}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-lg border bg-background">
          {sessions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => setOpenId(s.id)}
                className="flex w-full min-w-0 items-center gap-3 px-4 py-2.5 text-start outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{s.doctor_name}</span>
                  <span className="truncate text-xs text-muted-foreground tabular-nums">
                    {when(s.started_at)} · {callLength(seconds(s))} · {languages(s)}
                  </span>
                </span>
                <SummaryState session={s} />
                <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {open && (
            <SessionDetail
              key={open.id}
              session={open}
              when={(iso) => when(iso, true)}
              languages={languages(open)}
              onSummaryRequested={() => void load()}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  )
}

function SummaryState({ session }: { session: InterpreterSession }) {
  const { t } = useTranslation()
  if (stillWriting(session)) {
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
        {t("patientSessions.status.pending")}
      </span>
    )
  }
  if (session.summary_status === "ready") {
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <Sparkles className="size-3" aria-hidden="true" />
        {t("patientSessions.status.ready")}
      </span>
    )
  }
  return <span className="shrink-0 text-xs text-muted-foreground">{t("patientSessions.status.none")}</span>
}

function SessionDetail({
  session: s,
  when,
  languages,
  onSummaryRequested,
}: {
  session: InterpreterSession
  when: (iso: string) => string
  languages: string
  onSummaryRequested: () => void
}) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [audioGone, setAudioGone] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    if (!s.audio_path) return
    let gone = false
    sessionAudioUrl(s.audio_path)
      .then((url) => !gone && setAudioUrl(url))
      .catch(() => !gone && setAudioGone(true))
    return () => {
      gone = true
    }
  }, [s.audio_path])

  const exportPdf = async () => {
    setExporting(true)
    try {
      await downloadSessionPdf(s.id)
    } catch {
      toast.error(t("patientSessions.exportFailed"))
    } finally {
      setExporting(false)
    }
  }

  // Only whoever recorded the session can have its summary written again (the row is theirs).
  const mine = !!user && s.recorded_by === user.id
  const writing = stillWriting(s) || asking
  const canRetry = mine && !writing && s.summary_status !== "ready" && s.turns.length > 0
  const writeAgain = async () => {
    setAsking(true)
    try {
      await requestSummary(s.id)
    } catch {
      toast.error(t("patientSessions.summaryFailed"))
    } finally {
      setAsking(false)
      onSummaryRequested()
    }
  }

  const sections = s.summary ? summarySections(s.summary) : []

  return (
    <>
      <SheetHeader className="pe-12">
        <SheetTitle>{t("patientSessions.detailTitle")}</SheetTitle>
        <SheetDescription className="tabular-nums">
          {[when(s.started_at), callLength(seconds(s)), s.doctor_name, languages].join(" · ")}
        </SheetDescription>
        <div className="pt-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void exportPdf()} disabled={exporting}>
            {exporting ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <FileDown aria-hidden="true" />}
            {t("patientSessions.exportPdf")}
          </Button>
        </div>
      </SheetHeader>

      <div className="flex flex-col gap-5 px-4 pb-6">
        {s.audio_path &&
          (audioGone ? (
            <p className="text-sm text-muted-foreground">{t("patientSessions.recordingGone")}</p>
          ) : audioUrl ? (
            <audio
              controls
              preload="metadata"
              src={audioUrl}
              onError={() => setAudioGone(true)}
              className="h-9 w-full"
              aria-label={t("patientSessions.recording")}
            />
          ) : (
            <Skeleton className="h-9 w-full rounded-full" />
          ))}

        {/* Claude's summary: what was said, sorted. Never checked by a doctor (Critical Rule 1). */}
        <section className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3" aria-labelledby="session-summary">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="session-summary" className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="size-3.5" aria-hidden="true" />
              {t("patientSessions.summary")}
            </h3>
            <Badge variant="outline" className="border-caution/40 bg-caution-soft font-normal text-caution">
              {t("patientSessions.notChecked")}
            </Badge>
          </div>
          {writing ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              {t("patientSessions.summaryPending")}
            </p>
          ) : sections.length > 0 ? (
            <div className="flex flex-col gap-3">
              {sections.map((sec) => (
                <div key={sec.heading} className="flex flex-col gap-0.5">
                  <h4 className="text-xs font-medium text-muted-foreground">{sec.heading}</h4>
                  {sec.lines.length === 1 ? (
                    <p className="text-sm">{sec.lines[0]}</p>
                  ) : (
                    <ul className="list-disc space-y-0.5 ps-5 text-sm">
                      {sec.lines.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {s.summary_status === "none" || s.turns.length === 0 ? t("patientSessions.summaryNone") : t("patientSessions.summaryFailed")}
            </p>
          )}
          {canRetry && (
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => void writeAgain()}>
              <RotateCw aria-hidden="true" />
              {t("patientSessions.retrySummary")}
            </Button>
          )}
        </section>

        {/* The conversation, word for word as heard (Critical Rule 6), each with its translation. */}
        <section className="flex flex-col gap-2" aria-labelledby="session-conversation">
          <h3 id="session-conversation" className="text-sm font-semibold">
            {t("patientSessions.conversation")}
          </h3>
          {s.turns.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("patientSessions.noTurns")}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {s.turns.map((turn, i) => {
                const isPatient = turn.speaker === "patient"
                const heard = getLanguage(turn.language)
                const into = getLanguage(turn.target)
                return (
                  <li key={i} className={cn("flex max-w-[85%] flex-col gap-1", isPatient && "items-end self-end")}>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{isPatient ? t("interpreter.patient") : t("interpreter.doctor")}</span>
                      <span>{heard.englishName}</span>
                      {!turn.sure && <span className="text-caution">{t("interpreter.checkSpeaker")}</span>}
                    </span>
                    <div
                      className={cn(
                        "rounded-2xl px-3 py-2 text-sm break-words",
                        isPatient ? "rounded-ee-sm bg-primary/10" : "rounded-es-sm bg-muted",
                      )}
                    >
                      <p lang={turn.language} dir={heard.dir}>
                        {turn.text}
                      </p>
                      {turn.translation && (
                        <p lang={turn.target} dir={into.dir} className="mt-1 border-t border-foreground/10 pt-1 text-muted-foreground">
                          {turn.translation}
                          {turn.engine === "sarvam" && <span className="ms-1.5 text-xs text-caution">({t("interpreter.basic")})</span>}
                        </p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
          {s.deaf && <p className="text-xs text-muted-foreground">{t("patientSessions.deafNote")}</p>}
        </section>
      </div>
    </>
  )
}
