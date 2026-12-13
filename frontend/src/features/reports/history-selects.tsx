// Inline dropdowns for a visit in the patient's history, after the "Purchase" column of BoardUI's
// data table (boardui.com/components/data-table): a small select whose options each carry a
// coloured status dot, changed with one click right in the row.
import { useTranslation } from "react-i18next"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { APPOINTMENT_STATUSES, type AppointmentStatus } from "@/data/appointments"
import { SEVERITIES, type Severity } from "@/features/reports/reports-api"
import { cn } from "@/lib/utils"

const STATUS_DOT: Record<AppointmentStatus, string> = {
  scheduled: "bg-sky-500",
  active: "bg-emerald-500",
  needsReview: "bg-amber-500",
  followUp: "bg-indigo-500",
  closed: "bg-zinc-400",
  cancelled: "bg-red-500",
}

const SEVERITY_DOT: Record<Severity | "none", string> = {
  none: "border border-dashed border-muted-foreground/60 bg-transparent",
  mild: "bg-emerald-500",
  moderate: "bg-yellow-400",
  severe: "bg-orange-500",
  critical: "bg-red-600",
}

/** Full colour fill for the severity dropdown: the whole trigger and each option take the severity's colour. */
const SEVERITY_FILL: Record<Severity | "none", string> = {
  none: "",
  // dark: repeated because the trigger's own dark:bg-input/30 would otherwise win in dark mode.
  mild: "border-transparent bg-emerald-500 text-white dark:bg-emerald-600 dark:hover:bg-emerald-600",
  moderate: "border-transparent bg-yellow-400 text-yellow-950 dark:bg-yellow-400 dark:hover:bg-yellow-400",
  severe: "border-transparent bg-orange-500 text-white dark:bg-orange-500 dark:hover:bg-orange-500",
  critical: "border-transparent bg-red-600 text-white dark:bg-red-600 dark:hover:bg-red-600",
}

export function Dot({ className }: { className: string }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", className)} />
}

/** A compact select whose options each carry a coloured dot (shared with the patient queue). */
export function DotSelect<T extends string>({
  label,
  value,
  options,
  dot,
  fill,
  disabled,
  onChange,
  className,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  dot: (value: T) => string
  /** Colours the whole trigger and each option instead of showing a dot; "" keeps the dot. */
  fill?: (value: T) => string
  disabled?: boolean
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <Select value={value} onValueChange={(v) => v && v !== value && onChange(v as T)} items={options} disabled={disabled}>
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn(
          "w-[148px] shrink-0 rounded-[6px] data-[size=sm]:rounded-[6px]",
          fill?.(value) && cn(fill(value), "font-medium hover:opacity-90 dark:hover:opacity-90 [&_svg]:text-current"),
          className,
        )}
      >
        <SelectValue>
          {(v: T) => (
            <span className="flex min-w-0 items-center gap-2">
              {!fill?.(v) && <Dot className={dot(v)} />}
              <span className="truncate">{options.find((o) => o.value === v)?.label}</span>
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {fill?.(o.value) ? (
              <span className={cn("rounded-[4px] px-2 py-0.5 font-medium", fill(o.value))}>{o.label}</span>
            ) : (
              <span className="flex items-center gap-2">
                <Dot className={dot(o.value)} />
                {o.label}
              </span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The visit's status (the same statuses as the Consultations calendar). */
export function StatusSelect({ id, value, disabled, onChange }: { id: string; value: AppointmentStatus; disabled?: boolean; onChange: (s: AppointmentStatus) => void }) {
  const { t } = useTranslation()
  return (
    <DotSelect
      label={t("patientHistory.statusFor", { id })}
      value={value}
      options={APPOINTMENT_STATUSES.map((s) => ({ value: s, label: t(`consultations.status.${s}`) }))}
      dot={(s) => STATUS_DOT[s]}
      disabled={disabled}
      onChange={onChange}
    />
  )
}

/** How severe the case was at this visit; "Not set" until the doctor picks one. */
export function SeveritySelect({ id, value, disabled, onChange }: { id: string; value: Severity | null; disabled?: boolean; onChange: (s: Severity | null) => void }) {
  const { t } = useTranslation()
  const options: { value: Severity | "none"; label: string }[] = [
    { value: "none", label: t("patientHistory.severity.none") },
    ...SEVERITIES.map((s) => ({ value: s, label: t(`patientHistory.severity.${s}`) })),
  ]
  return (
    <DotSelect
      label={t("patientHistory.severityFor", { id })}
      value={value ?? "none"}
      options={options}
      dot={(s) => SEVERITY_DOT[s]}
      fill={(s) => SEVERITY_FILL[s]}
      disabled={disabled}
      onChange={(s) => onChange(s === "none" ? null : s)}
    />
  )
}
