import { PRIORITIES, type PatientRow, type Priority, type QueueStatus } from "./patients-api"

/** Priority badge colours: safety semantics only (danger / caution / neutral). */
export const PRIORITY_STYLE: Record<Priority | "none", string> = {
  high: "border-transparent bg-danger-soft text-danger",
  medium: "border-transparent bg-caution-soft text-caution",
  low: "border-transparent bg-secondary text-secondary-foreground",
  none: "border-dashed text-muted-foreground",
}

/** Full colour fill for the severity dropdown on the patient's page ("" keeps the plain trigger). */
export const PRIORITY_FILL: Record<Priority | "none", string> = {
  high: "border-transparent bg-red-600 text-white dark:bg-red-600 dark:hover:bg-red-600",
  medium: "border-transparent bg-amber-500 text-white dark:bg-amber-500 dark:hover:bg-amber-500",
  low: "border-transparent bg-emerald-500 text-white dark:bg-emerald-600 dark:hover:bg-emerald-600",
  none: "",
}

export const STATUS_STYLE: Record<QueueStatus, string> = {
  needs_action: "border-transparent bg-danger-soft text-danger",
  in_progress: "border-transparent bg-primary/10 text-primary",
  waiting: "border-transparent bg-caution-soft text-caution",
  completed: "border-transparent bg-verified-soft text-verified",
}

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2, none: 3 }

/**
 * Clinical-operational urgency: doctor-set priority first, then the soonest
 * appointment, then the most recent activity.
 */
export function byUrgency(a: PatientRow, b: PatientRow) {
  const p = PRIORITY_RANK[a.priority ?? "none"] - PRIORITY_RANK[b.priority ?? "none"]
  if (p) return p
  return byAppointment(a, b) || +new Date(b.last_event_at) - +new Date(a.last_event_at)
}

/** Soonest upcoming appointment first, then past ones (latest first), then patients with none. */
export function byAppointment(a: PatientRow, b: PatientRow) {
  const rank = (p: PatientRow) =>
    !p.appointment ? [2, 0] : p.appointment.upcoming ? [0, +new Date(p.appointment.at)] : [1, -new Date(p.appointment.at)]
  const [ra, ta] = rank(a)
  const [rb, tb] = rank(b)
  return ra - rb || ta - tb
}

export const byLastEvent = (a: PatientRow, b: PatientRow) => +new Date(b.last_event_at) - +new Date(a.last_event_at)

export const PRIORITY_OPTIONS = [...PRIORITIES, "none"] as const

/** "today, 7:42 AM" / "yesterday, 3:18 PM" / "Sep 28". */
export function eventWhen(iso: string, lang: string) {
  const d = new Date(iso)
  const now = new Date()
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000)
  const time = d.toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" })
  if (days <= 1) return `${new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-days, "day")}, ${time}`
  return d.toLocaleDateString(lang, { month: "short", day: "numeric" })
}
