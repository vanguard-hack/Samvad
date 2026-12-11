import type { CallStatus } from "./voice-api"

/** Badge colours per call status (Phone calls page and the patient's Phone calls tab). */
export const CALL_STATUS_STYLE: Record<CallStatus, string> = {
  planned: "text-muted-foreground",
  blocked: "border-caution/40 bg-caution-soft text-caution",
  dry_run: "text-muted-foreground",
  dialing: "border-primary/40 text-primary",
  registered: "border-primary/40 text-primary",
  ongoing: "border-primary/40 text-primary",
  completed: "border-success/40 text-success",
  no_answer: "text-muted-foreground",
  voicemail: "text-muted-foreground",
  failed: "border-danger/30 bg-danger-soft text-danger",
}

/** 75 → "1:15". */
export function callLength(seconds: number | null) {
  return seconds == null ? "—" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
