/**
 * Prescriptions, written and approved by the doctor
 * (backend/app/api/endpoints/prescriptions.py; JSON in camelCase).
 */
import type { PatientAppointment } from "@/features/reports/reports-api"
import { api } from "@/lib/api"

export const FREQUENCIES = [
  "onceDaily", "twiceDaily", "threeTimesDaily", "fourTimesDaily", "every4Hours", "every6Hours", "every8Hours", "every12Hours",
  "morning", "bedtime", "alternateDays", "weekly", "asNeeded", "once", "other",
] as const
export const DURATION_UNITS = ["days", "weeks", "months", "singleDose", "untilReview", "longTerm"] as const
export const ROUTES = [
  "oral", "sublingual", "topical", "inhalation", "nasal", "eye", "ear", "intravenous", "intramuscular", "subcutaneous", "rectal", "vaginal", "other",
] as const
export type Frequency = (typeof FREQUENCIES)[number]
export type DurationUnit = (typeof DURATION_UNITS)[number]
export type Route = (typeof ROUTES)[number]
/** Units that need a number. */
export const isCounted = (unit: DurationUnit | "") => unit === "days" || unit === "weeks" || unit === "months"

/** Limits, as in the database. */
export const LIMITS = { medicines: 30, name: 120, dosage: 80, frequencyOther: 120, routeOther: 80, instructions: 500, notes: 500, doctorNotes: 2000, followUp: 1000, initials: 8 }

export interface MedicineFields {
  name: string
  dosage: string
  frequency: Frequency
  frequencyOther: string | null
  durationValue: number | null
  durationUnit: DurationUnit
  route: Route
  routeOther: string | null
  instructions: string | null
  notes: string | null
}
export type MedicineText = Pick<MedicineFields, "frequencyOther" | "routeOther" | "instructions" | "notes">
export interface Medicine extends MedicineFields {
  id: string
  translation: MedicineText | null
}

export interface Prescription {
  id: string
  status: "draft" | "approved"
  version: number
  medicines: Medicine[]
  doctorNotes: string | null
  followUpDate: string | null
  followUpInstructions: string | null
  translation: { language: string; languageName: string; doctorNotes: string | null; followUpInstructions: string | null } | null
  approvedInitials: string | null
  approvedAt: string | null
  updatedAt: string
}

export interface PrescriptionView {
  appointment: PatientAppointment
  patient: { id: string | null; code: string; name: string; age: number | null; sex: "F" | "M" | "O" | null }
  patientAllergies: string | null
  doctor: { id: string; name: string; department: string; qualifications: string | null; registrationNumber: string | null }
  /** The second language of the prescription, or "en" for English only. */
  language: "en" | "hi" | "kn" | "ta"
  prescription: Prescription | null
}

export interface PrescriptionEdit {
  /** The version being edited; null for a new prescription. */
  version: number | null
  medicines: MedicineFields[]
  doctorNotes: string | null
  followUpDate: string | null
  followUpInstructions: string | null
}

const base = (appointmentId: string) => `/appointments/${encodeURIComponent(appointmentId)}/prescription`

async function send(appointmentId: string, path: string, method: string, body: unknown, timeoutMs?: number): Promise<PrescriptionView> {
  const res = await api(`${base(appointmentId)}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    timeoutMs,
  })
  return (await res.json()) as PrescriptionView
}

export async function getPrescription(appointmentId: string, signal?: AbortSignal): Promise<PrescriptionView> {
  return (await (await api(base(appointmentId), { signal })).json()) as PrescriptionView
}
export const savePrescription = (id: string, edit: PrescriptionEdit) => send(id, "", "PUT", edit)
/** Prepares it in the patient's language; translating the doctor's free text can take a minute. */
export const generatePrescription = (id: string, version: number) => send(id, "/generate", "POST", { version }, 180_000)
export const approvePrescription = (id: string, version: number, initials: string) =>
  send(id, "/approve", "POST", { version, initials, reviewed: true })
export const reopenPrescription = (id: string, version: number) => send(id, "/reopen", "POST", { version })

/** The PDF as a file (the request needs the doctor's token, so it can't be a plain link). */
export async function prescriptionPdf(appointmentId: string): Promise<Blob> {
  return (await api(`${base(appointmentId)}/pdf`)).blob()
}
