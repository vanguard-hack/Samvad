import { Check, ChevronsUpDown } from "lucide-react"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { getSpeechSettings } from "@/features/settings/speech-settings"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import { LanguageSelect } from "./language-select"
import { refreshInterpreterLists, savedInterpreterLists, type DoctorOption, type InterpreterLists, type PatientOption, type SessionSetup } from "./sessions-api"
import { HEARD_AS, soundAlike } from "./speaker"
import { applyOutbox } from "@/features/patients/offline-patients"

/** "SMV-1042", or `pending` for a patient registered offline (no number until it syncs). */
const patientCodeOr = (n: number, pending: string) => (n ? `SMV-${n}` : pending)

/** The doctor chosen last time on this device (not patient data), so it is ready next time. */
const LAST_DOCTOR_KEY = "samvad.interpreter.lastDoctor"

function lastDoctorId() {
  try {
    return localStorage.getItem(LAST_DOCTOR_KEY)
  } catch {
    return null
  }
}

/**
 * Asked each time the Interpreter opens: both languages, whether the patient is deaf, the doctor
 * and the patient. The session is saved under that patient when it ends. Only registered patients
 * are listed, and every one of them agreed to recording when registered.
 */
export function SessionSetupDialog({
  open,
  initial,
  onDone,
  onCancel,
}: {
  open: boolean
  /** The last setup on this visit, to start from when the doctor changes it. */
  initial: SessionSetup | null
  onDone: (setup: SessionSetup) => void
  onCancel: () => void
}) {
  const { t, i18n } = useTranslation()
  const [doctorLanguage, setDoctorLanguage] = useState(
    () => initial?.doctorLanguage ?? getLanguage(getSpeechSettings().doctorLanguage || i18n.language).code,
  )
  const [patientLanguage, setPatientLanguage] = useState(initial?.patientLanguage ?? "")
  const [deaf, setDeaf] = useState(initial?.deaf ?? false)
  const [doctorId, setDoctorId] = useState<string | null>(initial?.doctor.id ?? lastDoctorId())
  const [patientId, setPatientId] = useState<string | null>(initial?.patient.id ?? null)
  const [doctors, setDoctors] = useState<DoctorOption[] | null>(null)
  const [patients, setPatients] = useState<PatientOption[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [patientOpen, setPatientOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    let gone = false
    const show = async ({ doctors: d, patients: p }: InterpreterLists) => {
      // Patients registered on this device and not yet synced can have a session too.
      const offline = (await applyOutbox([]))
        .filter((r) => !p.some((x) => x.id === r.id))
        .map(({ id, full_name, patient_number, language, age }) => ({ id, full_name, patient_number, language, age }))
      if (gone) return
      setDoctors(d)
      setPatients([...offline, ...p])
      setFailed(false)
    }
    void (async () => {
      // The lists saved on this device show at once (offline, Supabase can take 30 s or more to give
      // up); the fresh ones replace them when they arrive.
      const saved = await savedInterpreterLists()
      if (saved) await show(saved)
      try {
        await show(await refreshInterpreterLists())
      } catch {
        if (!saved && !gone) setFailed(true)
      }
    })()
    return () => {
      gone = true
    }
  }, [open])

  const doctor = doctors?.find((d) => d.id === doctorId) ?? null
  const patient = patients?.find((p) => p.id === patientId) ?? null
  const same = !deaf && !!doctorLanguage && doctorLanguage === patientLanguage
  const valid = !!doctorLanguage && (deaf || (!!patientLanguage && !same)) && !!doctor && !!patient

  // What this pair of languages can't do, said before the session starts.
  const notes = useMemo(() => {
    const name = (code: string) => getLanguage(code).englishName
    const out: string[] = []
    if (!doctorLanguage || (!deaf && !patientLanguage) || same) return out
    if (!deaf && !getLanguage(patientLanguage).voice) out.push(t("interpreter.textOnlyPatient", { language: name(patientLanguage) }))
    if (!deaf && !getLanguage(doctorLanguage).voice) out.push(t("interpreter.textOnlyDoctor", { language: name(doctorLanguage) }))
    for (const code of deaf ? [doctorLanguage] : [doctorLanguage, patientLanguage]) {
      if (HEARD_AS[code])
        out.push(
          t("interpreter.heardAs", {
            language: name(code),
            via: name(HEARD_AS[code]),
          }),
        )
    }
    if (!deaf && soundAlike(doctorLanguage, patientLanguage))
      out.push(
        t("interpreter.soundAlike", {
          a: name(doctorLanguage),
          b: name(patientLanguage),
        }),
      )
    return out
  }, [deaf, doctorLanguage, patientLanguage, same, t])

  const pickPatient = (p: PatientOption) => {
    setPatientId(p.id)
    setPatientOpen(false)
    // Their registered language, which the doctor can still change.
    if (p.language && p.language !== doctorLanguage) setPatientLanguage(p.language)
  }

  const done = () => {
    if (!valid || !doctor || !patient) return
    try {
      localStorage.setItem(LAST_DOCTOR_KEY, doctor.id)
    } catch {
      // storage blocked: asked again next time
    }
    onDone({
      doctorLanguage,
      patientLanguage: deaf ? null : patientLanguage,
      deaf,
      doctor,
      patient,
    })
  }

  const doctorItems = (doctors ?? []).map((d) => ({
    value: d.id,
    label: d.name,
  }))

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="gap-3 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("interpreter.setup.title")}</DialogTitle>
          <DialogDescription>{t("interpreter.setup.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <Field id="setup-doctor-language" label={t("interpreter.setup.doctorLanguage")}>
            <LanguageSelect id="setup-doctor-language" value={doctorLanguage} onChange={setDoctorLanguage} className={cn("w-full", CONTROL)} />
          </Field>

          {/* A deaf patient's language is Indian Sign Language: the avatar, not a picker. */}
          {!deaf && (
            <Field id="setup-patient-language" label={t("interpreter.setup.patientLanguage")}>
              <LanguageSelect id="setup-patient-language" value={patientLanguage} onChange={setPatientLanguage} className={cn("w-full", CONTROL)} />
              {same && <p className="text-xs text-caution">{t("interpreter.sameLanguage")}</p>}
            </Field>
          )}

          <div className="flex items-center justify-between gap-4 rounded-[4px] border px-3 py-2">
            <div className="flex min-w-0 flex-col">
              <Label htmlFor="setup-deaf" className="text-sm font-medium">
                {t("interpreter.deafPatient")}
              </Label>
              <span id="setup-deaf-hint" className="text-xs text-muted-foreground">
                {t("interpreter.deafPatientHint")}
              </span>
            </div>
            <Switch id="setup-deaf" size="sm" checked={deaf} onCheckedChange={setDeaf} aria-describedby="setup-deaf-hint" />
          </div>

          <Field id="setup-doctor" label={t("interpreter.setup.doctor")}>
            <Select value={doctors ? doctorId : null} onValueChange={(v) => setDoctorId(v as string)} items={doctorItems} disabled={!doctors}>
              <SelectTrigger id="setup-doctor" className={cn("w-full", CONTROL)}>
                <SelectValue placeholder={doctors ? t("interpreter.setup.chooseDoctor") : t("interpreter.setup.loading")} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {(doctors ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                    <span className="text-muted-foreground">
                      ·{" "}
                      {t(`consultations.department.${d.department}`, {
                        defaultValue: d.department,
                      })}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field id="setup-patient" label={t("interpreter.setup.patient")}>
            <Popover open={patientOpen} onOpenChange={setPatientOpen}>
              <PopoverTrigger
                render={
                  <Button
                    id="setup-patient"
                    variant="outline"
                    role="combobox"
                    aria-expanded={patientOpen}
                    disabled={!patients}
                    className={cn("w-full justify-between font-normal", CONTROL)}
                  />
                }
              >
                <span className={cn("truncate", !patient && "text-muted-foreground")}>
                  {patient
                    ? `${patient.full_name} · ${patientCodeOr(patient.patient_number, t("sync.notSynced"))}`
                    : patients
                      ? t("interpreter.setup.choosePatient")
                      : t("interpreter.setup.loading")}
                </span>
                <ChevronsUpDown className="ms-2 size-4 shrink-0 opacity-50" />
              </PopoverTrigger>
              <PopoverContent className="w-(--anchor-width) min-w-72 p-0" align="start">
                <Command>
                  <CommandInput placeholder={t("interpreter.setup.searchPatient")} />
                  <CommandList className="max-h-64">
                    <CommandEmpty>{t("interpreter.setup.noPatient")}</CommandEmpty>
                    <CommandGroup>
                      {(patients ?? []).map((p) => (
                        <CommandItem
                          key={p.id}
                          value={p.id}
                          keywords={[p.full_name, `SMV-${p.patient_number}`, String(p.patient_number)]}
                          data-checked={p.id === patientId}
                          onSelect={() => pickPatient(p)}
                        >
                          <span className="min-w-0 flex-1 truncate">{p.full_name}</span>
                          <span className="text-xs text-muted-foreground">
                            {patientCodeOr(p.patient_number, t("sync.notSynced"))} · {getLanguage(p.language).englishName}
                          </span>
                          {p.id === patientId && <Check className="size-4" />}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </Field>

          {failed && <p className="text-xs text-danger">{t("interpreter.setup.loadFailed")}</p>}
          {notes.length > 0 && (
            <ul role="note" className="space-y-0.5 text-xs text-caution">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button onClick={done} disabled={!valid}>
            {t("interpreter.setup.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Taller, squarer inputs and dropdowns for this dialog. */
const CONTROL = "h-10 rounded-[4px] data-[size=default]:h-10 data-[size=sm]:h-10 data-[size=sm]:rounded-[4px]"

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  )
}
