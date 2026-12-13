import { Pencil } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { LANGUAGES } from "@/i18n/languages"
import { toast } from "@/lib/toast"
import { CONDITIONS } from "./new-patient-dialog"
import { updateOrQueue } from "./offline-patients"
import { QUEUE_STATUSES, type PatientRow, type QueueStatus } from "./patients-api"
import { PRIORITY_OPTIONS } from "./queue-meta"

/** "+91 98765 43210" → "9876543210"; "" when nothing was typed. */
const digits = (phone: string) => phone.replace(/\D/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "")

/**
 * Edit everything about a patient that staff entered: details, language, health and the queue.
 * What Samvad recorded (the patient's own words, the intake recording) and the history (visits,
 * registration, consent) are kept as they are.
 */
export function EditPatientButton({ patient, onSaved }: { patient: PatientRow; onSaved: (p: PatientRow) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="icon" variant="outline" onClick={() => setOpen(true)} aria-label={t("editPatient.button")} title={t("editPatient.button")}>
        <Pencil aria-hidden="true" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto pb-0 sm:max-w-lg">
          {open && <EditForm patient={patient} onDone={() => setOpen(false)} onSaved={onSaved} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function EditForm({ patient, onDone, onSaved }: { patient: PatientRow; onDone: () => void; onSaved: (p: PatientRow) => void }) {
  const { t } = useTranslation()
  const [d, setD] = useState({
    full_name: patient.full_name,
    age: String(patient.age),
    sex: patient.sex,
    phone: patient.phone ?? "",
    language: patient.language,
    can_read: patient.can_read,
    companion: patient.companion,
    allergies: patient.allergies ?? "",
    conditions: patient.conditions,
    medicines: patient.medicines ?? "",
    reason: patient.reason ?? "",
    clinic: patient.clinic ?? "",
    priority: (patient.priority ?? "none") as string,
    queue_status: patient.queue_status,
  })
  const set = <K extends keyof typeof d>(key: K, value: (typeof d)[K]) => setD((x) => ({ ...x, [key]: value }))
  const [saving, setSaving] = useState(false)
  const [tried, setTried] = useState(false)

  const age = Number(d.age)
  const phone = digits(d.phone)
  const errors = {
    full_name: !d.full_name.trim() ? t("editPatient.nameRequired") : null,
    age: d.age === "" || !Number.isInteger(age) || age < 0 || age > 130 ? t("editPatient.ageInvalid") : null,
    phone: phone && !/^[6-9]\d{9}$/.test(phone) ? t("editPatient.phoneInvalid") : null,
  }
  const invalid = Object.values(errors).some(Boolean)

  const save = async () => {
    setTried(true)
    if (invalid) return
    setSaving(true)
    try {
      const saved = await updateOrQueue(patient, {
        full_name: d.full_name.trim(),
        age,
        sex: d.sex,
        phone: phone || null,
        language: d.language,
        can_read: d.can_read,
        companion: d.companion,
        allergies: d.allergies.trim() || null,
        conditions: d.conditions,
        medicines: d.medicines.trim() || null,
        reason: d.reason.trim() || null,
        clinic: d.clinic.trim() || null,
        priority: d.priority === "none" ? null : (d.priority as PatientRow["priority"]),
        queue_status: d.queue_status,
      })
      onSaved(saved)
      if (saved.pending) toast.info(t("sync.savedOffline"))
      else toast.success(t("editPatient.saved", { name: saved.full_name }))
      onDone()
    } catch (err) {
      toast.error(t("editPatient.error", { message: (err as Error).message }))
      setSaving(false)
    }
  }

  const error = (key: keyof typeof errors) => (tried && errors[key] ? <FieldError className="text-xs">{errors[key]}</FieldError> : null)

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("editPatient.title", { name: patient.full_name })}</DialogTitle>
        <DialogDescription className="sr-only">{t("editPatient.title", { name: patient.full_name })}</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="flex flex-col gap-5">
          <Group title={t("newPatient.step.details")}>
            <Field className="gap-1.5" data-invalid={(tried && !!errors.full_name) || undefined}>
              <FloatingLabelInput label={t("auth.fullName")} id="ep-name" maxLength={80} value={d.full_name} onChange={(e) => set("full_name", e.target.value)} />
              {error("full_name")}
            </Field>
            <div className="grid grid-cols-[6rem_1fr] items-start gap-3">
              <Field className="gap-1.5" data-invalid={(tried && !!errors.age) || undefined}>
                <FloatingLabelInput
                  label={t("newPatient.age")}
                  id="ep-age"
                  inputMode="numeric"
                  value={d.age}
                  onChange={(e) => set("age", e.target.value.replace(/\D/g, "").slice(0, 3))}
                />
                {error("age")}
              </Field>
              <FieldSet className="gap-1.5">
                <FieldLegend variant="label" className="mb-0">
                  {t("newPatient.sex")}
                </FieldLegend>
                <RadioGroup value={d.sex} onValueChange={(v) => set("sex", v as PatientRow["sex"])} className="flex h-8 items-center gap-4">
                  {(["F", "M", "O"] as const).map((s) => (
                    <Label key={s} className="font-normal">
                      <RadioGroupItem value={s} />
                      {t(`patients.sex.${s}`)}
                    </Label>
                  ))}
                </RadioGroup>
              </FieldSet>
            </div>
            <Field className="gap-1.5" data-invalid={(tried && !!errors.phone) || undefined}>
              <FloatingLabelInput label={t("newPatient.phone")} id="ep-phone" type="tel" inputMode="tel" autoComplete="off" value={d.phone} onChange={(e) => set("phone", e.target.value)} />
              {error("phone")}
            </Field>
          </Group>

          <Group title={t("newPatient.step.language")}>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="ep-language">{t("newPatient.language")}</FieldLabel>
              <Select value={d.language} onValueChange={(v) => v && set("language", v as string)} items={LANGUAGES.map((l) => ({ value: l.code, label: l.englishName }))}>
                <SelectTrigger id="ep-language" className="w-full rounded-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {LANGUAGES.map((l) => (
                    <SelectItem key={l.code} value={l.code}>
                      {l.englishName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Field orientation="horizontal" className="w-auto">
                <Checkbox id="ep-read" checked={d.can_read} onCheckedChange={(v) => set("can_read", v === true)} />
                <FieldLabel htmlFor="ep-read" className="font-normal">
                  {t("newPatient.canRead")}
                </FieldLabel>
              </Field>
              <Field orientation="horizontal" className="w-auto">
                <Checkbox id="ep-companion" checked={d.companion} onCheckedChange={(v) => set("companion", v === true)} />
                <FieldLabel htmlFor="ep-companion" className="font-normal">
                  {t("newPatient.companion")}
                </FieldLabel>
              </Field>
            </div>
          </Group>

          <Group title={t("newPatient.step.health")}>
            <FloatingLabelInput label={t("newPatient.allergies")} id="ep-allergies" maxLength={500} autoComplete="off" value={d.allergies} onChange={(e) => set("allergies", e.target.value)} />
            <FieldSet className="gap-2">
              <FieldLegend variant="label" className="mb-0">
                {t("newPatient.conditions")}
              </FieldLegend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CONDITIONS.map((c) => (
                  <Field key={c} orientation="horizontal">
                    <Checkbox
                      id={`ep-c-${c}`}
                      checked={d.conditions.includes(c)}
                      onCheckedChange={(v) => set("conditions", v === true ? [...d.conditions, c] : d.conditions.filter((x) => x !== c))}
                    />
                    <FieldLabel htmlFor={`ep-c-${c}`} className="font-normal">
                      {t(`newPatient.condition.${c}`)}
                    </FieldLabel>
                  </Field>
                ))}
              </div>
            </FieldSet>
            <FloatingLabelInput label={t("newPatient.medicines")} id="ep-medicines" maxLength={500} autoComplete="off" value={d.medicines} onChange={(e) => set("medicines", e.target.value)} />
          </Group>

          <Group title={t("patientDetail.record")}>
            <FloatingLabelInput label={t("queue.col.reason")} id="ep-reason" maxLength={200} value={d.reason} onChange={(e) => set("reason", e.target.value)} />
            <FloatingLabelInput label={t("queue.clinic")} id="ep-clinic" maxLength={80} value={d.clinic} onChange={(e) => set("clinic", e.target.value)} />
            <FieldSet className="gap-1.5">
              <FieldLegend variant="label" className="mb-0">
                {t("queue.priorityLabel")}
              </FieldLegend>
              <RadioGroup value={d.priority} onValueChange={(v) => set("priority", v as string)} className="flex flex-wrap gap-x-4 gap-y-2">
                {PRIORITY_OPTIONS.map((o) => (
                  <Label key={o} className="font-normal">
                    <RadioGroupItem value={o} />
                    {t(`queue.priority.${o}`)}
                  </Label>
                ))}
              </RadioGroup>
            </FieldSet>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="ep-status">{t("queue.col.status")}</FieldLabel>
              <Select
                value={d.queue_status}
                onValueChange={(v) => v && set("queue_status", v as QueueStatus)}
                items={QUEUE_STATUSES.map((s) => ({ value: s, label: t(`queue.status.${s}`) }))}
              >
                <SelectTrigger id="ep-status" className="w-full rounded-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {QUEUE_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`queue.status.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </Group>
        </div>

        <DialogFooter className="sticky bottom-0 mt-4 mb-0 bg-popover">
          <Button type="button" variant="outline" size="sm" onClick={onDone}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving && <Spinner size={null} className="text-current" />}
            {t("queue.save")}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <FieldGroup className="gap-3">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </FieldGroup>
  )
}
