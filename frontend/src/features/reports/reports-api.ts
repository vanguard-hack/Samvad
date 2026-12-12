/**
 * Consultation reports and patient history, from the backend
 * (backend/app/api/endpoints/reports.py; JSON in camelCase).
 */
import type { AppointmentStatus, SampleDoctor } from "@/data/appointments"
import { api, ApiError } from "@/lib/api"

export type ReportStatus = "draft" | "approved" | "frozen"

/** The report's text sections, in display order (backend SECTIONS). */
export const REPORT_SECTIONS = [
  "chiefComplaint",
  "presentIllness",
  "medicalHistory",
  "allergies",
  "currentMedications",
  "examination",
  "assessment",
  "doctorNotes",
] as const
export type ReportSection = (typeof REPORT_SECTIONS)[number]

/** Column limits, as in the database. */
export const SECTION_MAX: Record<ReportSection, number> = {
  chiefComplaint: 2000,
  presentIllness: 4000,
  medicalHistory: 4000,
  allergies: 1000,
  currentMedications: 2000,
  examination: 4000,
  assessment: 4000,
  doctorNotes: 4000,
}
export const FOLLOW_UP_MAX = 1000
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const FILE_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp,text/plain"

export const SEVERITIES = ["mild", "moderate", "severe", "critical"] as const
export type Severity = (typeof SEVERITIES)[number]

export interface PatientAppointment {
  id: string
  date: string
  start: string
  end: string
  doctor: SampleDoctor
  language: string
  visit: number
  status: AppointmentStatus
  /** How severe the case was, chosen by the doctor; null = not set. */
  severity: Severity | null
  reportStatus: ReportStatus | null
  prescriptionStatus: "draft" | "approved" | null
  reportSummary: string | null
  followUpDate: string | null
  /** Booked by the signed-in doctor. Every doctor sees the whole history; other doctors' visits are view-only. */
  mine: boolean
}

export interface ReportFile {
  id: string
  fileName: string
  contentType: string
  sizeBytes: number
  createdAt: string
}

export type ReportContent = Record<ReportSection, string | null> & {
  followUpNeeded: boolean
  followUpDate: string | null
  followUpInstructions: string | null
}

/** Languages a report is also written in (the patient's registered language). */
export type ReportLanguage = "hi" | "kn" | "ta"

/** The report's text in the patient's language, written by the Samvad agent from the saved English. */
export type ReportTranslationContent = Record<ReportSection, string | null> & { followUpInstructions: string | null }
export interface ReportTranslation extends ReportTranslationContent {
  language: ReportLanguage
  languageName: string
  updatedAt: string
}

export interface Report extends ReportContent {
  id: string
  status: ReportStatus
  /** "en" = English only; otherwise the report is bilingual. */
  language: "en" | ReportLanguage
  translation: ReportTranslation | null
  /** Set when the last save or generation kept the English but could not translate it. */
  translationError: string | null
  appointment: PatientAppointment
  patient: { id: string | null; code: string; name: string; age: number | null; sex: "F" | "M" | "O" | null }
  aiSources: string | null
  generatedAt: string | null
  approvedAt: string | null
  frozenAt: string | null
  disclaimerAcknowledged: boolean
  createdAt: string
  updatedAt: string
  relatedAppointments: PatientAppointment[]
  files: ReportFile[]
  disclaimer: string
}

export type ReportEdit = Partial<ReportContent> & { relatedAppointmentIds?: string[] }

const base = (appointmentId: string) => `/appointments/${encodeURIComponent(appointmentId)}/report`
/** Report generation, and saves that re-translate, wait for the Samvad agent. */
const AI_TIMEOUT_MS = 180_000

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
})

/** The appointment's report, or null when none was written yet. */
export async function getReport(appointmentId: string, signal?: AbortSignal): Promise<Report | null> {
  try {
    return (await (await api(base(appointmentId), { signal })).json()) as Report
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.message.startsWith("No report")) return null
    throw err
  }
}

/** Asks the Samvad agent to draft the report from the consultation (may take up to a minute). */
export async function generateReport(
  appointmentId: string,
  body: { notes?: string; relatedAppointmentIds?: string[] } = {},
): Promise<Report> {
  return (await (await api(`${base(appointmentId)}/generate`, { ...json("POST", body), timeoutMs: AI_TIMEOUT_MS })).json()) as Report
}

export async function editReport(appointmentId: string, edit: ReportEdit): Promise<Report> {
  return (await (await api(base(appointmentId), { ...json("PATCH", edit), timeoutMs: AI_TIMEOUT_MS })).json()) as Report
}

export async function approveReport(appointmentId: string): Promise<Report> {
  return (await (await api(`${base(appointmentId)}/approve`, json("POST"))).json()) as Report
}

/** Asks the Samvad agent to translate the saved English report again (after a failed translation). */
export async function translateReport(appointmentId: string): Promise<Report> {
  return (await (await api(`${base(appointmentId)}/translate`, { ...json("POST"), timeoutMs: AI_TIMEOUT_MS })).json()) as Report
}

export async function freezeReport(appointmentId: string): Promise<Report> {
  return (await (await api(`${base(appointmentId)}/freeze`, json("POST", { acknowledgeDisclaimer: true }))).json()) as Report
}

/** Downloads the PDF through the browser (the request needs the doctor's token, so no plain link). */
export async function downloadReportPdf(appointmentId: string): Promise<void> {
  const blob = await (await api(`${base(appointmentId)}/pdf`)).blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `${appointmentId}-consultation-report.pdf`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export async function uploadReportFile(appointmentId: string, file: File): Promise<ReportFile> {
  const form = new FormData()
  form.append("file", file, file.name)
  return (await (await api(`${base(appointmentId)}/files`, { method: "POST", body: form })).json()) as ReportFile
}

export async function deleteReportFile(appointmentId: string, fileId: string): Promise<void> {
  await api(`${base(appointmentId)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" })
}

/** Opens a stored document in a new tab through a short-lived link. */
export async function openReportFile(appointmentId: string, fileId: string): Promise<void> {
  // Open the tab first (in the click), so pop-up blockers allow it, then point it at the link.
  const tab = window.open("", "_blank")
  if (tab) tab.opener = null // the file's page must not be able to steer this one
  try {
    const { url } = (await (await api(`${base(appointmentId)}/files/${encodeURIComponent(fileId)}/url`)).json()) as { url: string }
    if (tab) tab.location.href = url
    else window.location.assign(url)
  } catch (err) {
    tab?.close()
    throw err
  }
}

/** The patient's appointments with the signed-in doctor, newest first. */
export async function getPatientHistory(patientId: string, signal?: AbortSignal): Promise<PatientAppointment[]> {
  const res = await api(`/patients/${encodeURIComponent(patientId)}/history`, { signal })
  return ((await res.json()) as { appointments: PatientAppointment[] }).appointments
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Where the patient page opens a report: /patients/<patient uuid>?report=APT-####&tab=report. */
export function reportLink(report: Report): string | null {
  return report.patient.id ? `/patients/${report.patient.id}?report=${encodeURIComponent(report.appointment.id)}&tab=report` : null
}

/** Sets (or clears, with null) how severe the case was at an appointment. */
export async function setAppointmentSeverity(appointmentId: string, severity: Severity | null): Promise<Severity | null> {
  const res = await api(`/appointments/${encodeURIComponent(appointmentId)}/severity`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ severity }),
  })
  return ((await res.json()) as { severity: Severity | null }).severity
}
