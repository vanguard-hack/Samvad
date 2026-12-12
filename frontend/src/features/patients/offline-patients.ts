// Patients while Samvad is offline: registrations, edits, queue changes and deletions that couldn't
// reach Supabase wait in the outbox (lib/offline/outbox.ts) and are replayed, in order, with the same
// functions the app uses online. Only consented patients ever get here (Critical Rule 3).
import { saveIntakeConversation } from "@/features/assistant/conversations-api"
import { enqueue, isNetworkError, itemsFor, listItems, QUEUED, removeKey, sendOrQueue, type OutboxItem } from "@/lib/offline/outbox"

import {
  createPatient,
  deletePatientRecord,
  eventFor,
  getPatient,
  markSavedByAssistant,
  saveIntakeRecording,
  updatePatient,
  updatePatientQueue,
  type NewPatient,
  type PatientDeleted,
  type PatientPatch,
  type PatientRow,
  type QueuePatch,
} from "./patients-api"
import type { IntakeTurn } from "./use-voice-intake"

/** The code a registration shows until it syncs and Supabase gives it its SMV number. */
export const PENDING_CODE = "SMV-pending"

interface CreatePayload {
  /** The patient as shown on this device; its id becomes the Supabase id. */
  row: PatientRow
  fields: NewPatient
  recording: IntakeTurn[]
  byAssistant: boolean
}
interface UpdatePayload {
  base: PatientRow
  patch: PatientPatch
}
interface QueuePayload {
  id: string
  patch: QueuePatch
  at: string
}
interface DeletePayload {
  id: string
}

/** Keeps a registration that couldn't reach Supabase on this device. Returns the row to show. */
export async function queueCreate(id: string, fields: NewPatient, recording: IntakeTurn[], byAssistant: boolean): Promise<PatientRow> {
  const now = new Date().toISOString()
  const row: PatientRow = {
    ...fields,
    id,
    patient_number: 0,
    consent: "given",
    intake_log: [],
    clinic: null,
    reason: null,
    priority: null,
    queue_status: "needs_action",
    last_event: recording.length ? "voice_intake" : "registered",
    last_event_at: now,
    due_at: null,
    appointment: null,
    visits: 0,
    last_visit: now.slice(0, 10),
    created_at: now,
    pending: true,
  }
  const payload: CreatePayload = { row, fields, recording, byAssistant }
  await enqueue({ kind: "patient.create", key: row.id, label: row.full_name, payload })
  return row
}

/** Edit patient: saved now, or kept for later when offline. */
export async function updateOrQueue(patient: PatientRow, patch: PatientPatch): Promise<PatientRow> {
  const payload: UpdatePayload = { base: patient, patch }
  const result = await sendOrQueue({ kind: "patient.update", key: patient.id, label: patient.full_name, payload }, () =>
    updatePatient(patient, patch),
  )
  return result === QUEUED ? { ...patient, ...patch, pending: true } : result
}

/** A queue change (status, priority, details): saved now, or kept for later when offline. */
export async function updateQueueOrQueue(patient: PatientRow, patch: QueuePatch): Promise<PatientRow> {
  const payload: QueuePayload = { id: patient.id, patch, at: new Date().toISOString() }
  const result = await sendOrQueue({ kind: "patient.queue", key: patient.id, label: patient.full_name, payload }, () =>
    updatePatientQueue(patient.id, patch),
  )
  return result === QUEUED ? withQueuePatch(patient, payload) : result
}

/**
 * Deletes a patient now, or when back online. One registered offline never reached Supabase, so
 * it and its waiting changes are just dropped from this device (returns null).
 */
export async function deleteOrQueue(id: string, name: string): Promise<PatientDeleted | typeof QUEUED | null> {
  if ((await itemsFor(id)).some((i) => i.kind === "patient.create")) {
    await removeKey(id)
    return null
  }
  const payload: DeletePayload = { id }
  return sendOrQueue({ kind: "patient.delete", key: id, label: name, payload }, () => deletePatientRecord(id))
}

const withQueuePatch = (p: PatientRow, { patch, at }: QueuePayload): PatientRow => ({
  ...p,
  ...patch,
  last_event: eventFor(patch),
  last_event_at: at,
  pending: true,
})

/**
 * The patients to show: Supabase's rows with this device's waiting changes on top (offline
 * registrations first, newest first; pending edits applied; pending deletions hidden).
 */
export async function applyOutbox(rows: PatientRow[]): Promise<PatientRow[]> {
  const items = await listItems().catch(() => [] as OutboxItem[])
  if (!items.length) return rows
  const byId = new Map(rows.map((r) => [r.id, r]))
  const added: string[] = []
  for (const item of items) {
    if (item.kind === "patient.create") {
      const { row } = item.payload as CreatePayload
      if (!byId.has(row.id)) {
        byId.set(row.id, row)
        added.unshift(row.id)
      }
    } else if (item.kind === "patient.update") {
      const { base, patch } = item.payload as UpdatePayload
      const row = byId.get(base.id)
      if (row) byId.set(row.id, { ...row, ...patch, pending: true })
    } else if (item.kind === "patient.queue") {
      const payload = item.payload as QueuePayload
      const row = byId.get(payload.id)
      if (row) byId.set(row.id, withQueuePatch(row, payload))
    } else if (item.kind === "patient.delete") {
      byId.delete((item.payload as DeletePayload).id)
    }
  }
  return [...added, ...rows.map((r) => r.id)].map((id) => byId.get(id)).filter((r): r is PatientRow => !!r)
}

/** A patient that exists only on this device (registered offline), with its waiting edits. */
export async function pendingPatient(id: string): Promise<PatientRow | null> {
  return (await applyOutbox([])).find((p) => p.id === id) ?? null
}

/** Optional steps behave as online (a refusal doesn't stop the registration), but a lost connection retries. */
const optional = (work: Promise<unknown>) =>
  work.catch((err) => {
    if (isNetworkError(err)) throw err
  })

async function replayCreate({ row: local, fields, recording, byAssistant }: CreatePayload) {
  let row: PatientRow
  try {
    row = await createPatient(fields, local.id)
  } catch (err) {
    // 23505: an earlier sync saved it before the connection dropped; finish that one.
    const saved = (err as { code?: string }).code === "23505" ? await getPatient(local.id) : null
    if (!saved) throw err
    row = saved
  }
  if (recording.length && !row.intake_log?.length) await optional(saveIntakeRecording(row, recording))
  if (byAssistant && row.last_event !== "assistant") await optional(markSavedByAssistant(row))
  if (recording.length) {
    const log = row.intake_log ?? []
    // shortcut: a connection lost after this conversation's first insert can save it twice on retry; make
    // saveIntakeConversation take a fixed id if that is ever seen.
    await optional(
      saveIntakeConversation(
        row,
        row.language,
        recording.map((turn, i) => ({ ...turn, audio_path: log[i]?.audio_path ?? null })),
      ),
    )
  }
}

/** Sends one waiting patient change (lib/offline/sync.ts). */
export async function replayPatient(item: OutboxItem): Promise<void> {
  switch (item.kind) {
    case "patient.create":
      return replayCreate(item.payload as CreatePayload)
    case "patient.update": {
      const { base, patch } = item.payload as UpdatePayload
      await updatePatient(base, patch)
      return
    }
    case "patient.queue": {
      const { id, patch } = item.payload as QueuePayload
      await updatePatientQueue(id, patch)
      return
    }
    case "patient.delete":
      try {
        await deletePatientRecord((item.payload as DeletePayload).id)
      } catch (err) {
        if ((err as { status?: number }).status !== 404) throw err // 404: already gone
      }
      return
    default:
      throw new Error(`Samvad can't sync this kind of change (${item.kind})`)
  }
}
