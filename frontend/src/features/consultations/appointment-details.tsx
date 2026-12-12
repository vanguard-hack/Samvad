import { Ban, CalendarDays, RefreshCw, Video } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { APPOINTMENT_STATUSES, type AppointmentStatus, type SampleAppointment } from "@/data/appointments"
import { changeAppointmentStatus } from "@/data/appointments-store"
import { AppointmentStatusBadge } from "@/features/consultations/columns"
import { getLanguage } from "@/i18n/languages"
import { api } from "@/lib/api"
import { formatShortDate, formatTimeSlot } from "@/lib/format"
import { SkeletonDetails } from "@/components/loading-skeletons"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"

type Props = {
  appointmentId: string
  /** What the page already knows, shown until the full details arrive. */
  known: SampleAppointment | null
  onChanged?: (appointment: SampleAppointment) => void
  /** Extra rows, e.g. the report's and prescription's state. */
  children?: ReactNode
  /** Another doctor's appointment: its details are shown, its status can't be changed here. */
  readOnly?: boolean
  /** On the patient's own record: details only (no patient row, ids, visit count, status, status dropdown or cancel). */
  inPatientRecord?: boolean
}

/** Everything about one appointment, with its status to change: the same on Consultations and the patient page. */
export function AppointmentDetails({ appointmentId, known, onChanged, children, readOnly = false, inPatientRecord = false }: Props) {
  const { t, i18n } = useTranslation()
  const [loaded, setLoaded] = useState<SampleAppointment | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    api(`/appointments/${encodeURIComponent(appointmentId)}`, { signal: controller.signal })
      .then((res) => res.json() as Promise<SampleAppointment>)
      .then((a) => {
        if (controller.signal.aborted) return
        setLoaded(a)
        setLoadError(null)
      })
      .catch((err: Error) => !controller.signal.aborted && setLoadError(err.message))
    return () => controller.abort()
  }, [appointmentId, attempt])

  const a = loaded ?? known
  if (!a)
    return loadError ? (
      <LoadError message={loadError} onRetry={() => setAttempt((n) => n + 1)} />
    ) : (
      <SkeletonDetails rows={5} className="py-4" />
    )

  const changeStatus = async (status: AppointmentStatus) => {
    if (status === a.status) return
    setSaving(true)
    try {
      const next = await changeAppointmentStatus(a.id, status)
      setLoaded(next)
      onChanged?.(next)
    } catch (err) {
      toast.error(t("consultations.calendar.statusError", { message: (err as Error).message }))
    } finally {
      setSaving(false)
    }
  }
  const patient = a.patient
  const person = [patient?.age != null ? String(patient.age) : null, patient?.sex ? t(`patients.sex.${patient.sex}`) : null].filter(Boolean).join(" · ")
  const language = getLanguage(a.language)

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 rounded-sm border p-3 text-sm">
        {!inPatientRecord && (
          <Row label={t("consultations.col.id")}>
            <span className="font-mono text-xs">{a.id}</span>
          </Row>
        )}
        {!inPatientRecord && (
          <Row label={t("consultations.col.status")}>
            <AppointmentStatusBadge status={a.status} />
          </Row>
        )}
        <Row label={t("consultations.col.date")}>{formatShortDate(a.date, i18n.language)}</Row>
        <Row label={t("consultations.col.timeSlot")}>
          <span className="tabular-nums">{formatTimeSlot(a.start, a.end, i18n.language)}</span>
        </Row>
        {!inPatientRecord && (
          <Row label={t("consultations.dialog.patientName")}>
            {patient?.name ?? "—"} <span className="font-mono text-xs text-muted-foreground">{a.patientId}</span>
            {person && <span className="text-muted-foreground"> · {person}</span>}
          </Row>
        )}
        <Row label={t("consultations.dialog.doctorName")}>
          {a.doctor?.name ?? "—"}
          {!inPatientRecord && <span className="font-mono text-xs text-muted-foreground"> {a.doctorId}</span>}
        </Row>
        <Row label={t("consultations.dialog.department")}>{a.doctor ? t(`consultations.department.${a.doctor.department}`) : "—"}</Row>
        <Row label={t("consultations.col.language")}>{language.englishName}</Row>
        {!inPatientRecord && <Row label={t("consultations.col.visits")}>{a.visit}</Row>}
        {a.notes && <Row label={t("consultations.dialog.notes")}>{a.notes}</Row>}
        {a.attendees && a.attendees.length > 0 && <Row label={t("consultations.dialog.guests")}>{a.attendees.join(", ")}</Row>}
        {(safeLink(a.meetingLink) || safeLink(a.calendarLink)) && (
          <Row label={t("consultations.dialog.links")}>
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              {safeLink(a.meetingLink) && (
                <ExternalLink href={safeLink(a.meetingLink)!} icon={<Video className="size-3.5" />}>
                  {t("consultations.dialog.join")}
                </ExternalLink>
              )}
              {safeLink(a.calendarLink) && (
                <ExternalLink href={safeLink(a.calendarLink)!} icon={<CalendarDays className="size-3.5" />}>
                  {t("consultations.dialog.openCalendar")}
                </ExternalLink>
              )}
            </span>
          </Row>
        )}
        {children}
      </dl>
      {loadError && <LoadError message={loadError} onRetry={() => setAttempt((n) => n + 1)} />}

      {/* Changing the status or cancelling happens on Consultations, not from the patient's record. */}
      {!readOnly && !inPatientRecord && (
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`status-${a.id}`} className="text-sm font-normal text-muted-foreground">
          {t("consultations.dialog.setStatus")}
        </Label>
        <Select
            value={a.status}
            disabled={saving}
            onValueChange={(v) => {
              if (!v) return
              if (v === "cancelled" && a.status !== "cancelled") setConfirmCancel(true)
              else void changeStatus(v as AppointmentStatus)
            }}
            items={APPOINTMENT_STATUSES.map((s) => ({ value: s, label: t(`consultations.status.${s}`) }))}
          >
            <SelectTrigger id={`status-${a.id}`} size="sm" className="w-40 rounded-sm">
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
        {a.status !== "cancelled" && (
          <Button variant="ghost" size="sm" className="ms-auto text-danger" disabled={saving} onClick={() => setConfirmCancel(true)}>
            {saving ? <Spinner size={null} className="text-current" /> : <Ban />}
            {t("consultations.dialog.cancelAppointment")}
          </Button>
        )}
      </div>
      )}

      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("consultations.cancel.title")}</DialogTitle>
            <DialogDescription>{t("consultations.cancel.body", { id: a.id, name: patient?.name ?? a.patientId })}</DialogDescription>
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
                void changeStatus("cancelled")
              }}
            >
              {t("consultations.cancel.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Only https links are followed: these come from calendar events. */
const safeLink = (link: string | null | undefined) => (link?.startsWith("https://") ? link : null)

function ExternalLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
      {icon}
      {children}
    </a>
  )
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex items-center gap-2 text-sm text-danger">
      <span className="flex-1">{t("consultations.dialog.loadError", { message })}</span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RefreshCw />
        {t("consultations.calendar.retry")}
      </Button>
    </div>
  )
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}
