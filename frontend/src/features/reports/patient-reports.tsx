import { ChevronLeft, ChevronRight, FileText, History, Loader2, RefreshCw, Search, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs"
import { AppointmentDetails, Row } from "@/features/consultations/appointment-details"
import { AppointmentStatusBadge } from "@/features/consultations/columns"
import { DiscardDialog } from "@/features/consultations/discard-dialog"
import { PrescriptionEditor } from "@/features/prescriptions/prescription-editor"
import { PrescriptionStatusBadge } from "@/features/prescriptions/prescription-status-badge"
import { ReportEditor } from "@/features/reports/report-editor"
import { ReportStatusBadge } from "@/features/reports/report-status-badge"
import { errorText, getPatientHistory, getReport, type PatientAppointment, type Report } from "@/features/reports/reports-api"
import { formatShortDate, formatTimeSlot } from "@/lib/format"

const PAGE_SIZE = 10

/**
 * The patient's history: every appointment with this doctor, newest first, 10 per page, with
 * search by appointment id and a date filter. Each row shows its report's state (not
 * generated, draft, approved, frozen) and prescription; clicking it opens that appointment in a
 * dialog: its details and status, report and prescription. ?report=APT-####&tab=report (from
 * Generate report on the Consultations page) opens it directly.
 */
export function PatientReports({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation()
  const lng = i18n.language
  const [params, setParams] = useSearchParams()
  const [history, setHistory] = useState<PatientAppointment[] | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [date, setDate] = useState("")
  const [page, setPage] = useState(0)

  const loadHistory = useCallback(
    (signal?: AbortSignal) => {
      setHistoryError(null)
      getPatientHistory(patientId, signal)
        .then((rows) => !signal?.aborted && setHistory(rows))
        .catch((err) => !signal?.aborted && setHistoryError(errorText(err)))
    },
    [patientId],
  )
  useEffect(() => {
    const controller = new AbortController()
    loadHistory(controller.signal)
    return () => controller.abort()
  }, [loadHistory])

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase().replace(/^APT-?/, "")
    return (history ?? []).filter((a) => (!q || a.id.toUpperCase().includes(q)) && (!date || a.date === date))
  }, [history, query, date])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const shown = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE)
  const filtering = !!(query.trim() || date)

  // The open report lives in the URL, so a link (or a reload) reopens it.
  const openId = params.get("report")
  const opened = history?.find((a) => a.id === openId) ?? null
  const tab = ["report", "prescription"].includes(params.get("tab") ?? "") ? params.get("tab")! : "details"
  const setOpen = (id: string | null, nextTab = "details") => {
    if (id) params.set("report", id)
    else params.delete("report")
    if (id && nextTab !== "details") params.set("tab", nextTab)
    else params.delete("tab")
    setParams(params, { replace: true })
  }
  const [dirty, setDirty] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const update = (id: string, change: Partial<PatientAppointment>) =>
    setHistory((rows) => rows?.map((a) => (a.id === id ? { ...a, ...change } : a)) ?? rows)

  // Keep a row's report state in step after the report is generated, saved or approved.
  const changed = (next: Report) =>
    setHistory(
      (rows) =>
        rows?.map((a) =>
          a.id === next.appointment.id
            ? { ...a, reportStatus: next.status, reportSummary: next.chiefComplaint?.slice(0, 160) ?? null, followUpDate: next.followUpDate }
            : a,
        ) ?? rows,
    )

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-background p-4" aria-labelledby="patient-history">
      <div className="flex flex-wrap items-center gap-2">
        <History className="size-4 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="patient-history" className="text-sm font-semibold">
            {t("patientHistory.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("patientHistory.hint")}</p>
        </div>
        {history && history.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setPage(0)
                }}
                placeholder={t("patientHistory.search")}
                aria-label={t("patientHistory.search")}
                className="w-44 ps-7"
              />
            </div>
            <Input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value)
                setPage(0)
              }}
              aria-label={t("patientHistory.filterDate")}
              className="w-auto"
            />
            {filtering && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  setQuery("")
                  setDate("")
                  setPage(0)
                }}
              >
                <X />
                <span className="sr-only">{t("patientHistory.clearFilters")}</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {historyError ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-danger">
          <span className="flex-1">{t("patientHistory.error", { message: historyError })}</span>
          <Button variant="outline" size="sm" onClick={() => loadHistory()}>
            <RefreshCw />
            {t("consultations.calendar.retry")}
          </Button>
        </div>
      ) : history === null ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("patientHistory.loading")}
        </p>
      ) : history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("patientHistory.empty")}</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("patientHistory.noMatch")}</p>
      ) : (
        <>
          <ol className="flex flex-col divide-y rounded-sm border">
            {shown.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => setOpen(a.id)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="w-24 shrink-0 tabular-nums">{formatShortDate(a.date, lng)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatTimeSlot(a.start, a.end, lng)}</span>
                  <span className="font-mono text-xs">{a.id}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {a.doctor.name} · {t(`consultations.department.${a.doctor.department}`)}
                    {a.reportSummary && <span className="block truncate text-xs text-muted-foreground">{a.reportSummary}</span>}
                  </span>
                  <AppointmentStatusBadge status={a.status} />
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    {t("report.title")}:
                    <ReportState status={a.reportStatus} />
                  </span>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    {t("prescription.title")}:
                    <PrescriptionStatusBadge status={a.prescriptionStatus} />
                  </span>
                  {a.followUpDate && (
                    <span className="text-xs text-muted-foreground">
                      {t("patientHistory.followUp", { date: formatShortDate(a.followUpDate, lng) })}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
          {filtered.length > PAGE_SIZE && (
            <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {t("patientHistory.range", {
                  from: current * PAGE_SIZE + 1,
                  to: current * PAGE_SIZE + shown.length,
                  total: filtered.length,
                })}
              </span>
              <Button variant="outline" size="icon-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
                <ChevronLeft className="rtl:rotate-180" />
                <span className="sr-only">{t("patientHistory.previous")}</span>
              </Button>
              <Button variant="outline" size="icon-sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                <ChevronRight className="rtl:rotate-180" />
                <span className="sr-only">{t("patientHistory.next")}</span>
              </Button>
            </div>
          )}
        </>
      )}

      <Dialog open={opened !== null} onOpenChange={(o) => !o && (dirty ? setConfirmClose(true) : setOpen(null))}>
        <DialogContent className="max-h-[92vh] gap-4 overflow-y-auto sm:max-w-5xl">
          {opened && history && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  {t("consultations.dialog.title")}
                  <span className="font-mono text-xs font-normal text-muted-foreground">{opened.id}</span>
                  <AppointmentStatusBadge status={opened.status} />
                </DialogTitle>
                <DialogDescription>{t("consultations.dialog.description")}</DialogDescription>
              </DialogHeader>
              <Tabs key={opened.id} value={tab} onValueChange={(v) => setOpen(opened.id, String(v))} className="flex min-w-0 flex-col gap-4">
                <TabsList>
                  <TabsTab value="details">{t("consultations.tab.details")}</TabsTab>
                  <TabsTab value="report">{t("consultations.tab.report")}</TabsTab>
                  <TabsTab value="prescription">{t("consultations.tab.prescription")}</TabsTab>
                </TabsList>
                <TabsPanel value="details">
                  <AppointmentDetails
                    appointmentId={opened.id}
                    known={null}
                    onChanged={(a) => update(a.id, { status: a.status, date: a.date, start: a.start, end: a.end })}
                  >
                    <Row label={t("report.title")}>
                      <ReportState status={opened.reportStatus} />
                    </Row>
                    <Row label={t("prescription.title")}>
                      <PrescriptionStatusBadge status={opened.prescriptionStatus} />
                    </Row>
                  </AppointmentDetails>
                </TabsPanel>
                <TabsPanel value="report">
                  <DialogReport appointment={opened} history={history} onChange={changed} />
                </TabsPanel>
                <TabsPanel value="prescription">
                  <PrescriptionEditor
                    // Cancelling or reinstating the appointment changes what may be written.
                    key={String(opened.status === "cancelled")}
                    appointmentId={opened.id}
                    onDirty={setDirty}
                    onStatus={(prescriptionStatus) => update(opened.id, { prescriptionStatus })}
                  />
                </TabsPanel>
              </Tabs>
              <DiscardDialog
                open={confirmClose}
                onKeep={() => setConfirmClose(false)}
                onDiscard={() => {
                  setConfirmClose(false)
                  setDirty(false)
                  setOpen(null)
                }}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

function ReportState({ status }: { status: PatientAppointment["reportStatus"] }) {
  const { t } = useTranslation()
  return status ? (
    <ReportStatusBadge status={status} />
  ) : (
    <Badge variant="outline" className="text-muted-foreground">
      {t("report.status.notGenerated")}
    </Badge>
  )
}

/** Loads and shows the report of the opened appointment. */
function DialogReport({
  appointment,
  history,
  onChange,
}: {
  appointment: PatientAppointment
  history: PatientAppointment[]
  onChange: (report: Report) => void
}) {
  const { t } = useTranslation()
  const [report, setReport] = useState<Report | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getReport(appointment.id, controller.signal)
      .then((r) => !controller.signal.aborted && setReport(r))
      .catch((err) => !controller.signal.aborted && setError(errorText(err)))
    return () => controller.abort()
  }, [appointment.id, attempt])

  if (error) {
    return (
      <div role="alert" className="flex items-center gap-2 text-sm text-danger">
        <span className="flex-1">{t("report.loadError", { message: error })}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setError(null)
            setAttempt((n) => n + 1)
          }}
        >
          <RefreshCw />
          {t("consultations.calendar.retry")}
        </Button>
      </div>
    )
  }
  if (report === undefined) {
    return (
      <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("report.loading")}
      </p>
    )
  }
  return (
    <ReportEditor
      appointment={appointment}
      report={report}
      history={history}
      onChange={(next) => {
        setReport(next)
        onChange(next)
      }}
    />
  )
}
