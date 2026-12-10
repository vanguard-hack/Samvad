import { CalendarCheck, Check } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { SkeletonList } from "@/components/loading-skeletons"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { patientCode } from "@/features/patients/patients-api"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

import { closeBookingOffer, confirmBookingOffer, listBookingOffers, slotLabel, type BookingOffer } from "./voice-api"

const FINAL = new Set(["completed", "no_answer", "voicemail", "failed", "blocked"])

/** Where a request stands, for staff: proposed (confirm it), call by hand, or still waiting for the call. */
function standing(o: BookingOffer): "proposed" | "manual" | "waiting" | "dryRun" {
  if (o.state === "proposed") return "proposed"
  if (o.state === "manual") return "manual"
  if (o.call.status === "dry_run") return "dryRun"
  // Ended with nothing to read (no answer, voicemail, failed) or answered without a transcript.
  if (FINAL.has(o.call.status) && (o.call.status !== "completed" || o.call.outcome)) return "manual"
  return "waiting"
}

/**
 * Booking requests from booking calls ("Needs review"). A slot the patient picked is only a
 * proposal, read from the transcript and unverified: staff confirm it, which re-checks the calendar
 * and books it. Anything else is for staff to call about by hand.
 */
export function BookingRequests({ refreshKey }: { refreshKey: number }) {
  const { t, i18n } = useTranslation()
  const [rows, setRows] = useState<BookingOffer[] | null>(null)
  const [confirming, setConfirming] = useState<BookingOffer | null>(null)
  const [closing, setClosing] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listBookingOffers(controller.signal)
      .then(setRows)
      .catch(() => !controller.signal.aborted && setRows([]))
    return () => controller.abort()
  }, [refreshKey])

  const drop = (callId: string) => setRows((list) => list && list.filter((r) => r.call.id !== callId))

  const close = async (o: BookingOffer) => {
    setClosing(o.call.id)
    try {
      await closeBookingOffer(o.call.id)
      drop(o.call.id)
    } catch (err) {
      toast.error(t("voice.bookingRequests.error", { message: (err as Error).message }))
    } finally {
      setClosing(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <h2 className="text-sm font-semibold">{t("voice.bookingRequests.title")}</h2>
        <p className="max-w-3xl text-xs text-muted-foreground">{t("voice.bookingRequests.hint")}</p>
      </div>
      {!rows ? (
        <SkeletonList rows={2} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("voice.bookingRequests.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {rows.map((o) => {
            const now = standing(o)
            const chosen = o.slots.find((s) => s.index === o.chosenIndex)
            return (
              <li key={o.call.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="flex min-w-0 flex-col gap-1">
                  <span>
                    {o.call.patientId ? (
                      <Link to={`/patients/${o.call.patientId}`} className="font-medium hover:underline">
                        {o.call.patientName ?? "—"}
                      </Link>
                    ) : (
                      "—"
                    )}
                    {o.call.patientNumber != null && (
                      <span className="ms-1.5 font-mono text-xs text-muted-foreground">{patientCode(o.call.patientNumber)}</span>
                    )}
                    <span className="ms-2 text-xs text-muted-foreground">{o.doctorName}</span>
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t("voice.bookingRequests.offered")}: {o.slots.map((s) => `${s.index}. ${slotLabel(s, i18n.language)}`).join(" · ")}
                  </span>
                  {o.replacesAppointment && (
                    <span className="text-xs text-muted-foreground">{t("voice.bookingRequests.moving", { id: o.replacesAppointment })}</span>
                  )}
                  <span className={cn("text-xs", now === "proposed" ? "text-caution" : "text-muted-foreground")}>
                    {now === "proposed" && chosen
                      ? t("voice.bookingRequests.picked", { slot: slotLabel(chosen, i18n.language), percent: Math.round((o.call.outcomeConfidence ?? 0) * 100) })
                      : now === "manual"
                        ? o.call.outcome
                          ? t(`voice.outcome.${o.call.outcome}`) + " · " + t("voice.bookingRequests.callByHand")
                          : t(`voice.status.${o.call.status}`) + " · " + t("voice.bookingRequests.callByHand")
                        : now === "dryRun"
                          ? t("voice.bookingRequests.dryRun")
                          : t("voice.bookingRequests.waiting")}
                  </span>
                  {o.call.outcomeEvidence && (
                    <span className="text-xs text-muted-foreground">
                      {t("voice.followUps.patientSaid")}: <q lang={o.call.language}>{o.call.outcomeEvidence}</q>
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="xs" variant={now === "proposed" ? "default" : "outline"} onClick={() => setConfirming(o)}>
                    <CalendarCheck />
                    {t("voice.bookingRequests.confirm")}
                  </Button>
                  <Button size="xs" variant="ghost" disabled={closing === o.call.id} onClick={() => void close(o)}>
                    <Check />
                    {t("voice.bookingRequests.doneByHand")}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <Dialog open={!!confirming} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent className="gap-4 sm:max-w-md">
          {confirming && (
            <ConfirmForm
              offer={confirming}
              onClose={() => setConfirming(null)}
              onBooked={() => {
                drop(confirming.call.id)
                setConfirming(null)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ConfirmForm({ offer, onClose, onBooked }: { offer: BookingOffer; onClose: () => void; onBooked: () => void }) {
  const { t, i18n } = useTranslation()
  const [slot, setSlot] = useState<string>(offer.chosenIndex ? String(offer.chosenIndex) : "")
  const [cancelOld, setCancelOld] = useState(true)
  const [saving, setSaving] = useState(false)

  const confirm = async () => {
    setSaving(true)
    try {
      const done = await confirmBookingOffer(offer.call.id, { slotIndex: Number(slot), cancelOld })
      toast.success(t("voice.bookingRequests.booked", { id: done.appointmentId, doctor: done.doctorName }))
      done.notes.forEach((n) => toast.error(n))
      onBooked()
    } catch (err) {
      toast.error(t("voice.bookingRequests.error", { message: (err as Error).message }))
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("voice.bookingRequests.confirmTitle", { name: offer.call.patientName ?? "" })}</DialogTitle>
        <DialogDescription>{t("voice.bookingRequests.confirmHint")}</DialogDescription>
      </DialogHeader>
      <RadioGroup value={slot} onValueChange={(v) => setSlot(v as string)} className="flex flex-col gap-2">
        {offer.slots.map((s) => (
          <Label key={s.index} className="font-normal tabular-nums">
            <RadioGroupItem value={String(s.index)} />
            {slotLabel(s, i18n.language)} · {offer.doctorName}
            {s.index === offer.chosenIndex && <span className="text-xs text-caution">{t("voice.bookingRequests.patientsPick")}</span>}
          </Label>
        ))}
      </RadioGroup>
      {offer.replacesAppointment && (
        <Label className="font-normal">
          <Checkbox checked={cancelOld} onCheckedChange={setCancelOld} />
          {t("voice.bookingRequests.cancelOld", { id: offer.replacesAppointment })}
        </Label>
      )}
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onClose}>
          {t("voice.booking.cancel")}
        </Button>
        <Button size="sm" disabled={!slot || saving} onClick={() => void confirm()}>
          {saving ? <Spinner size={null} className="text-current" /> : <CalendarCheck />}
          {t("voice.bookingRequests.book")}
        </Button>
      </DialogFooter>
    </>
  )
}
