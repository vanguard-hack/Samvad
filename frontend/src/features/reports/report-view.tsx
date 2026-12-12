import { CheckCircle2, Download, FileTextSparkles, Languages, RefreshCw } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

import { PdfViewer } from "@/components/pdf-viewer"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ReportLoader } from "@/features/reports/report-loader"
import {
  approveReport,
  errorText,
  generateReport,
  reportPdf,
  saveReportPdf,
  translateReport,
  type PatientAppointment,
  type Report,
} from "@/features/reports/reports-api"
import { ViewOnlyNote } from "@/features/reports/view-only-note"
import { getLanguage } from "@/i18n/languages"
import { toast } from "@/lib/toast"

type Props = {
  appointment: PatientAppointment
  /** null = no report yet for this appointment. */
  report: Report | null
  onChange: (report: Report) => void
  /** Another doctor's visit: shown, never changed (only the doctor who booked it writes its report). */
  readOnly?: boolean
  /** Where the buttons go (the dialog's tab line); without it they sit above the PDF. */
  actions?: HTMLElement | null
}

type Busy = "approve" | "generate" | "translate" | "pdf" | null

/**
 * One appointment's consultation report, shown as its PDF (everything about the patient and the visit
 * is in it) with an Export button: no fields to fill. With no report yet the doctor generates the
 * draft; the doctor approves it, so nothing is final without the doctor (Critical Rule 1).
 */
export function ReportView({ appointment, report, onChange, readOnly = false, actions = null }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<Busy>(null)
  const [pdf, setPdf] = useState<{ version: string; blob: Blob } | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  // The PDF follows the saved report: fetched again whenever it changes.
  const version = report ? `${report.status}|${report.updatedAt}|${report.translation?.updatedAt ?? ""}|${attempt}` : null
  useEffect(() => {
    if (!version) return
    const controller = new AbortController()
    reportPdf(appointment.id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return
        setPdf({ version, blob })
        setPdfError(null)
      })
      .catch((err) => !controller.signal.aborted && setPdfError(errorText(err)))
    return () => controller.abort()
  }, [appointment.id, version])

  const locked = report?.status === "frozen" || readOnly
  const cancelled = appointment.status === "cancelled"
  const nativeLang = report && report.language !== "en" ? getLanguage(report.language) : null

  const run = async (kind: Busy, action: () => Promise<Report | void>, working?: string) => {
    setBusy(kind)
    const id = working ? toast.loading(working) : null
    try {
      const next = await action()
      if (next) onChange(next)
      if (id) toast.dismiss(id)
      return true
    } catch (err) {
      if (id) toast.update(id, { status: "error", title: errorText(err), duration: 7000 })
      else toast.error(errorText(err))
      return false
    } finally {
      setBusy(null)
    }
  }
  const generate = () => run("generate", () => generateReport(appointment.id))

  const wrapActions = (buttons: ReactNode) =>
    actions ? createPortal(buttons, actions) : <div className="flex flex-wrap items-center justify-end gap-2">{buttons}</div>

  if (readOnly && !report) {
    return <p className="rounded-sm border border-dashed px-3 py-2 text-sm text-muted-foreground">{t("patientHistory.noReportOther", { doctor: appointment.doctor.name })}</p>
  }

  return (
    <div className="flex flex-col gap-3">
      {/* What can be done with the report: on the tabs' line when the dialog gives one. */}
      {wrapActions(
        <>
          {!report && !locked && !cancelled && (
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void generate()}>
              {busy === "generate" ? <Spinner size={null} className="text-current" /> : <FileTextSparkles />}
              {t("consultations.dialog.generateReport")}
            </Button>
          )}
          {!locked && report?.status === "draft" && (
            <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void run("approve", () => approveReport(appointment.id))}>
              {busy === "approve" ? <Spinner size={null} className="text-current" /> : <CheckCircle2 />}
              {t("report.approve")}
            </Button>
          )}
          {report && (
            <Button size="sm" disabled={busy !== null} onClick={() => void run("pdf", () => saveReportPdf(appointment.id))}>
              {busy === "pdf" ? <Spinner size={null} className="text-current" /> : <Download />}
              {t("report.export")}
            </Button>
          )}
        </>,
      )}

      {readOnly && <ViewOnlyNote doctor={appointment.doctor.name} />}
      {cancelled && !report && <p className="text-xs text-muted-foreground">{t("report.cancelledHint")}</p>}
      {(report?.translationError || (nativeLang && report && !report.translation)) && !locked && (
        <p role="alert" className="flex flex-wrap items-center gap-2 rounded-sm border border-caution/40 bg-caution-soft px-3 py-2 text-xs text-caution">
          <Languages className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{report?.translationError ?? t("report.translation.missing", { language: nativeLang?.englishName })}</span>
          {nativeLang && (
            <Button variant="outline" size="xs" disabled={busy !== null} onClick={() => void run("translate", () => translateReport(appointment.id))}>
              {busy === "translate" ? <Spinner size={null} className="text-current" /> : <Languages />}
              {t("report.translation.retry", { language: nativeLang.englishName })}
            </Button>
          )}
        </p>
      )}

      {busy === "generate" ? (
        <ReportLoader language={nativeLang?.englishName ?? null} />
      ) : report && pdfError && pdf?.version !== version ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-danger">
          <span className="flex-1">{t("report.pdfError", { message: pdfError })}</span>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            <RefreshCw />
            {t("consultations.calendar.retry")}
          </Button>
        </div>
      ) : report && pdf ? (
        <PdfViewer key={pdf.version} data={pdf.blob} label={t("report.heading")} className="max-h-[62vh]" />
      ) : report ? (
        <Skeleton className="aspect-[1/1.414] w-full" />
      ) : null}
    </div>
  )
}
