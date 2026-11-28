import { Ban, Download, FileText, Loader2, Stethoscope } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { APPOINTMENT_STATUSES, type AppointmentStatus, type SampleAppointment } from "@/data/appointments"
import { AppointmentStatusBadge } from "@/features/consultations/columns"
import { ReportLoader } from "@/features/reports/report-loader"
import { ReportStatusBadge } from "@/features/reports/report-status-badge"
import { downloadReportPdf, errorText, generateReport, getReport, reportLink, type Report } from "@/features/reports/reports-api"
import { formatShortDate, formatTimeSlot } from "@/lib/format"

type Props = {
  appointment: SampleAppointment | null
  onOpenChange: (open: boolean) => void
  onStatusChange: (id: string, status: AppointmentStatus) => void
}

export function AppointmentDialog({ appointment, onOpenChange, onStatusChange }: Props) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  // undefined = still loading; null = no report yet.
  const [report, setReport] = useState<Report | null | undefined>(undefined)
  const [busy, setBusy] = useState<"generate" | "pdf" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const appointmentId = appointment?.id

  useEffect(() => {
    setReport(undefined)
    setError(null)
    if (!appointmentId) return
    const controller = new AbortController()
    getReport(appointmentId, controller.signal)
      .then((r) => !controller.signal.aborted && setReport(r))
      .catch((err) => {
        if (controller.signal.aborted) return
        setReport(null)
        setError(t("report.loadError", { message: errorText(err) }))
      })
    return () => controller.abort()
  }, [appointmentId, t])

  const close = (open: boolean) => {
    if (busy === "generate") return // keep the dialog open while the draft is written
    onOpenChange(open)
  }

  const openReport = (r: Report) => {
    const to = reportLink(r)
    if (!to) return setError(t("report.noPatientPage"))
    onOpenChange(false)
    navigate(to)
  }

  const generate = async () => {
    if (!appointment) return
    setBusy("generate")
    setError(null)
    try {
      const drafted = await generateReport(appointment.id)
      setReport(drafted)
      openReport(drafted)
    } catch (err) {
      setError(t("report.generateError", { message: errorText(err) }))
    } finally {
      setBusy(null)
    }
  }

  const pdf = async () => {
    if (!appointment) return
    setBusy("pdf")
    setError(null)
    try {
      await downloadReportPdf(appointment.id)
    } catch (err) {
      setError(t("report.pdfError", { message: errorText(err) }))
    } finally {
      setBusy(null)
    }
  }

  const patient = appointment?.patient
  const doctor = appointment?.doctor
  const cancelled = appointment?.status === "cancelled"

  return (
    <Dialog open={appointment !== null} onOpenChange={close}>
      <DialogContent className="gap-5 sm:max-w-md">
        {appointment && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {t("consultations.dialog.title")}
                <AppointmentStatusBadge status={appointment.status} />
              </DialogTitle>
              <DialogDescription>{t("consultations.dialog.description")}</DialogDescription>
            </DialogHeader>

            <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 rounded-sm border p-3 text-sm">
              <Row label={t("consultations.col.id")}>
                <span className="font-mono text-xs">{appointment.id}</span>
              </Row>
              <Row label={t("consultations.col.patientId")}>
                <span className="font-mono text-xs">{appointment.patientId}</span>
              </Row>
              <Row label={t("consultations.dialog.patientName")}>{patient?.name ?? "—"}</Row>
              <Row label={t("consultations.dialog.doctorId")}>
                <span className="font-mono text-xs">{appointment.doctorId}</span>
              </Row>
              <Row label={t("consultations.dialog.doctorName")}>{doctor?.name ?? "—"}</Row>
              <Row label={t("consultations.dialog.department")}>
                {doctor ? t(`consultations.department.${doctor.department}`) : "—"}
              </Row>
              <Row label={t("consultations.col.date")}>{formatShortDate(appointment.date, i18n.language)}</Row>
              <Row label={t("consultations.col.timeSlot")}>
                <span className="tabular-nums">{formatTimeSlot(appointment.start, appointment.end, i18n.language)}</span>
              </Row>
              <Row label={t("report.title")}>
                {report === undefined ? (
                  <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t("report.loading")} />
                ) : report ? (
                  <ReportStatusBadge status={report.status} />
                ) : (
                  <Badge variant="outline" className="text-muted-foreground">
                    {t("report.status.notGenerated")}
                  </Badge>
                )}
              </Row>
            </dl>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="apt-status">{t("consultations.dialog.setStatus")}</FieldLabel>
              <Select
                value={appointment.status}
                onValueChange={(v) => {
                  if (!v) return
                  if (v === "cancelled") setConfirmCancel(true)
                  else onStatusChange(appointment.id, v as AppointmentStatus)
                }}
                items={APPOINTMENT_STATUSES.map((s) => ({ value: s, label: t(`consultations.status.${s}`) }))}
              >
                <SelectTrigger id="apt-status" className="w-full rounded-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {APPOINTMENT_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`consultations.status.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {error && (
              <p role="alert" className="rounded-sm border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
                {error}
              </p>
            )}
            {busy === "generate" && <ReportLoader compact />}

            <DialogFooter className="flex-wrap items-center gap-2">
              {!cancelled && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="me-auto text-danger"
                  onClick={() => setConfirmCancel(true)}
                  disabled={busy !== null}
                >
                  <Ban />
                  {t("consultations.dialog.cancelAppointment")}
                </Button>
              )}
              {report && (
                <Button variant="outline" size="sm" onClick={pdf} disabled={busy !== null}>
                  {busy === "pdf" ? <Loader2 className="animate-spin" /> : <Download />}
                  {t("report.downloadPdf")}
                </Button>
              )}
              {report && (
                <Button variant="outline" size="sm" onClick={() => openReport(report)} disabled={busy !== null}>
                  <FileText />
                  {t("report.open")}
                </Button>
              )}
              {report?.status !== "frozen" && (
                <Button
                  size="sm"
                  onClick={generate}
                  disabled={busy !== null || cancelled || report === undefined}
                  title={cancelled ? t("report.cancelledHint") : undefined}
                >
                  {busy === "generate" ? <Loader2 className="animate-spin" /> : <Stethoscope />}
                  {report ? t("report.regenerate") : t("consultations.dialog.generateReport")}
                </Button>
              )}
            </DialogFooter>

            <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
              <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                  <DialogTitle>{t("consultations.cancel.title")}</DialogTitle>
                  <DialogDescription>
                    {t("consultations.cancel.body", { id: appointment.id, name: patient?.name ?? appointment.patientId })}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" size="sm" onClick={() => setConfirmCancel(false)}>
                    {t("consultations.cancel.keep")}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      setConfirmCancel(false)
                      onStatusChange(appointment.id, "cancelled")
                    }}
                  >
                    {t("consultations.cancel.confirm")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}
