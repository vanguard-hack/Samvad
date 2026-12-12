import { api } from "@/lib/api"

/**
 * Phone calls placed by Samvad through Vyora (backend /api/voice/*). Calls are outbound only,
 * automated, and need the patient's own phone-call opt-in, separate from recording consent.
 * Plan: docs/voice-agent/PLAN.md.
 */

export const CALL_PURPOSES = ["medicine_reminder", "follow_up", "booking", "prescription_readback"] as const
export type CallPurpose = (typeof CALL_PURPOSES)[number]
export type OptInMethod = "verbal_in_clinic" | "written"

/** Languages Vyora has voices for. Any other language is never called (no stand-in voice). */
export const CALL_LANGUAGES = ["en", "hi", "bn", "te", "mr", "ta", "gu", "kn", "or", "ml", "pa"] as const

/**
 * What staff read to the patient before recording an opt-in. Its version is stored with the
 * opt-in; the server refuses an opt-in made with an older version. Change the text → change the
 * version here AND OPT_IN_TEXT_VERSION in backend/app/services/voice_wording.py.
 */
export const OPT_IN_TEXT_VERSION = "2026-12-10-v1"

export interface CallPreferences {
  patientId: string
  optedIn: boolean
  optedInAt: string | null
  optInMethod: OptInMethod | null
  optInTextVersion: string | null
  optInText: string | null
  purposes: CallPurpose[]
  callPhone: string | null
  callLanguage: string | null
  preferredTime: string | null
  optedOutAt: string | null
  optOutSource: "staff" | "patient_on_call" | null
}

export interface CallPreferencesView {
  preferences: CallPreferences | null
  patientPhone: string | null
  patientLanguage: string
  /** Languages with an enabled agent. No agent → no calls in that language (never a stand-in voice). */
  agentLanguages: string[]
  /** Languages that can reach patients today (same as agentLanguages: reviewed wording is no longer required). */
  callableLanguages: string[]
  optInTextVersion: string
}

export interface OptInInput {
  optedIn: true
  optInMethod: OptInMethod
  optInTextVersion: string
  /** The exact wording shown and read to the patient. */
  optInText: string
  purposes: CallPurpose[]
  callPhone: string
  callLanguage: string
  preferredTime: string | null
}

export type CallStatus =
  | "planned" | "blocked" | "dry_run" | "dialing" | "registered" | "ongoing" | "completed" | "no_answer" | "voicemail" | "failed"

export interface VoiceCall {
  id: string
  patientId: string | null
  patientName: string | null
  patientNumber: number | null
  purpose: CallPurpose | "test"
  language: string
  toPhoneLast4: string | null
  mode: "dry_run" | "live"
  status: CallStatus
  blockedReason: string | null
  vyoraStatus: string | null
  dialedAt: string | null
  completedAt: string | null
  durationSeconds: number | null
  billedCreditsEstimate: number | null
  outcome: string | null
  needsReview: boolean
  error: string | null
  createdAt: string
  /** What the agent was told to read (dry runs too). */
  message: string | null
  /** Vyora's link to the recording (kept by Vyora up to 60 days; never copied into Samvad). */
  recordingUrl: string | null
  /** Follow-up calls: the visit (no time when nothing was booked) and its doctor. */
  appointmentId: string | null
  followUpDate: string | null
  followUpTime: string | null
  doctorName: string | null
  /** vyora | claude (read from the transcript: unverified until reviewedAt) | staff. */
  outcomeSource: "vyora" | "claude" | "staff" | null
  outcomeConfidence: number | null
  /** The patient's own words the outcome was read from, verbatim. */
  outcomeEvidence: string | null
  /** Claude's one-line English summary of the answer: unverified. */
  outcomeNote: string | null
  reviewedAt: string | null
  /** Read-back calls: the approved prescription read. */
  prescriptionId: string | null
  /** An agent line that went beyond the message it was given, quoted by the transcript check (unverified). */
  offScriptQuote: string | null
}

export type ReviewOutcome = "acknowledged" | "confirmed" | "not_taken" | "wants_reschedule" | "question_for_doctor" | "wrong_person" | "unclear"

export interface VoiceAgent {
  id: string
  language: string
  vyoraLocale: string
  vyoraAgentId: string
  role: "production" | "staging"
  scriptVersion: string
  wordingReviewed: boolean
  active: boolean
}

export interface VoiceStatus {
  enabled: boolean
  dryRun: boolean
  allowlistCount: number
  dailyCallCap: number
  dailyCreditCap: number
  window: string
  configured: Record<string, boolean>
  agents: VoiceAgent[]
  todayLiveCalls: number
  todayCreditsEstimate: number
  todayDryRuns: number
  todayBlocked: number
}

const json = { "Content-Type": "application/json" }

export async function getCallPreferences(patientId: string, signal?: AbortSignal): Promise<CallPreferencesView> {
  return (await api(`/voice/patients/${patientId}/call-preferences`, { signal })).json()
}

export async function saveOptIn(patientId: string, input: OptInInput): Promise<CallPreferences> {
  const res = await api(`/voice/patients/${patientId}/call-preferences`, { method: "PUT", headers: json, body: JSON.stringify(input) })
  return res.json()
}

export async function stopCalls(patientId: string): Promise<CallPreferences> {
  const res = await api(`/voice/patients/${patientId}/call-preferences`, {
    method: "PUT",
    headers: json,
    body: JSON.stringify({ optedIn: false }),
  })
  return res.json()
}

export async function listCalls(
  { limit = 50, offset = 0, patientId }: { limit?: number; offset?: number; patientId?: string } = {},
  signal?: AbortSignal,
): Promise<VoiceCall[]> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (patientId) params.set("patientId", patientId)
  return (await api(`/voice/calls?${params}`, { signal })).json()
}

/** One call in full: who said what, and Vyora's own analysis (unverified). */
export interface VoiceCallDetail extends VoiceCall {
  vyoraCallId: string | null
  vyoraAgentId: string | null
  startedBy: "scheduler" | "staff"
  /** In order; the patient's words verbatim. */
  transcript: { who: "agent" | "patient"; text: string }[]
  summary: string | null
  classification: string | null
  analysisFields: { name: string; value: string }[]
  updatedAt: string | null
}

export async function getCall(id: string, signal?: AbortSignal): Promise<VoiceCallDetail> {
  return (await api(`/voice/calls/${id}`, { signal })).json()
}

export async function getVoiceStatus(signal?: AbortSignal): Promise<VoiceStatus> {
  return (await api("/voice/status", { signal })).json()
}

export async function listAgents(signal?: AbortSignal): Promise<VoiceAgent[]> {
  return (await api("/voice/agents", { signal })).json()
}

/** Turn a language's agent on or off (clinic staff). */
export async function switchAgent(id: string, active: boolean): Promise<VoiceAgent> {
  const res = await api(`/voice/agents/${id}`, { method: "PATCH", headers: json, body: JSON.stringify({ active }) })
  return res.json()
}

/** Follow-up calls, one per visit (its latest call). */
export async function listFollowUps(signal?: AbortSignal): Promise<VoiceCall[]> {
  return (await api("/voice/follow-ups?limit=100", { signal })).json()
}

/** Staff checked a call's outcome; pass `outcome` only to correct it. */
export async function reviewCall(id: string, outcome?: ReviewOutcome): Promise<VoiceCall> {
  const res = await api(`/voice/calls/${id}/review`, { method: "POST", headers: json, body: JSON.stringify(outcome ? { outcome } : {}) })
  return res.json()
}

// ---- booking calls (C) ----

/** Who a booking call is for: a patient, an appointment to move (APT-####) or a follow-up call. */
export interface BookingTarget {
  patientId?: string
  appointmentId?: string
  followUpCallId?: string
}

export interface BookingSlot {
  index: number
  date: string
  start: string
  end: string
}

export interface BookingPlan {
  patientId: string
  patientName: string
  language: string
  doctorId: string | null
  doctorName: string | null
  slots: BookingSlot[]
  /** Exactly what the call would say. */
  message: string | null
  question: string | null
  /** Why the call can't be placed (staff call by hand). */
  problem: string | null
  replacesAppointment: string | null
}

export interface BookingOffer {
  call: VoiceCall
  slots: BookingSlot[]
  /** The patient's pick as read from the transcript: unverified. */
  chosenIndex: number | null
  confirmedIndex: number | null
  state: "offered" | "proposed" | "manual" | "confirmed" | "closed"
  doctorId: string | null
  doctorName: string | null
  replacesAppointment: string | null
  followUpCallId: string | null
  createdAt: string
}

export interface OfferConfirmed {
  appointmentId: string
  date: string
  start: string
  doctorName: string
  oldCancelled: boolean
  notes: string[]
}

/** The slots a booking call would offer and what it would say. Nothing is dialled. */
export async function previewBookingCall(target: BookingTarget & { doctorId?: string }, signal?: AbortSignal): Promise<BookingPlan> {
  const res = await api("/voice/booking-calls/preview", { method: "POST", headers: json, body: JSON.stringify(target), signal })
  return res.json()
}

/** Place the booking call (dry run by default); the server works the slots out again. */
export async function startBookingCall(target: BookingTarget & { doctorId?: string; requestId: string }): Promise<{ call: VoiceCall; slots: BookingSlot[] }> {
  const res = await api("/voice/booking-calls", { method: "POST", headers: json, body: JSON.stringify(target) })
  return res.json()
}

/** Booking requests; open ones are the "Needs review" list. */
export async function listBookingOffers(signal?: AbortSignal): Promise<BookingOffer[]> {
  return (await api("/voice/booking-offers?open=true", { signal })).json()
}

/** Book the slot (re-checked against the calendar now) and settle the request. */
export async function confirmBookingOffer(callId: string, body: { slotIndex?: number; cancelOld: boolean }): Promise<OfferConfirmed> {
  const res = await api(`/voice/booking-offers/${callId}/confirm`, { method: "POST", headers: json, body: JSON.stringify(body), timeoutMs: 60_000 })
  return res.json()
}

/** Staff dealt with the request by hand. */
export async function closeBookingOffer(callId: string): Promise<void> {
  await api(`/voice/booking-offers/${callId}/close`, { method: "POST" })
}

/** "Thu 17 Dec, 09:30" in the UI language. */
export function slotLabel(slot: BookingSlot, language: string) {
  const day = new Date(`${slot.date}T00:00:00`).toLocaleDateString(language, { weekday: "short", day: "numeric", month: "short" })
  return `${day}, ${slot.start}`
}

// ---- Prescription read-back calls (feature D) ----

/** Who to call with their prescription: a patient, or the reminder call where they raised a question. */
export type ReadbackTarget = { patientId: string } | { sourceCallId: string }

export interface ReadbackPlan {
  patientId: string
  patientName: string
  language: string
  prescriptionId: string | null
  prescriptionVersion: number | null
  doctorName: string | null
  approvedOn: string | null
  medicineCount: number
  /** Exactly what the call would say. The expected answer to the identity question is never sent here. */
  message: string | null
  identityQuestion: string | null
  question: string | null
  /** Why the call can't be placed (staff call by hand). */
  problem: string | null
}

export interface PatientQuestion {
  id: string
  callId: string
  callPurpose: CallPurpose | "test" | null
  askedAt: string | null
  /** The patient's words, verbatim. */
  question: string
  /** The assistant's English rendering: unverified. */
  english: string | null
  language: string
  excerpt: { who: "agent" | "patient"; text: string }[]
  status: "open" | "answered"
  answeredAt: string | null
}

/** What a read-back call would say, or why it can't be placed. Nothing is dialled. */
export async function previewReadbackCall(target: ReadbackTarget, signal?: AbortSignal): Promise<ReadbackPlan> {
  const res = await api("/voice/readback-calls/preview", { method: "POST", headers: json, body: JSON.stringify(target), signal })
  return res.json()
}

/** Place the read-back call (dry run by default); the server reads the prescription again. */
export async function startReadbackCall(target: ReadbackTarget & { requestId: string }): Promise<VoiceCall> {
  const res = await api("/voice/readback-calls", { method: "POST", headers: json, body: JSON.stringify(target) })
  return res.json()
}

/** Questions the patient asked on calls, for the doctor (verbatim, newest first). */
export async function listPatientQuestions(patientId: string, signal?: AbortSignal): Promise<PatientQuestion[]> {
  return (await api(`/voice/patients/${patientId}/questions`, { signal })).json()
}

export async function markQuestionAnswered(id: string): Promise<void> {
  await api(`/voice/questions/${id}/answered`, { method: "POST" })
}
