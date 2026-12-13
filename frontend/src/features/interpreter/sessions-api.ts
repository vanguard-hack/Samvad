// Saved Interpreter sessions (supabase/migrations/20261218090000_interpreter_sessions.sql). The page
// saves a session straight to Supabase as the signed-in staff member (RLS); the backend writes the
// AI summary and the PDF from the saved row.
import { api } from "@/lib/api"
import { isNetworkError, readCopy, saveCopy } from "@/lib/offline/outbox"
import { supabase } from "@/lib/supabase"
import type { Engine } from "./interpreter-api"
import type { Role } from "./speaker"
import type { Turn } from "./use-interpreter"

export const SESSION_AUDIO_BUCKET = "consultation-audio"

function client() {
  if (!supabase) throw new Error("Supabase is not configured")
  return supabase
}

export interface DoctorOption {
  id: string
  name: string
  department: string
}

export interface PatientOption {
  id: string
  full_name: string
  patient_number: number
  language: string
  age: number
}

/** The clinic's doctors, for "Who is the doctor?". */
export async function listDoctorOptions(): Promise<DoctorOption[]> {
  const { data, error } = await client().from("doctors").select("id,name,department").eq("active", true).order("name")
  if (error) throw error
  return data as DoctorOption[]
}

/** Registered patients, newest first (everyone here agreed to recording when registered). */
export async function listPatientOptions(): Promise<PatientOption[]> {
  const { data, error } = await client().from("patients").select("id,full_name,patient_number,language,age").order("created_at", { ascending: false })
  if (error) throw error
  return data as PatientOption[]
}

export interface InterpreterLists {
  doctors: DoctorOption[]
  patients: PatientOption[]
}

const LISTS_KEY = "interpreter.lists"

/** Loads both lists from Supabase and keeps a copy on this device, so the Interpreter can start offline. */
export async function refreshInterpreterLists(): Promise<InterpreterLists> {
  const [doctors, patients] = await Promise.all([listDoctorOptions(), listPatientOptions()])
  const lists = { doctors, patients }
  await saveCopy(LISTS_KEY, lists).catch(() => {}) // the lists still show if the device can't keep them
  return lists
}

/** The lists as last loaded online on this device (undefined if they never were). */
export const savedInterpreterLists = () => readCopy<InterpreterLists>(LISTS_KEY).catch(() => undefined)

/** One turn as it is stored: what was said, verbatim, and its translation. */
export interface SavedTurn {
  speaker: Role
  language: string
  target: string
  text: string
  translation: string | null
  engine: Engine | null
  sure: boolean
  at: number
  /** Read from a deaf patient's signs by the camera: unverified. */
  fromSigns?: boolean
}

export interface SessionSetup {
  doctorLanguage: string
  /** Null for a deaf patient (Indian Sign Language from the avatar). */
  patientLanguage: string | null
  deaf: boolean
  doctor: DoctorOption
  patient: PatientOption
}

export type SummaryStatus = "pending" | "ready" | "failed" | "none"

/** One item Claude picked out of the conversation: as the doctor said it, from doctor turn `turn` (1-based). */
export interface SessionFinding {
  text: string
  turn: number
  at: number | null
}

/** The medicines the doctor prescribed and the doctor's critical remarks (backend checks each against its turn). */
export interface SessionFindings {
  medicines: SessionFinding[]
  remarks: SessionFinding[]
}

export interface InterpreterSession {
  id: string
  patient_id: string
  doctor_id: string | null
  doctor_name: string
  recorded_by: string | null
  doctor_language: string
  patient_language: string | null
  deaf: boolean
  started_at: string
  ended_at: string
  turns: SavedTurn[]
  audio_path: string | null
  audio_type: string | null
  summary: string | null
  summary_status: SummaryStatus
  summary_at: string | null
  /** Null until the summary is written, and for sessions summarised before findings existed. */
  findings: SessionFindings | null
}

const toSaved = (t: Turn): SavedTurn => ({
  speaker: t.speaker,
  language: t.language,
  target: t.target,
  text: t.text,
  translation: t.translation,
  engine: t.engine,
  sure: t.sure,
  at: t.at,
  ...(t.fromSigns && { fromSigns: true }),
})

const EXTENSION: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav" }

/**
 * Saves a finished session under the patient: the recording first (in the recorder's own folder),
 * then the row. A recording that fails to upload doesn't lose the conversation: the row is saved
 * without it and `audioSaved` says so.
 */
export type SaveStep = "recording" | "conversation"

export async function saveSession(
  setup: SessionSetup,
  {
    turns,
    startedAt,
    endedAt,
    audio,
    summary = null,
    findings = null,
  }: { turns: Turn[]; startedAt: number; endedAt: number; audio: Blob | null } & OfflineSummary,
  { onStep, id }: { onStep?: (step: SaveStep) => void; id?: string } = {},
): Promise<{ id: string; audioSaved: boolean }> {
  const db = client()
  const { data: auth, error: authError } = await db.auth.getUser()
  // No connection: say so (the page keeps the session for later) rather than "sign in again".
  if (authError && isNetworkError(authError)) throw authError
  const userId = auth.user?.id
  if (!userId) throw new Error("Sign in again to save this session")

  let audioPath: string | null = null
  let audioType: string | null = null
  if (audio && audio.size > 0) {
    onStep?.("recording")
    const type = audio.type.split(";")[0] || "audio/webm"
    // With the session's own id, saving it again (a retry, or an offline sync) reuses the same file.
    const path = `${userId}/${id ?? crypto.randomUUID()}.${EXTENSION[type] ?? "webm"}`
    const { error } = await db.storage.from(SESSION_AUDIO_BUCKET).upload(path, audio, { contentType: type, upsert: false })
    if (!error || (id && /already exists|duplicate/i.test(error.message))) {
      audioPath = path
      audioType = type
    }
  }

  onStep?.("conversation")
  const { data, error } = await db
    .from("interpreter_sessions")
    .insert({
      ...(id ? { id } : {}),
      patient_id: setup.patient.id,
      doctor_id: setup.doctor.id,
      doctor_name: setup.doctor.name,
      recorded_by: userId,
      doctor_language: setup.doctorLanguage,
      patient_language: setup.deaf ? null : setup.patientLanguage,
      deaf: setup.deaf,
      started_at: new Date(startedAt).toISOString(),
      ended_at: new Date(Math.max(endedAt, startedAt)).toISOString(),
      turns: turns.filter((t) => t.text.trim()).map(toSaved),
      audio_path: audioPath,
      audio_type: audioType,
      // Saved offline: the clinic box's summary shows until Claude's replaces it (replaySession).
      summary,
      findings,
      summary_status: summary ? "ready" : "pending",
      summary_at: summary ? new Date(endedAt).toISOString() : null,
    })
    .select("id")
    .single()
  // 23505: an earlier try saved it before its reply was lost.
  if (error && id && error.code === "23505") return { id, audioSaved: !!audio && audio.size > 0 ? audioPath !== null : true }
  if (error) {
    // The row didn't save: don't leave its recording behind.
    if (audioPath) void db.storage.from(SESSION_AUDIO_BUCKET).remove([audioPath])
    throw error
  }
  return { id: (data as { id: string }).id, audioSaved: !!audio && audio.size > 0 ? audioPath !== null : true }
}

/** The clinic box's summary and prescribed medicines of a session saved offline (none online). */
export interface OfflineSummary {
  summary?: string | null
  findings?: SessionFindings | null
}

/** A finished session as the page saves it (kept on this device while offline, without its recording). */
export interface FinishedSession extends OfflineSummary {
  id: string
  setup: SessionSetup
  turns: Turn[]
  startedAt: number
  endedAt: number
  audio: Blob | null
}

/** Saves a session kept on this device while offline (lib/offline/sync.ts), then asks for its summary as online. */
export async function replaySession(done: FinishedSession): Promise<void> {
  await saveSession(done.setup, done, { id: done.id })
  void requestSummary(done.id).catch(() => {})
}

/** Claude writes the session's summary (the backend saves it on the session). */
export async function requestSummary(id: string): Promise<{ summary: string | null; summaryStatus: SummaryStatus }> {
  const res = await api(`/interpreter/sessions/${encodeURIComponent(id)}/summary`, { method: "POST", timeoutMs: 120_000 })
  return (await res.json()) as { summary: string | null; summaryStatus: SummaryStatus }
}

export async function listSessions(patientId: string): Promise<InterpreterSession[]> {
  const { data, error } = await client()
    .from("interpreter_sessions")
    .select("*")
    .eq("patient_id", patientId)
    .order("started_at", { ascending: false })
  if (error) throw error
  return data as InterpreterSession[]
}

/** A short-lived link to play a session's recording. */
export async function sessionAudioUrl(path: string): Promise<string> {
  const { data, error } = await client()
    .storage.from(SESSION_AUDIO_BUCKET)
    .createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

/** Downloads the session as a PDF (built by the backend, every script shaped). */
export async function downloadSessionPdf(id: string): Promise<void> {
  const res = await api(`/interpreter/sessions/${encodeURIComponent(id)}/pdf`, { timeoutMs: 60_000 })
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "samvad-interpreter.pdf"
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** The summary text as sections: a heading, then the reason or its points. */
export function summarySections(summary: string): { heading: string; lines: string[] }[] {
  return summary
    .split(/\n\s*\n/)
    .map((block) => {
      const [heading, ...rest] = block.split("\n")
      return { heading: heading.trim(), lines: rest.map((l) => l.replace(/^-\s*/, "").trim()).filter(Boolean) }
    })
    .filter((s) => s.heading)
}
