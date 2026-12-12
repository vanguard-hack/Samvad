import { CalendarClock, ChevronRight, FileText, Phone, PhoneOff } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { getLanguage } from "@/i18n/languages"
import { toast } from "@/lib/toast"
import { BookingCallForm } from "./booking-call-dialog"
import { ReadbackCallForm } from "./readback-call-dialog"
import {
  CALL_LANGUAGES,
  CALL_PURPOSES,
  getCallPreferences,
  OPT_IN_TEXT_VERSION,
  saveOptIn,
  stopCalls,
  type CallPreferencesView,
  type CallPurpose,
} from "./voice-api"

type Kind = Extract<CallPurpose, "booking" | "prescription_readback">
type Step = { at: "choose" } | { at: "agree"; kind: Kind } | { at: "call"; kind: Kind }

/**
 * "Call patient": the Vyora agent calls the patient from the clinic's Vyora number, never the
 * doctor's own phone. Staff pick what the call is for (offer appointment slots, or read back the
 * prescription). The first time, staff read the agreement to the patient and tick that they agreed.
 */
export function CallPatientButton({ patientId, onPlaced, defaultOpen = false }: { patientId: string; onPlaced?: () => void; defaultOpen?: boolean }) {
  const { t } = useTranslation()
  // defaultOpen: the voice assistant sent staff here to record the patient's agreement to calls.
  const [open, setOpen] = useState(defaultOpen)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Phone />
        {t("patientDetail.call")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-lg">
          {open && <CallPatientFlow patientId={patientId} onDone={() => setOpen(false)} onPlaced={onPlaced} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function CallPatientFlow({ patientId, onDone, onPlaced }: { patientId: string; onDone: () => void; onPlaced?: () => void }) {
  const { t } = useTranslation()
  const [view, setView] = useState<CallPreferencesView | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [step, setStep] = useState<Step>({ at: "choose" })
  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getCallPreferences(patientId, controller.signal)
      .then(setView)
      .catch((err) => !controller.signal.aborted && setFailed((err as Error).message))
    return () => controller.abort()
  }, [patientId])

  const prefs = view?.preferences?.optedIn ? view.preferences : null
  const agreedTo = (kind: Kind) => !!prefs?.purposes.includes(kind)

  if (step.at === "call") {
    return step.kind === "booking" ? (
      <BookingCallForm target={{ patientId }} onDone={onDone} onPlaced={onPlaced} />
    ) : (
      <ReadbackCallForm target={{ patientId }} onDone={onDone} onPlaced={onPlaced} />
    )
  }
  if (step.at === "agree" && view) {
    return (
      <AgreementStep
        patientId={patientId}
        view={view}
        kind={step.kind}
        onBack={() => setStep({ at: "choose" })}
        onAgreed={(saved) => {
          setView({ ...view, preferences: saved })
          setStep({ at: "call", kind: step.kind })
        }}
      />
    )
  }

  const pick = (kind: Kind) => setStep(agreedTo(kind) ? { at: "call", kind } : { at: "agree", kind })

  const stop = async () => {
    setStopping(true)
    try {
      const saved = await stopCalls(patientId)
      setView((v) => v && { ...v, preferences: saved })
      toast.success(t("voice.callPatient.stopped"))
    } catch (err) {
      toast.error(t("voice.prefs.saveError", { message: (err as Error).message }))
    } finally {
      setStopping(false)
    }
  }

  const options: { kind: Kind; icon: typeof Phone; title: string; hint: string }[] = [
    { kind: "booking", icon: CalendarClock, title: t("voice.callPatient.booking"), hint: t("voice.callPatient.bookingHint") },
    { kind: "prescription_readback", icon: FileText, title: t("voice.callPatient.readback"), hint: t("voice.callPatient.readbackHint") },
  ]

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("voice.callPatient.title")}</DialogTitle>
        <DialogDescription>{t("voice.callPatient.hint")}</DialogDescription>
      </DialogHeader>
      {failed ? (
        <p role="alert" className="text-sm text-danger">{failed}</p>
      ) : !view ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <ul className="flex flex-col gap-2">
          {options.map(({ kind, icon: Icon, title, hint }) => (
            <li key={kind}>
              <button
                type="button"
                onClick={() => pick(kind)}
                className="flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-start transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">{title}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <DialogFooter className="sm:justify-between">
        {prefs ? (
          <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={stopping} onClick={() => void stop()}>
            {stopping ? <Spinner size={null} className="text-current" /> : <PhoneOff />}
            {t("voice.callPatient.stop")}
          </Button>
        ) : (
          <span />
        )}
        <Button variant="outline" size="sm" onClick={onDone}>
          {t("voice.booking.cancel")}
        </Button>
      </DialogFooter>
    </>
  )
}

/** Read the agreement to the patient and tick that they agreed. Saved, so later calls skip this. */
function AgreementStep({
  patientId,
  view,
  kind,
  onBack,
  onAgreed,
}: {
  patientId: string
  view: CallPreferencesView
  kind: Kind
  onBack: () => void
  onAgreed: (saved: NonNullable<CallPreferencesView["preferences"]>) => void
}) {
  const { t } = useTranslation()
  const current = view.preferences?.optedIn ? view.preferences : null
  const callable = (code: string | null | undefined): code is string => !!code && (CALL_LANGUAGES as readonly string[]).includes(code)
  const [language, setLanguage] = useState(current?.callLanguage ?? (callable(view.patientLanguage) ? view.patientLanguage : ""))
  const [agreed, setAgreed] = useState(false)
  const [saving, setSaving] = useState(false)

  const phone = (current?.callPhone ?? view.patientPhone ?? "").replace(/\D/g, "").slice(-10)
  const phoneOk = /^[6-9]\d{9}$/.test(phone)
  const ready = agreed && phoneOk && callable(language)

  const save = async () => {
    setSaving(true)
    try {
      const purposes = new Set<CallPurpose>([...(current?.purposes ?? []), kind])
      const saved = await saveOptIn(patientId, {
        optedIn: true,
        optInMethod: current?.optInMethod ?? "verbal_in_clinic",
        optInTextVersion: OPT_IN_TEXT_VERSION,
        // Exactly what the dialog showed, stored with the agreement.
        optInText: t("voice.optIn.script"),
        purposes: CALL_PURPOSES.filter((p) => purposes.has(p)),
        callPhone: phone,
        callLanguage: language,
        preferredTime: null,
      })
      onAgreed(saved)
    } catch (err) {
      toast.error(t("voice.prefs.saveError", { message: (err as Error).message }))
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("voice.optIn.title")}</DialogTitle>
        <DialogDescription>{t("voice.optIn.hint")}</DialogDescription>
      </DialogHeader>
      <blockquote className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm leading-relaxed">{t("voice.optIn.script")}</blockquote>

      {/* The patient's own language may have no Vyora voice: ask for one they understand, never a silent stand-in. */}
      {!callable(current?.callLanguage) && !callable(view.patientLanguage) && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor="agree-language">{t("voice.prefs.language")}</FieldLabel>
          <Select value={language} onValueChange={(v) => setLanguage(v as string)} items={CALL_LANGUAGES.map((c) => ({ value: c, label: getLanguage(c).englishName }))}>
            <SelectTrigger id="agree-language" className="w-full rounded-sm">
              <SelectValue placeholder={t("voice.optIn.pickLanguage")} />
            </SelectTrigger>
            <SelectContent>
              {CALL_LANGUAGES.map((c) => (
                <SelectItem key={c} value={c}>
                  {getLanguage(c).englishName} · {getLanguage(c).nativeName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-caution">{t("voice.optIn.noVoice")}</p>
        </Field>
      )}
      {!phoneOk && <p role="alert" className="text-sm text-danger">{t("voice.callPatient.badPhone")}</p>}

      <Label className="items-start font-normal">
        <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={setAgreed} />
        {t("voice.optIn.confirm")}
      </Label>

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onBack}>
          {t("voice.callPatient.back")}
        </Button>
        <Button size="sm" disabled={!ready || saving} onClick={() => void save()}>
          {saving && <Spinner size={null} className="text-current" />}
          {t("voice.callPatient.agreeAndContinue")}
        </Button>
      </DialogFooter>
    </>
  )
}
