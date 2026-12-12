/** 75 → "1:15". */
export function callLength(seconds: number | null) {
  return seconds == null ? "—" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
