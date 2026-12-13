/** 75 → "1:15". */
export function callLength(seconds: number | null) {
  return seconds == null ? "—" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/** Chat bubbles for call and interpreter transcripts: clinic/doctor on the left, patient on the right. */
export const CHAT_LEFT = "rounded-es-sm bg-blue-100 text-blue-950 dark:bg-blue-950/60 dark:text-blue-50"
export const CHAT_RIGHT = "rounded-ee-sm bg-blue-600 text-white"
