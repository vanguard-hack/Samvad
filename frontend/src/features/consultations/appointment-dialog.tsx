import { Download, FileText, Loader2, Stethoscope } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs"
import type { SampleAppointment } from "@/data/appointments"
import { AppointmentDetails, Row } from "@/features/consultations/appointment-details"
import { AppointmentStatusBadge } from "@/features/consultations/columns"
import { DiscardDialog } from "@/features/consultations/discard-dialog"
import { PrescriptionEditor } from "@/features/prescriptions/prescription-editor"
import { ReportLoader } from "@/features/reports/report-loader"
import { ReportStatusBadge } from "@/features/reports/report-status-badge"
import { downloadReportPdf, errorText, generateReport, getReport, reportLink, type Report } from "@/features/reports/reports-api"
import { Skeleton } from "@/components/ui/skeleton"

type Props = {
  appointment: SampleAppointment | null
  onOpenChange: (open: boolean) => void
}

/** One appointment: its details and status, its report, and its prescription. */
export function AppointmentDialog({ appointment, onOpenChange }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)

  const close = (open: boolean) => {
    if (busy) return // keep the dialog open while the report is written
    if (!open && dirty) setConfirmClose(true)
    else onOpenChange(open)
  }

  return (
    <Dialog open={appointment !== null} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] gap-4 overflow-y-auto sm:max-w-3xl">
        {appointment && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                {t("consultations.dialog.title")}
                <span className="font-mono text-xs font-normal text-muted-foreground">{appointment.id}</span>
                <AppointmentStatusBadge status={appointment.status} />
              </DialogTitle>
              <DialogDescription>{t("consultations.dialog.description")}</DialogDescription>
            </DialogHeader>
            {/* Keyed: another appointment starts fresh, with nothing carried over. */}
            <Tabs key={appointment.id} defaultValue="details" className="flex min-w-0 flex-col gap-4">
              <TabsList>
                <TabsTab value="details">{t("consultations.tab.details")}</TabsTab>
                <TabsTab value="prescription">{t("consultations.tab.prescription")}</TabsTab>
              </TabsList>
              <TabsPanel value="details">
                <DetailsAndReport appointment={appointment} onBusy={setBusy} onLeave={() => onOpenChange(false)} />
              </TabsPanel>
              <TabsPanel value="prescription">
                <PrescriptionEditor key={String(appointment.status === "cancelled")} appointmentId={appointment.id} onDirty={setDirty} />
              </TabsPanel>
            </Tabs>
            <DiscardDialog
              open={confirmClose}
              onKeep={() => setConfirmClose(false)}
              onDiscard={() => {
                setConfirmClose(false)
                setDirty(false)
                onOpenChange(false)
              }}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function DetailsAndReport({ appointment, onBusy, onLeave }: { appointment: SampleAppointment; onBusy: (busy: boolean) => void; onLeave: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // undefined = still loading; null = no report yet.
  const [report, setReport] = useState<Report | null | undefined>(undefined)
  const [busy, setBusy] = useState<"generate" | "pdf" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { id } = appointment
  const cancelled = appointment.status === "cancelled"

  useEffect(() => {
    const controller = new AbortController()
    getReport(id, controller.signal)
      .then((r) => !controller.signal.aborted && setReport(r))
      .catch((err) => {
        if (controller.signal.aborted) return
        setReport(null)
        setError(t("report.loadError", { message: errorText(err) }))
      })
    return () => controller.abort()
  }, [id, t])

  const run = useCallback(
    async (kind: "generate" | "pdf", failed: string, action: () => Promise<void>) => {
      setBusy(kind)
      onBusy(kind === "generate")
      setError(null)
      try {
        await action()
      } catch (err) {
        setError(t(failed, { message: errorText(err) }))
      } finally {
        setBusy(null)
        onBusy(false)
      }
    },
    [onBusy, t],
  )
  const openReport = (r: Report) => {
    const to = reportLink(r)
    if (!to) return setError(t("report.noPatientPage"))
    onLeave()
    navigate(to)
  }
  const generate = () =>
    run("generate", "report.generateError", async () => {
      const drafted = await generateReport(id)
      setReport(drafted)
      openReport(drafted)
    })

  return (
    <div className="flex flex-col gap-4">
      <AppointmentDetails appointmentId={id} known={appointment}>
        <Row label={t("report.title")}>
          {report === undefined ? (
            <Skeleton className="h-4 w-20" role="status" aria-label={t("report.loading")} />
          ) : report ? (
            <ReportStatusBadge status={report.status} />
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              {t("report.status.notGenerated")}
            </Badge>
          )}
        </Row>
      </AppointmentDetails>
      {error && (
        <p role="alert" className="rounded-sm border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
          {error}
        </p>
      )}
      {busy === "generate" && <ReportLoader compact />}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {report && (
          <>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void run("pdf", "report.pdfError", () => downloadReportPdf(id))}>
              {busy === "pdf" ? <Loader2 className="animate-spin" /> : <Download />}
              {t("report.downloadPdf")}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => openReport(report)}>
              <FileText />
              {t("report.open")}
            </Button>
          </>
        )}
        {report?.status !== "frozen" && (
          <Button
            size="sm"
            onClick={() => void generate()}
            disabled={busy !== null || cancelled || report === undefined}
            title={cancelled ? t("report.cancelledHint") : undefined}
          >
            {busy === "generate" ? <Loader2 className="animate-spin" /> : <Stethoscope />}
            {report ? t("report.regenerate") : t("consultations.dialog.generateReport")}
          </Button>
        )}
      </div>
    </div>
  )
}
