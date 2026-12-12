import { ArrowDown, ArrowUp, Eye, FilePlus2, Languages, LockOpen, Plus, RefreshCw, Save, Trash2, TriangleAlert } from "lucide-react"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PrescriptionPreview } from "@/features/prescriptions/prescription-preview"
import { PrescriptionStatusBadge } from "@/features/prescriptions/prescription-status-badge"
import {
  approvePrescription,
  DURATION_UNITS,
  FREQUENCIES,
  generatePrescription,
  getPrescription,
  isCounted,
  LIMITS,
  reopenPrescription,
  ROUTES,
  savePrescription,
  type DurationUnit,
  type Frequency,
  type MedicineFields,
  type MedicineText,
  type PrescriptionEdit,
  type PrescriptionView,
  type Route,
} from "@/features/prescriptions/prescriptions-api"
import { errorText } from "@/features/reports/reports-api"
import { ApiError } from "@/lib/api"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import { SkeletonList } from "@/components/loading-skeletons"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"
import { FloatingLabelTextarea } from "@/components/ui/floating-label-textarea"
import { ViewOnlyNote } from "@/features/reports/view-only-note"

/** A medicine while it is typed: everything is text, choices may still be empty. */
interface Row {
  key: string
  name: string
  dosage: string
  frequency: Frequency | ""
  frequencyOther: string
  durationValue: string
  durationUnit: DurationUnit | ""
  route: Route | ""
  routeOther: string
  instructions: string
  notes: string
}
interface Form {
  medicines: Row[]
  doctorNotes: string
  followUpDate: string
  followUpInstructions: string
}

const newRow = (): Row => ({
  key: crypto.randomUUID(), name: "", dosage: "", frequency: "", frequencyOther: "", durationValue: "", durationUnit: "days",
  route: "oral", routeOther: "", instructions: "", notes: "",
})
const toForm = (view: PrescriptionView): Form => {
  const p = view.prescription
  return {
    medicines: p
      ? p.medicines.map((m) => ({
          key: m.id, name: m.name, dosage: m.dosage, frequency: m.frequency, frequencyOther: m.frequencyOther ?? "",
          durationValue: m.durationValue?.toString() ?? "", durationUnit: m.durationUnit, route: m.route, routeOther: m.routeOther ?? "",
          instructions: m.instructions ?? "", notes: m.notes ?? "",
        }))
      : [newRow()],
    doctorNotes: p?.doctorNotes ?? "",
    followUpDate: p?.followUpDate ?? "",
    followUpInstructions: p?.followUpInstructions ?? "",
  }
}
/** What counts as a change: the content, not the row keys. */
const contentOf = (form: Form) => JSON.stringify({ ...form, medicines: form.medicines.map((m) => ({ ...m, key: undefined })) })
const orNull = (text: string) => text.trim() || null

/** Fields of a medicine still missing or not allowed. */
function problems(m: Row): (keyof Row)[] {
  const out: (keyof Row)[] = []
  if (!m.name.trim()) out.push("name")
  if (!m.dosage.trim()) out.push("dosage")
  if (!m.frequency) out.push("frequency")
  if (m.frequency === "other" && !m.frequencyOther.trim()) out.push("frequencyOther")
  if (!m.durationUnit) out.push("durationUnit")
  const n = Number(m.durationValue)
  if (isCounted(m.durationUnit) && !(/^\d+$/.test(m.durationValue.trim()) && n >= 1 && n <= 365)) out.push("durationValue")
  if (!m.route) out.push("route")
  if (m.route === "other" && !m.routeOther.trim()) out.push("routeOther")
  return out
}

/** Only called when `problems` is empty for every row. */
const toFields = (m: Row): MedicineFields => ({
  name: m.name.trim(),
  dosage: m.dosage.trim(),
  frequency: m.frequency as Frequency,
  frequencyOther: m.frequency === "other" ? orNull(m.frequencyOther) : null,
  durationValue: isCounted(m.durationUnit) ? Number(m.durationValue) : null,
  durationUnit: m.durationUnit as DurationUnit,
  route: m.route as Route,
  routeOther: m.route === "other" ? orNull(m.routeOther) : null,
  instructions: orNull(m.instructions),
  notes: orNull(m.notes),
})

type Props = {
  appointmentId: string
  onStatus?: (status: "draft" | "approved" | null) => void
  onDirty?: (dirty: boolean) => void
  /** Another doctor's visit: shown, never changed (only the doctor who booked it writes it). */
  readOnly?: boolean
}
type Busy = "save" | "generate" | "reopen" | null

/** Loads an appointment's prescription and lets the doctor write, review and approve it. */
export function PrescriptionEditor({ appointmentId, onStatus, onDirty, readOnly = false }: Props) {
  const { t } = useTranslation()
  const [view, setView] = useState<PrescriptionView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getPrescription(appointmentId, controller.signal)
      .then((v) => !controller.signal.aborted && setView(v))
      .catch((err) => !controller.signal.aborted && setError(errorText(err)))
    return () => controller.abort()
  }, [appointmentId, attempt])

  const reload = useCallback(() => {
    setView(null)
    setError(null)
    setAttempt((n) => n + 1)
  }, [])

  if (error)
    return (
      <div role="alert" className="flex items-center gap-2 text-sm text-danger">
        <span className="flex-1">{t("prescription.loadError", { message: error })}</span>
        <Button variant="outline" size="sm" onClick={reload}>
          <RefreshCw />
          {t("prescription.reload")}
        </Button>
      </div>
    )
  if (!view)
    return (
      <SkeletonList rows={4} className="py-4" />
    )
  if (readOnly && !view.prescription)
    return (
      <p className="rounded-sm border border-dashed px-3 py-2 text-sm text-muted-foreground">
        {t("patientHistory.noPrescriptionOther", { doctor: view.doctor.name })}
      </p>
    )
  return (
    <Editor
      // A reload starts again from what is saved.
      key={attempt}
      appointmentId={appointmentId}
      view={view}
      onView={(next) => {
        setView(next)
        onStatus?.(next.prescription?.status ?? null)
      }}
      onDirty={onDirty}
      onReload={reload}
      readOnly={readOnly}
    />
  )
}

type EditorProps = {
  appointmentId: string
  view: PrescriptionView
  onView: (view: PrescriptionView) => void
  onDirty?: (dirty: boolean) => void
  onReload: () => void
  readOnly: boolean
}

function Editor({ appointmentId, view, onView, onDirty, onReload, readOnly }: EditorProps) {
  const { t, i18n } = useTranslation()
  const p = view.prescription
  const [form, setForm] = useState<Form>(() => toForm(view))
  const [saved, setSaved] = useState(() => contentOf(toForm(view)))
  const [busy, setBusy] = useState<Busy>(null)
  const [checked, setChecked] = useState(false) // show what is missing after the first try to save
  const [preview, setPreview] = useState(false)

  const approved = p?.status === "approved"
  const cancelled = view.appointment.status === "cancelled"
  const locked = approved || cancelled || readOnly || busy !== null
  const dirty = contentOf(form) !== saved
  const language = view.language === "en" ? null : getLanguage(view.language)
  const incomplete = form.medicines.some((m) => problems(m).length > 0)
  const ready = !!p && !dirty && (view.language === "en" || !!p.translation)

  useEffect(() => {
    onDirty?.(dirty)
    return () => onDirty?.(false)
  }, [dirty, onDirty])

  const accept = (next: PrescriptionView) => {
    const nextForm = toForm(next)
    setForm(nextForm)
    setSaved(contentOf(nextForm))
    onView(next)
  }
  // Outcomes are toasts; `working` shows a loading toast while the action runs.
  const run = async (kind: Busy, action: () => Promise<void>, working?: string) => {
    setBusy(kind)
    const id = working ? toast.loading(working) : null
    try {
      await action()
      if (id) toast.dismiss(id)
    } catch (err) {
      // The saved prescription moved on (another tab, or approved there): only reloading helps.
      const conflict = err instanceof ApiError && (err.status === 409 || err.status === 404)
      const action = conflict
        ? { label: t("prescription.reload"), onClick: (shown: { id: string }) => { toast.dismiss(shown.id); onReload() } }
        : undefined
      if (id) toast.update(id, { status: "error", title: errorText(err), duration: 7000, action })
      else toast.error(errorText(err), { action })
    } finally {
      setBusy(null)
    }
  }
  const write = async (): Promise<PrescriptionView> => {
    const edit: PrescriptionEdit = {
      version: p?.version ?? null,
      medicines: form.medicines.map(toFields),
      doctorNotes: orNull(form.doctorNotes),
      followUpDate: form.followUpDate || null,
      followUpInstructions: orNull(form.followUpInstructions),
    }
    const next = await savePrescription(appointmentId, edit)
    accept(next)
    return next
  }
  /** False (and the missing fields are marked) when a medicine is not complete. */
  const complete = () => {
    setChecked(true)
    if (incomplete) toast.error(t("prescription.incomplete"))
    return !incomplete
  }
  const save = () => {
    if (!complete()) return
    void run("save", async () => {
      await write()
      toast.success(t("prescription.saved"))
    })
  }
  const generate = () => {
    if (!complete()) return
    if (!form.medicines.length) return void toast.error(t("prescription.noMedicines"))
    void run(
      "generate",
      async () => {
        const current = dirty || !p ? await write() : view
        if (!current.prescription) return
        accept(await generatePrescription(appointmentId, current.prescription.version))
        setPreview(true)
      },
      language ? t("prescription.generating", { language: language.englishName }) : undefined,
    )
  }

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
  }
  const setMedicine = (key: string, change: Partial<Row>) =>
    set("medicines", form.medicines.map((m) => (m.key === key ? { ...m, ...change } : m)))
  const move = (index: number, by: -1 | 1) => {
    const list = [...form.medicines]
    const [row] = list.splice(index, 1)
    list.splice(index + by, 0, row)
    set("medicines", list)
  }

  return (
    <div className="flex flex-col gap-4">
      {readOnly && <ViewOnlyNote doctor={view.doctor.name} />}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <PrescriptionStatusBadge status={p?.status} />
        {approved && p.approvedAt && (
          <span className="text-xs text-muted-foreground">
            {t("prescription.approvedBy", { initials: p.approvedInitials, when: new Date(p.approvedAt).toLocaleString(i18n.language) })}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{t("prescription.manual")}</span>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-sm border bg-muted/30 p-3 text-sm sm:grid-cols-3">
        <Fact label={t("report.patient")}>
          {view.patient.name} · <span className="font-mono text-xs">{view.patient.code}</span>
        </Fact>
        <Fact label={t("consultations.dialog.doctorName")}>{view.doctor.name}</Fact>
        <Fact label={t("prescription.qualifications")}>
          {view.doctor.qualifications ?? <span className="text-caution">{t("prescription.noQualifications")}</span>}
        </Fact>
      </dl>
      {view.patientAllergies && (
        <p className="flex items-start gap-2 rounded-sm border border-caution/40 bg-caution-soft px-3 py-2 text-sm text-caution">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="font-medium">{t("newPatient.allergies")}:</span> {view.patientAllergies}
          </span>
        </p>
      )}
      {cancelled && <p className="text-xs text-muted-foreground">{t("prescription.cancelledHint")}</p>}
      {language && (
        <p className="flex items-start gap-2 rounded-sm border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
          <Languages className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>{t("prescription.languageHint", { language: language.englishName })}</span>
        </p>
      )}

      <div className="flex flex-col gap-3">
        {form.medicines.map((m, i) => (
          <MedicineCard
            key={m.key}
            row={m}
            number={i + 1}
            count={form.medicines.length}
            locked={locked}
            bad={checked ? problems(m) : []}
            translation={!dirty ? (p?.medicines.find((x) => x.id === m.key)?.translation ?? null) : null}
            language={language}
            onChange={(change) => setMedicine(m.key, change)}
            onMove={(by) => move(i, by)}
            onRemove={() => set("medicines", form.medicines.filter((x) => x.key !== m.key))}
          />
        ))}
        {form.medicines.length === 0 && <p className="rounded-sm border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">{t("prescription.empty")}</p>}
        {!approved && !cancelled && !readOnly && (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            disabled={locked || form.medicines.length >= LIMITS.medicines}
            onClick={() => {
              setChecked(false)
              set("medicines", [...form.medicines, newRow()])
            }}
          >
            <Plus />
            {t("prescription.add")}
          </Button>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <FloatingLabelTextarea label={t("prescription.doctorNotes")} id="rx-notes" rows={3} maxLength={LIMITS.doctorNotes} value={form.doctorNotes} readOnly={locked} onChange={(e) => set("doctorNotes", e.target.value)} />
        <Native text={!dirty ? p?.translation?.doctorNotes : null} language={language} />
      </div>

      <fieldset className="grid gap-3 rounded-sm border p-3 sm:grid-cols-[12rem_1fr]">
        <legend className="px-1 text-sm font-medium">{t("report.followUp.title")}</legend>
        <FloatingLabelInput
          id="rx-follow-date"
          label={t("report.followUp.date")}
          type="date"
          min={view.appointment.date}
          value={form.followUpDate}
          readOnly={locked}
          disabled={locked}
          onChange={(e) => set("followUpDate", e.target.value)}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <FloatingLabelTextarea label={t("report.followUp.instructions")} id="rx-follow" rows={2} maxLength={LIMITS.followUp} value={form.followUpInstructions} readOnly={locked} onChange={(e) => set("followUpInstructions", e.target.value)} />
          <Native text={!dirty ? p?.translation?.followUpInstructions : null} language={language} />
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {(approved || (ready && !readOnly)) && (
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setPreview(true)}>
            <Eye />
            {t(approved ? "prescription.view" : "prescription.review")}
          </Button>
        )}
        {approved && p && !cancelled && !readOnly && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void run("reopen", async () => accept(await reopenPrescription(appointmentId, p.version)))}
          >
            {busy === "reopen" ? <Spinner size={null} className="text-current" /> : <LockOpen />}
            {t("prescription.reopen")}
          </Button>
        )}
        {!approved && !cancelled && !readOnly && (
          <>
            <Button variant="outline" size="sm" disabled={busy !== null || (!!p && !dirty)} onClick={save}>
              {busy === "save" ? <Spinner size={null} className="text-current" /> : <Save />}
              {t("prescription.save")}
            </Button>
            <Button size="sm" disabled={busy !== null} onClick={generate}>
              {busy === "generate" ? <Spinner size={null} className="text-current" /> : <FilePlus2 />}
              {t(language ? "prescription.generate" : "prescription.generateEnglish")}
            </Button>
          </>
        )}
      </div>

      {p && (
        <PrescriptionPreview
          appointmentId={appointmentId}
          prescription={p}
          open={preview}
          onOpenChange={setPreview}
          onApprove={async (initials) => accept(await approvePrescription(appointmentId, p.version, initials))}
        />
      )}
    </div>
  )
}

type MedicineCardProps = {
  row: Row
  number: number
  count: number
  locked: boolean
  bad: (keyof Row)[]
  translation: MedicineText | null
  language: { code: string; dir: "ltr" | "rtl"; nativeName: string } | null
  onChange: (change: Partial<Row>) => void
  onMove: (by: -1 | 1) => void
  onRemove: () => void
}

function MedicineCard({ row: m, number, count, locked, bad, translation, language, onChange, onMove, onRemove }: MedicineCardProps) {
  const { t } = useTranslation()
  const id = (name: string) => `rx-${m.key}-${name}`
  // Floating-label inputs; the "other" boxes under a dropdown use their hint as the label.
  const input = (name: "name" | "dosage" | "frequencyOther" | "routeOther", max: number, floating: ReactNode = t(`prescription.placeholder.${name}`)) => (
    <FloatingLabelInput
      id={id(name)}
      label={floating}
      value={m[name]}
      maxLength={max}
      readOnly={locked}
      aria-invalid={bad.includes(name) || undefined}
      onChange={(e) => onChange({ [name]: e.target.value })}
    />
  )
  const required = (text: string) => (
    <>
      {text}
      <span aria-hidden="true" className="text-danger">
        *
      </span>
    </>
  )
  const choice = (name: "frequency" | "durationUnit" | "route", options: readonly string[], group: string) => (
    <Select
      value={m[name] || null}
      disabled={locked}
      onValueChange={(v) => v && onChange({ [name]: v })}
      items={options.map((o) => ({ value: o, label: t(`prescription.${group}.${o}`) }))}
    >
      <SelectTrigger id={id(name)} className="w-full rounded-sm" aria-invalid={bad.includes(name) || undefined}>
        <SelectValue placeholder={t("prescription.choose")} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {t(`prescription.${group}.${o}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
  const label = (name: string) => t(`prescription.field.${name}`)

  return (
    <section className={cn("flex flex-col gap-3 rounded-lg border p-3", bad.length > 0 && "border-danger/40")} aria-label={t("prescription.medicineNumber", { number })}>
      <div className="flex items-center gap-1">
        <h4 className="flex-1 text-sm font-medium">{t("prescription.medicineNumber", { number })}</h4>
        {!locked && (
          <>
            <Button variant="ghost" size="icon-xs" disabled={number === 1} onClick={() => onMove(-1)} aria-label={t("prescription.moveUp", { number })}>
              <ArrowUp />
            </Button>
            <Button variant="ghost" size="icon-xs" disabled={number === count} onClick={() => onMove(1)} aria-label={t("prescription.moveDown", { number })}>
              <ArrowDown />
            </Button>
            <Button variant="ghost" size="icon-xs" className="text-danger" onClick={onRemove} aria-label={t("prescription.remove", { number })}>
              <Trash2 />
            </Button>
          </>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        {input("name", LIMITS.name, required(label("name")))}
        {input("dosage", LIMITS.dosage, required(label("dosage")))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Labelled id={id("frequency")} label={label("frequency")} required>
          {choice("frequency", FREQUENCIES, "frequency")}
          {m.frequency === "other" && input("frequencyOther", LIMITS.frequencyOther)}
          <Native text={translation?.frequencyOther} language={language} />
        </Labelled>
        <Labelled id={id("durationUnit")} label={label("duration")} required>
          <div className="flex gap-2">
            {isCounted(m.durationUnit) && (
              <FloatingLabelInput
                id={id("durationValue")}
                label={label("durationCount")}
                containerClassName="w-24 shrink-0"
                type="number"
                min={1}
                max={365}
                step={1}
                value={m.durationValue}
                readOnly={locked}
                aria-invalid={bad.includes("durationValue") || undefined}
                onChange={(e) => onChange({ durationValue: e.target.value })}
              />
            )}
            {choice("durationUnit", DURATION_UNITS, "durationUnit")}
          </div>
        </Labelled>
        <Labelled id={id("route")} label={label("route")} required>
          {choice("route", ROUTES, "route")}
          {m.route === "other" && input("routeOther", LIMITS.routeOther)}
          <Native text={translation?.routeOther} language={language} />
        </Labelled>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["instructions", "notes"] as const).map((name) => (
          <div key={name} className="flex min-w-0 flex-col gap-1">
            <FloatingLabelTextarea label={label(name)} id={id(name)} rows={2} maxLength={LIMITS[name]} value={m[name]} readOnly={locked} onChange={(e) => onChange({ [name]: e.target.value })} />
            <Native text={translation?.[name]} language={language} />
          </div>
        ))}
      </div>
    </section>
  )
}

function Labelled({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id}>
        {label}
        {required && (
          <span aria-hidden="true" className="text-danger">
            *
          </span>
        )}
      </Label>
      {children}
    </div>
  )
}

/** The saved translation of a field, read-only. */
function Native({ text, language }: { text: string | null | undefined; language: { code: string; dir: "ltr" | "rtl" } | null }) {
  return text && language ? (
    <p lang={language.code} dir={language.dir} className="border-s-2 border-primary/30 ps-2 text-sm whitespace-pre-wrap text-muted-foreground">
      {text}
    </p>
  ) : null
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  )
}
