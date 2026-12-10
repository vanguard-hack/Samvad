import { PhoneCall, PhoneOff } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { maskPhone } from "@/features/patients/patients-api"
import { getLanguage } from "@/i18n/languages"
import { toast } from "@/lib/toast"
import { BookingCallButton } from "./booking-call-dialog"
import { ReadbackCallButton } from "./readback-call-dialog"
import {
  CALL_LANGUAGES,
  CALL_PURPOSES,
  getCallPreferences,
  listCalls,
  OPT_IN_TEXT_VERSION,
  saveOptIn,
  stopCalls,
  type CallPreferencesView,
  type CallPurpose,
  type OptInMethod,
  type VoiceCall,
} from "./voice-api"

/**
 * The patient's phone-call opt-in (automated calls from Samvad through Vyora). Kept apart from
 * recording consent: a patient can agree to one and not the other. Stopping calls always works.
 */
export function CallPreferencesSection({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<CallPreferencesView | null>(null)
  const [calls, setCalls] = useState<VoiceCall[]>([])
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getCallPreferences(patientId, controller.signal)
      .then(setView)
      .catch(() => !controller.signal.aborted && setFailed(true))
    listCalls({ patientId, limit: 5 }, controller.signal)
      .then(setCalls)
      .catch(() => {})
    return () => controller.abort()
  }, [patientId])

  const prefs = view?.preferences
  const optedIn = !!prefs?.optedIn
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(i18n.language, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—"

  const stop = async () => {
    setStopping(true)
    try {
      const saved = await stopCalls(patientId)
      setView((v) => v && { ...v, preferences: saved })
      toast.success(t("voice.prefs.stopped"))
    } catch (err) {
      toast.error(t("voice.prefs.saveError", { message: (err as Error).message }))
    } finally {
      setStopping(false)
    }
  }

  return (
    <section className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[11rem_1fr]">
      <div>
        <h2 className="text-sm font-semibold">{t("voice.prefs.title")}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("voice.prefs.hint")}</p>
      </div>

      {failed ? (
        <p className="text-sm text-muted-foreground">{t("voice.prefs.unavailable")}</p>
      ) : !view ? (
        <Skeleton className="h-10 w-full max-w-md" />
      ) : (
        <div className="flex flex-col gap-3">
          {optedIn && prefs ? (
            <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
              <Item label={t("voice.prefs.status")}>
                <span className="inline-flex items-center gap-1.5 text-success">
                  <PhoneCall className="size-3.5" aria-hidden="true" />
                  {t("voice.prefs.optedIn")}
                </span>
              </Item>
              <Item label={t("voice.prefs.purposes")}>{prefs.purposes.map((p) => t(`voice.purpose.${p}`)).join(", ")}</Item>
              <Item label={t("voice.prefs.phone")}>
                <span className="tabular-nums">{maskPhone(prefs.callPhone)}</span>
              </Item>
              <Item label={t("voice.prefs.language")}>
                {getLanguage(prefs.callLanguage ?? "en").englishName}
                <LanguageWarning language={prefs.callLanguage} view={view} />
              </Item>
              <Item label={t("voice.prefs.time")}>{prefs.preferredTime?.slice(0, 5) ?? t("voice.prefs.anyTime")}</Item>
              <Item label={t("voice.prefs.agreed")}>
                {when(prefs.optedInAt)} · {t(`voice.method.${prefs.optInMethod ?? "verbal_in_clinic"}`)}
              </Item>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">
              {prefs?.optedOutAt
                ? t(prefs.optOutSource === "patient_on_call" ? "voice.prefs.optedOutOnCall" : "voice.prefs.optedOut", { when: when(prefs.optedOutAt) })
                : t("voice.prefs.none")}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={optedIn ? "outline" : "default"} onClick={() => setEditing(true)}>
              <PhoneCall />
              {optedIn ? t("voice.prefs.change") : t("voice.prefs.record")}
            </Button>
            {optedIn && <BookingCallButton target={{ patientId }} />}
            {optedIn && <ReadbackCallButton target={{ patientId }} />}
            {optedIn && (
              <Button size="sm" variant="outline" className="text-destructive" disabled={stopping} onClick={() => void stop()}>
                {stopping ? <Spinner size={null} className="text-current" /> : <PhoneOff />}
                {t("voice.prefs.stop")}
              </Button>
            )}
          </div>

          {calls.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-xs text-muted-foreground">{t("voice.prefs.recentCalls")}</h3>
              <ul className="flex flex-col divide-y rounded-md border text-sm">
                {calls.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                    <span className="tabular-nums text-muted-foreground">{when(c.createdAt)}</span>
                    <span>{t(`voice.purpose.${c.purpose}`)}</span>
                    <span className="font-medium">{t(`voice.status.${c.status}`)}</span>
                    {(c.blockedReason || c.outcome) && (
                      <span className="basis-full text-xs text-muted-foreground">
                        {c.blockedReason ?? t(`voice.outcome.${c.outcome}`)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <Link to="/phone-calls" className="w-fit text-xs text-primary hover:underline">
                {t("voice.prefs.allCalls")}
              </Link>
            </div>
          )}
        </div>
      )}

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto pb-0 sm:max-w-lg">
          {editing && view && (
            <OptInForm
              patientId={patientId}
              view={view}
              onClose={() => setEditing(false)}
              onSaved={(saved) => setView((v) => v && { ...v, preferences: saved })}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

/** No enabled agent → no calls at all in that language; agent but unreviewed wording → not live yet. */
function LanguageWarning({ language, view }: { language: string | null; view: CallPreferencesView }) {
  const { t } = useTranslation()
  if (!language || view.callableLanguages.includes(language)) return null
  const key = view.agentLanguages.includes(language) ? "voice.prefs.languageNotLive" : "voice.prefs.languageNoAgent"
  return <span className="block text-xs text-caution">{t(key)}</span>
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  )
}

function OptInForm({
  patientId,
  view,
  onClose,
  onSaved,
}: {
  patientId: string
  view: CallPreferencesView
  onClose: () => void
  onSaved: (saved: NonNullable<CallPreferencesView["preferences"]>) => void
}) {
  const { t } = useTranslation()
  const current = view.preferences?.optedIn ? view.preferences : null
  const defaultLanguage = (CALL_LANGUAGES as readonly string[]).includes(view.patientLanguage) ? view.patientLanguage : ""
  const [method, setMethod] = useState<OptInMethod>(current?.optInMethod ?? "verbal_in_clinic")
  const [purposes, setPurposes] = useState<CallPurpose[]>(current?.purposes ?? ["medicine_reminder", "follow_up"])
  const [phone, setPhone] = useState((current?.callPhone ?? view.patientPhone ?? "").replace(/^\+91/, ""))
  const [language, setLanguage] = useState(current?.callLanguage ?? defaultLanguage)
  const [time, setTime] = useState(current?.preferredTime?.slice(0, 5) ?? "")
  const [agreed, setAgreed] = useState(false)
  const [saving, setSaving] = useState(false)

  const digits = phone.replace(/\D/g, "")
  const phoneOk = /^[6-9]\d{9}$/.test(digits)
  const timeOk = !time || (time >= "09:30" && time <= "20:30")
  const ready = agreed && purposes.length > 0 && phoneOk && !!language && timeOk
  // The patient's own language may have no Vyora voice: say so instead of silently picking another.
  const noVoice = !(CALL_LANGUAGES as readonly string[]).includes(view.patientLanguage)

  const toggle = (p: CallPurpose, on: boolean) => setPurposes((list) => (on ? [...list, p] : list.filter((x) => x !== p)))

  const submit = async () => {
    setSaving(true)
    try {
      const saved = await saveOptIn(patientId, {
        optedIn: true,
        optInMethod: method,
        optInTextVersion: OPT_IN_TEXT_VERSION,
        // Exactly what the dialog showed, stored with the agreement.
        optInText: t("voice.optIn.script"),
        purposes: CALL_PURPOSES.filter((p) => purposes.includes(p)),
        callPhone: digits,
        callLanguage: language,
        preferredTime: time || null,
      })
      onSaved(saved)
      toast.success(t("voice.prefs.saved"))
      onClose()
    } catch (err) {
      toast.error(t("voice.prefs.saveError", { message: (err as Error).message }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("voice.optIn.title")}</DialogTitle>
        <DialogDescription>{t("voice.optIn.hint")}</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) void submit()
        }}
      >
        <FieldGroup className="gap-4">
          <blockquote className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm leading-relaxed">
            {t("voice.optIn.script")}
          </blockquote>

          <FieldSet className="gap-1.5">
            <FieldLegend variant="label" className="mb-0">
              {t("voice.optIn.purposes")}
            </FieldLegend>
            <div className="grid gap-2 sm:grid-cols-2">
              {CALL_PURPOSES.map((p) => (
                <Label key={p} className="font-normal">
                  <Checkbox checked={purposes.includes(p)} onCheckedChange={(on) => toggle(p, on)} />
                  {t(`voice.purpose.${p}`)}
                </Label>
              ))}
            </div>
          </FieldSet>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1.5">
              <FloatingLabelInput
                label={t("voice.prefs.phone")}
                id="call-phone"
                inputMode="tel"
                maxLength={14}
                value={phone}
                aria-invalid={!!phone && !phoneOk}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field className="gap-1.5">
              <FloatingLabelInput
                label={t("voice.prefs.time")}
                id="call-time"
                type="time"
                min="09:30"
                max="20:30"
                value={time}
                aria-invalid={!timeOk}
                onChange={(e) => setTime(e.target.value)}
              />
            </Field>
          </div>

          <Field className="gap-1.5">
            <FieldLabel htmlFor="call-language">{t("voice.prefs.language")}</FieldLabel>
            <Select
              value={language}
              onValueChange={(v) => setLanguage(v as string)}
              items={CALL_LANGUAGES.map((c) => ({ value: c, label: getLanguage(c).englishName }))}
            >
              <SelectTrigger id="call-language" className="w-full rounded-sm">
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
            {noVoice && <FieldDescription className="text-xs text-caution">{t("voice.optIn.noVoice")}</FieldDescription>}
            <FieldDescription className="text-xs">
              <LanguageWarning language={language || null} view={view} />
            </FieldDescription>
          </Field>

          <FieldSet className="gap-1.5">
            <FieldLegend variant="label" className="mb-0">
              {t("voice.optIn.method")}
            </FieldLegend>
            <RadioGroup value={method} onValueChange={(v) => setMethod(v as OptInMethod)} className="flex flex-wrap gap-x-4 gap-y-2">
              {(["verbal_in_clinic", "written"] as const).map((m) => (
                <Label key={m} className="font-normal">
                  <RadioGroupItem value={m} />
                  {t(`voice.method.${m}`)}
                </Label>
              ))}
            </RadioGroup>
          </FieldSet>

          <Label className="items-start font-normal">
            <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={setAgreed} />
            {t("voice.optIn.confirm")}
          </Label>
        </FieldGroup>

        <DialogFooter className="mt-4 mb-0">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={!ready || saving}>
            {saving && <Spinner size={null} className="text-current" />}
            {t("voice.optIn.save")}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}
