import { CalendarClock, Check } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { SkeletonList } from "@/components/loading-skeletons"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { patientCode } from "@/features/patients/patients-api"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

import { listFollowUps, reviewCall, type ReviewOutcome, type VoiceCall } from "./voice-api"

// What staff can correct a follow-up answer to.
const CORRECTIONS: ReviewOutcome[] = ["confirmed", "wants_reschedule", "unclear"]

/**
 * Follow-up visit calls, one row per visit: when it is, what the patient answered, and whether
 * anyone has checked that answer. An answer read from the transcript by the assistant stays
 * "unverified" until staff confirm or correct it.
 */
export function FollowUpList({ refreshKey }: { refreshKey: number }) {
  const { t, i18n } = useTranslation()
  const [rows, setRows] = useState<VoiceCall[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listFollowUps(controller.signal)
      .then(setRows)
      .catch(() => !controller.signal.aborted && setRows([]))
    return () => controller.abort()
  }, [refreshKey])

  const visit = (c: VoiceCall) => {
    if (!c.followUpDate) return "—"
    const day = new Date(`${c.followUpDate}T00:00:00`).toLocaleDateString(i18n.language, { weekday: "short", day: "numeric", month: "short" })
    return c.followUpTime ? `${day}, ${c.followUpTime}` : day
  }

  const review = async (c: VoiceCall, outcome?: ReviewOutcome) => {
    setBusy(c.id)
    try {
      const saved = await reviewCall(c.id, outcome)
      setRows((list) => list && list.map((r) => (r.id === saved.id ? saved : r)))
    } catch (err) {
      toast.error(t("voice.followUps.saveError", { message: (err as Error).message }))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <h2 className="text-sm font-semibold">{t("voice.followUps.title")}</h2>
        <p className="max-w-3xl text-xs text-muted-foreground">{t("voice.followUps.hint")}</p>
      </div>
      {!rows ? (
        <SkeletonList rows={3} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("voice.followUps.empty")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("voice.followUps.col.visit")}</TableHead>
              <TableHead>{t("voice.followUps.col.patient")}</TableHead>
              <TableHead>{t("voice.followUps.col.call")}</TableHead>
              <TableHead>{t("voice.followUps.col.answer")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((c) => {
              const unverified = c.outcomeSource === "claude" && !c.reviewedAt
              const answered = c.status === "completed"
              return (
                <TableRow key={c.id} className="align-top">
                  <TableCell className="whitespace-nowrap">
                    <span className="tabular-nums">{visit(c)}</span>
                    {!c.followUpTime && <span className="block text-xs text-muted-foreground">{t("voice.followUps.notBooked")}</span>}
                    {c.doctorName && <span className="block text-xs text-muted-foreground">{c.doctorName}</span>}
                  </TableCell>
                  <TableCell>
                    {c.patientId ? (
                      <Link to={`/patients/${c.patientId}`} className="hover:underline">
                        {c.patientName ?? "—"}
                        {c.patientNumber != null && (
                          <span className="ms-1.5 font-mono text-xs text-muted-foreground">{patientCode(c.patientNumber)}</span>
                        )}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    {t(`voice.status.${c.status}`)}
                    {c.blockedReason && <span className="block max-w-56 whitespace-normal text-caution">{c.blockedReason}</span>}
                  </TableCell>
                  <TableCell className="max-w-md text-xs whitespace-normal">
                    {!answered ? (
                      <span className="text-muted-foreground">—</span>
                    ) : !c.outcome ? (
                      <span className="text-muted-foreground">{t("voice.followUps.notRead")}</span>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{t(`voice.outcome.${c.outcome}`)}</span>
                        <span className={cn(unverified ? "text-caution" : "text-muted-foreground")}>
                          {c.reviewedAt
                            ? t("voice.followUps.checked")
                            : c.outcomeSource === "claude"
                              ? t("voice.followUps.readByAssistant", { percent: Math.round((c.outcomeConfidence ?? 0) * 100) })
                              : c.outcomeSource === "vyora"
                                ? t("voice.followUps.fromVyora")
                                : null}
                        </span>
                        {c.outcomeEvidence && (
                          <p className="text-muted-foreground">
                            {t("voice.followUps.patientSaid")}: <q lang={c.language}>{c.outcomeEvidence}</q>
                            {c.outcomeNote && <span className="block">{c.outcomeNote}</span>}
                          </p>
                        )}
                        {!c.reviewedAt && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button size="xs" variant="outline" disabled={busy === c.id} onClick={() => void review(c)}>
                              <Check />
                              {t("voice.followUps.markChecked")}
                            </Button>
                            <span className="text-muted-foreground">{t("voice.followUps.correctTo")}</span>
                            {CORRECTIONS.filter((o) => o !== c.outcome).map((o) => (
                              <Button key={o} size="xs" variant="ghost" disabled={busy === c.id} onClick={() => void review(c, o)}>
                                {t(`voice.outcome.${o}`)}
                              </Button>
                            ))}
                          </div>
                        )}
                        {c.outcome === "wants_reschedule" && (
                          <div className="flex flex-col items-start gap-0.5">
                            <Button size="xs" disabled>
                              <CalendarClock />
                              {t("voice.followUps.book")}
                            </Button>
                            <span className="text-muted-foreground">{t("voice.followUps.bookSoon")}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
