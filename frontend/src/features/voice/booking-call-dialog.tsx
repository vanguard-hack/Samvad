import { CalendarClock } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import type { DoctorsOut } from "@/features/consultations/booking-api"
import { getLanguage } from "@/i18n/languages"
import { api } from "@/lib/api"
import { toast } from "@/lib/toast"

import { previewBookingCall, slotLabel, startBookingCall, type BookingPlan, type BookingTarget } from "./voice-api"

/**
 * "Call to book": shows the doctor, the 2–3 free slots Samvad found in the calendar and exactly what
 * the call will say, then places the call. Nothing is booked on the call: the answer comes back to
 * the "Needs review" list on the Phone calls page, where staff confirm it.
 */
export function BookingCallButton({ target, size = "sm", variant = "outline", label }: {
  target: BookingTarget
  size?: "xs" | "sm"
  variant?: "outline" | "default"
  label?: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)}>
        <CalendarClock />
        {label ?? t("voice.booking.button")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-lg">
          {open && <BookingCallForm target={target} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

export function BookingCallForm({ target, onDone, onPlaced }: { target: BookingTarget; onDone: () => void; onPlaced?: () => void }) {
  const { t, i18n } = useTranslation()
  const [doctorId, setDoctorId] = useState<string | undefined>(undefined)
  const [plan, setPlan] = useState<BookingPlan | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [doctors, setDoctors] = useState<DoctorsOut["doctors"]>([])
  const [calling, setCalling] = useState(false)
  // One id per dialog: a double click places one call.
  const requestId = useRef(crypto.randomUUID())

  useEffect(() => {
    const controller = new AbortController()
    api("/doctors", { signal: controller.signal })
      .then((r) => r.json() as Promise<DoctorsOut>)
      .then((d) => setDoctors(d.doctors))
      .catch(() => {})
    return () => controller.abort()
  }, [])

  // Keyed on the target's content: callers pass a new object each render.
  const targetKey = JSON.stringify(target)
  useEffect(() => {
    const controller = new AbortController()
    previewBookingCall({ ...(JSON.parse(targetKey) as BookingTarget), doctorId }, controller.signal)
      .then((p) => {
        setPlan(p)
        setFailed(null)
      })
      .catch((err) => !controller.signal.aborted && setFailed((err as Error).message))
    return () => controller.abort()
  }, [targetKey, doctorId])

  const call = async () => {
    setCalling(true)
    try {
      const { call } = await startBookingCall({ ...target, doctorId: doctorId ?? plan?.doctorId ?? undefined, requestId: requestId.current })
      if (call.status === "blocked") toast.error(t("voice.booking.blocked", { reason: call.blockedReason ?? "" }))
      else toast.success(t(call.mode === "dry_run" ? "voice.booking.dryRun" : "voice.booking.placed"))
      onPlaced?.()
      onDone()
    } catch (err) {
      toast.error(t("voice.booking.error", { message: (err as Error).message }))
      setCalling(false)
    }
  }

  const selected = doctorId ?? plan?.doctorId ?? ""
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("voice.booking.title", { name: plan?.patientName ?? "" })}</DialogTitle>
        <DialogDescription>{t("voice.booking.hint")}</DialogDescription>
      </DialogHeader>

      <Field className="gap-1.5">
        <FieldLabel htmlFor="booking-doctor">{t("voice.booking.doctor")}</FieldLabel>
        <Select
          value={selected}
          onValueChange={(v) => v && setDoctorId(v as string)}
          items={doctors.map((d) => ({ value: d.id, label: d.name }))}
        >
          <SelectTrigger id="booking-doctor" className="w-full rounded-sm">
            <SelectValue placeholder={t("voice.booking.pickDoctor")} />
          </SelectTrigger>
          <SelectContent>
            {doctors.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      {failed ? (
        <p role="alert" className="text-sm text-danger">{failed}</p>
      ) : !plan ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {plan.replacesAppointment && <p className="text-muted-foreground">{t("voice.booking.moving", { id: plan.replacesAppointment })}</p>}
          {plan.slots.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-xs text-muted-foreground">{t("voice.booking.slots")}</h3>
              <ol className="flex list-decimal flex-col gap-0.5 ps-5 tabular-nums">
                {plan.slots.map((s) => (
                  <li key={s.index}>{slotLabel(s, i18n.language)}</li>
                ))}
              </ol>
            </div>
          )}
          {plan.message && (
            <details className="text-muted-foreground">
              <summary className="cursor-pointer text-xs">{t("voice.booking.whatItSays", { language: getLanguage(plan.language).englishName })}</summary>
              <p lang={plan.language} className="mt-1">{plan.message}</p>
              <p lang={plan.language} className="mt-1">{plan.question}</p>
            </details>
          )}
          {plan.problem && <p className="rounded-md border border-caution/40 bg-caution-soft px-3 py-2 text-caution">{plan.problem}</p>}
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onDone}>
          {t("voice.booking.cancel")}
        </Button>
        <Button size="sm" disabled={!plan || !!plan.problem || calling} onClick={() => void call()}>
          {calling ? <Spinner size={null} className="text-current" /> : <CalendarClock />}
          {t("voice.booking.call")}
        </Button>
      </DialogFooter>
    </>
  )
}
