// Offline report and prescription drafts: the clinic box's small language model (qwen2.5 1.5B,
// POST /inference on the gateway, port 8010) writes them from the interpreter's conversation when
// Samvad's server can't be reached. The prompts are kept short and literal for a 1.5B model: one
// job each, a fixed plain-text layout, and "only what was said". These drafts aren't stored: the doctor
// reviews, edits and copies the draft. A session saved offline also gets its summary from here
// (draftSessionSummary), kept with it until it syncs.
import { getLanguage } from "@/i18n/languages"
import { ApiError } from "@/lib/api"
import { getOfflineSettings } from "@/features/settings/offline-settings"

/** One line of the conversation: who said it, what they said, and its translation (if any). */
export type ConversationLine = { speaker: "doctor" | "patient"; text: string; language: string; translation: string | null; target: string }

/**
 * The model's context is 4096 tokens for the prompt and the answer together: about 4500 characters
 * of conversation (Indian scripts take more tokens than English), the instructions and up to 800
 * tokens of answer fit. A longer conversation keeps its most recent part.
 */
const MAX_CONVERSATION_CHARS = 4500

/** The conversation as the model reads it: English where Samvad translated into English, else as said. */
export function conversationText(lines: ConversationLine[]): string {
  const out = lines
    .filter((l) => l.text.trim())
    .map((l) => {
      const who = l.speaker === "doctor" ? "Doctor" : "Patient"
      const english = l.language === "en" ? l.text : l.target === "en" ? l.translation : null
      if (english) return `${who}: ${english.trim()}`
      const said = `${who} (${getLanguage(l.language).englishName}): ${l.text.trim()}`
      return l.translation ? `${said}\n   [${getLanguage(l.target).englishName}: ${l.translation.trim()}]` : said
    })
    .join("\n")
  return out.length > MAX_CONVERSATION_CHARS ? `...\n${out.slice(-MAX_CONVERSATION_CHARS)}` : out
}

export const REPORT_SYSTEM = `You are a medical scribe. You write a short consultation report in English from a conversation between a doctor and a patient.
Rules:
- Use only facts stated in the conversation.
- Never invent symptoms, findings, diagnoses, medicines, doses, tests or dates.
- If a heading was not discussed, write "Not recorded".
- Do not add opinions or conclusions the doctor did not say.
- Plain text, no markdown, no bold. Short sentences.`

export const reportPrompt = (conversation: string) => `Conversation:
"""
${conversation}
"""

Write the report under exactly these headings, in this order. Put each heading on its own line and its text after it.
Chief complaint: (the main problem, in a few words)
History of present illness: (what the patient said about it: since when, how it feels)
Medical history: (past illnesses or conditions mentioned)
Allergies: (allergies the patient mentioned)
Current medications: (medicines the patient was already taking before this visit, not the new ones)
Examination: (measurements and findings the doctor stated, such as temperature or blood pressure)
Assessment: (the diagnosis or impression the doctor said)
Plan and advice: (medicines prescribed with dose and duration, tests, and other advice)
Follow-up: (when the patient should come back)

Write only the headings and their text, without the words in brackets.`

export const PRESCRIPTION_SYSTEM = `You are a medical scribe. You write down the prescription a doctor gave in a conversation with a patient.
Rules:
- List only medicines the doctor prescribed in the conversation.
- Never add a medicine, dose, frequency or duration that was not said.
- Write "not said" for any detail the doctor did not say.
- If the doctor prescribed no medicine, write "No medicines prescribed".
- Plain text only, no markdown, no bold.`

export const prescriptionPrompt = (conversation: string) => `Conversation:
"""
${conversation}
"""

Write the prescription in exactly this layout:
Medicines:
- <medicine name> | <dose> | <how often> | <for how long> | <instructions, e.g. after food>
Advice: <other advice the doctor gave, such as diet, water, rest or tests, or none>
Follow-up: <when the patient should come back, or none>`

/** `cut`: the answer stopped at max_tokens (finish_reason "length"). */
export type InferenceResult = { text: string; model: string; seconds: number | null; cut: boolean }

/** One call to the box's /inference (through the frontend server's /box relay, like the interpreter). */
export async function boxInference(
  { system, prompt, maxTokens = 700, temperature = 0.1 }: { system: string; prompt: string; maxTokens?: number; temperature?: number },
  signal?: AbortSignal,
): Promise<InferenceResult> {
  const s = getOfflineSettings()
  const timeout = AbortSignal.timeout(180_000)
  let res: Response
  try {
    res = await fetch("/box/interp/inference", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(s.host ? { "X-Box-Host": s.host, "X-Box-Port": String(s.interpreterPort) } : {}),
      },
      body: JSON.stringify({ system, prompt, max_tokens: maxTokens, temperature, stream: false }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    })
  } catch (err) {
    if (signal?.aborted) throw err
    throw new ApiError(503, "The clinic box can't be reached. Check that it is on and connected to this network.")
  }
  if (!res.ok) {
    let detail = `The clinic box's model failed (error ${res.status})`
    try {
      const d = ((await res.json()) as { detail?: unknown }).detail
      if (typeof d === "string") detail = d
      else if (d && typeof (d as { message?: unknown }).message === "string") detail = (d as { message: string }).message
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail)
  }
  const body = (await res.json()) as { text?: string; model?: string; finish_reason?: string; timings_s?: { total?: number } }
  // Small models add markdown anyway: the draft is plain text.
  const text = String(body.text ?? "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#+\s*/gm, "")
    .trim()
  if (!text) throw new ApiError(502, "The clinic box's model returned nothing")
  return { text, model: String(body.model ?? ""), seconds: body.timings_s?.total ?? null, cut: body.finish_reason === "length" }
}

/** A draft consultation report from the conversation. */
export const draftReport = (lines: ConversationLine[], signal?: AbortSignal) =>
  boxInference({ system: REPORT_SYSTEM, prompt: reportPrompt(conversationText(lines)), maxTokens: 800 }, signal)

/** A draft prescription from the conversation. */
export const draftPrescription = (lines: ConversationLine[], signal?: AbortSignal) =>
  boxInference({ system: PRESCRIPTION_SYSTEM, prompt: prescriptionPrompt(conversationText(lines)), maxTokens: 500 }, signal)

/** Languages the box's /translate knows (its /languages "translation"), as Samvad codes. */
export const BOX_TRANSLATION_LANGUAGES = [
  "as", "bn", "brx", "doi", "en", "gu", "hi", "kn", "gom", "ks", "mai", "ml", "mni", "mr", "ne", "or", "pa", "sa", "sat",
  "sd", "ta", "te", "ur",
] as const

const boxCode = (code: string) => (code === "gom" ? "kok" : code === "bho" ? "hi" : code)

/**
 * A draft (English) in another language, on the box's /translate (IndicTrans2), line by line so the
 * layout stays: each line's "- " stays, and a prescription line's " | " cells are translated one by
 * one (the translator would turn "|" into "।").
 */
export async function translateDraft(text: string, target: string, signal?: AbortSignal): Promise<string> {
  const lines = text.split("\n")
  const pieces: string[] = []
  const layout = lines.map((line) => {
    const bullet = /^\s*-\s+/.exec(line)?.[0] ?? ""
    const cells = line.slice(bullet.length).split(" | ")
    return {
      bullet,
      cells: cells.map((cell) => {
        if (!/\p{L}/u.test(cell)) return { keep: cell }
        pieces.push(cell.trim())
        return { at: pieces.length - 1 }
      }),
    }
  })
  if (!pieces.length) return text
  const s = getOfflineSettings()
  const timeout = AbortSignal.timeout(120_000)
  let res: Response
  try {
    res = await fetch("/box/interp/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(s.host ? { "X-Box-Host": s.host, "X-Box-Port": String(s.interpreterPort) } : {}) },
      body: JSON.stringify({ text: pieces, src_lang: "en", tgt_lang: boxCode(target) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    })
  } catch (err) {
    if (signal?.aborted) throw err
    throw new ApiError(503, "The clinic box can't be reached. Check that it is on and connected to this network.")
  }
  if (!res.ok) {
    let detail = `The clinic box couldn't translate (error ${res.status})`
    try {
      const d = ((await res.json()) as { detail?: unknown }).detail
      if (typeof d === "string") detail = d
      else if (d && typeof (d as { message?: unknown }).message === "string") detail = (d as { message: string }).message
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail)
  }
  const out = ((await res.json()) as { translation?: { text?: unknown } }).translation?.text
  const done = Array.isArray(out) ? out.map(String) : typeof out === "string" ? [out] : []
  if (done.length !== pieces.length) throw new ApiError(502, "The clinic box's translation came back incomplete")
  return layout.map(({ bullet, cells }) => bullet + cells.map((c) => ("keep" in c ? c.keep : done[c.at])).join(" | ")).join("\n")
}

// ── A session's summary for the patient's record, when it is saved offline ──────────────────────
// The same sections and layout as Claude's summary online (backend interpreter_session_service.py),
// so the patient's record shows it as usual; Claude rewrites it after the session syncs.

export const SUMMARY_SECTIONS = [
  "Reason for visit",
  "What the patient said",
  "What the doctor said or advised",
  "Medicines, doses and numbers mentioned",
  "Follow-up",
  "To check",
] as const

export const SUMMARY_SYSTEM = `You are a medical scribe. You summarise a conversation between a doctor and a patient for the patient's record, in English.
Rules:
- Use only what was said in the conversation.
- Never invent symptoms, findings, diagnoses, medicines, doses, tests or dates.
- Short points. Plain text only, no markdown, no bold.`

export const summaryPrompt = (conversation: string) => `Conversation:
"""
${conversation}
"""

Write the summary under exactly these headings, in this order. Put each heading on its own line, then its points, one per line, each starting with "- ". If nothing was said for a heading, write "- none".
Reason for visit
- (why the patient came, in one sentence)
What the patient said
- (symptoms, history and concerns the patient described)
What the doctor said or advised
- (what the doctor asked, explained, advised or decided)
Medicines, doses and numbers mentioned
- (every medicine, dose, number, duration or test, exactly as said)
Follow-up
- (next steps and when to come back)
To check
- (unclear points, or where a translation may be wrong)

Write only the headings and the points, without the words in brackets.`

const EMPTY_POINT = /^(none|nil|not recorded|not said|not mentioned|n\/?a|-)\.?$/i
const headingKey = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "")
const SECTION_BY_KEY = new Map<string, string>(SUMMARY_SECTIONS.map((h) => [headingKey(h), h]))

/** The model's answer in the record's layout: a heading, then the reason or "- " points; empty sections left out. */
export function formatSummary(answer: string): string {
  const points = new Map<string, string[]>()
  let current: string[] | null = null
  const add = (line: string) => {
    const point = line.replace(/^([-*•]|\d+[.)])\s*/, "").trim()
    if (current && point && !EMPTY_POINT.test(point)) current.push(point)
  }
  for (const raw of answer.split("\n")) {
    const line = raw.trim()
    if (!line) continue
    const colon = line.indexOf(":")
    const heading = SECTION_BY_KEY.get(headingKey(colon > 0 ? line.slice(0, colon) : line))
    if (heading) {
      current = []
      points.set(heading, current)
      if (colon > 0) add(line.slice(colon + 1)) // "Reason for visit: fever"
    } else add(line)
  }
  return SUMMARY_SECTIONS.flatMap((h) => {
    const ps = points.get(h) ?? []
    if (!ps.length) return []
    return [h === "Reason for visit" ? `${h}\n${ps.join(" ")}` : `${h}\n${ps.map((p) => `- ${p}`).join("\n")}`]
  })
    .join("\n\n")
    .slice(0, 12000) // interpreter_sessions.summary check
}

/** The prescription draft's medicine lines, as the record's "Medicines prescribed": "Paracetamol, 500 mg, twice a day". */
export function prescribedMedicines(prescription: string): string[] {
  const out: string[] = []
  let inMedicines = false
  for (const raw of prescription.split("\n")) {
    const line = raw.trim()
    if (/^medicines\s*:/i.test(line)) inMedicines = true
    else if (/^(advice|follow-up)\s*:/i.test(line)) inMedicines = false
    else if (inMedicines && /^[-*•]/.test(line)) {
      const cells = line
        .replace(/^[-*•]\s*/, "")
        .split("|")
        .map((c) => c.trim())
        .filter((c) => c && !EMPTY_POINT.test(c))
      if (cells.length && !/no medicines prescribed/i.test(cells[0])) out.push(cells.join(", ").slice(0, 300))
    }
  }
  return out.slice(0, 12)
}

/**
 * The summary and prescribed medicines of a session saved offline, from the clinic box's model
 * (two calls: about 10 s). Null parts when the box can't write them; the session is saved anyway.
 */
export async function draftSessionSummary(lines: ConversationLine[]): Promise<{ summary: string | null; medicines: string[] }> {
  const conversation = conversationText(lines)
  const [summary, prescription] = await Promise.allSettled([
    boxInference({ system: SUMMARY_SYSTEM, prompt: summaryPrompt(conversation), maxTokens: 800 }),
    boxInference({ system: PRESCRIPTION_SYSTEM, prompt: prescriptionPrompt(conversation), maxTokens: 500 }),
  ])
  return {
    summary: summary.status === "fulfilled" ? formatSummary(summary.value.text) || null : null,
    medicines: prescription.status === "fulfilled" ? prescribedMedicines(prescription.value.text) : [],
  }
}
