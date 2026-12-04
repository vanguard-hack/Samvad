import { Eye, MoreHorizontal, Pencil } from "lucide-react"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import type { DataTableColumn } from "@/components/data-table/data-table"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { DotSelect } from "@/features/reports/history-selects"
import { patientCode, QUEUE_STATUSES, type PatientRow, type QueuePatch } from "./patients-api"
import { clockLabel, PRIORITY_OPTIONS, shortDuration } from "./queue-meta"

// Dot colours for the in-place dropdowns: severity (risk triage) and queue status.
const PRIORITY_DOT: Record<(typeof PRIORITY_OPTIONS)[number], string> = {
  high: "bg-red-500",
  medium: "bg-amber-500",
  low: "bg-emerald-500",
  none: "border border-dashed border-muted-foreground/60 bg-transparent",
}
const SEVERITY_RANK: Record<NonNullable<PatientRow["priority"]>, number> = { high: 0, medium: 1, low: 2 }
const QUEUE_STATUS_DOT: Record<(typeof QUEUE_STATUSES)[number], string> = {
  needs_action: "bg-red-500",
  in_progress: "bg-sky-500",
  waiting: "bg-amber-500",
  completed: "bg-emerald-500",
}

type Actions = {
  onUpdate: (row: PatientRow, patch: QueuePatch) => void
  onEdit: (row: PatientRow) => void
}

/** The patient queue in Spectrum UI's Data Table: its columns, and the menu revealed on each row. */
export function useQueueColumns({ onUpdate, onEdit }: Actions) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language

  const columns = useMemo<DataTableColumn<PatientRow>[]>(
    () => [
      // One piece of information per column (no "A / B" headers, nothing stacked).
      {
        id: "full_name",
        header: t("queue.col.patient"),
        value: (p) => p.full_name,
        sortable: true,
        cell: (p) => (
          <Link to={`/patients/${p.id}`} className="text-sm font-semibold hover:underline">
            {p.full_name}
          </Link>
        ),
      },
      {
        id: "age",
        header: t("queue.col.age"),
        value: (p) => p.age,
        sortable: true,
        numeric: true,
        hideBelow: "md",
        cell: (p) => <span className="text-sm tabular-nums">{p.age}</span>,
      },
      {
        id: "patient_number",
        header: t("queue.col.id"),
        value: (p) => (p.consent === "declined" ? "" : patientCode(p.patient_number)),
        sortable: true,
        hideBelow: "md",
        cell: (p) =>
          p.consent === "declined" ? (
            <span className="text-xs text-caution">{t("patients.notSaved")}</span>
          ) : (
            <span className="font-mono text-xs">{patientCode(p.patient_number)}</span>
          ),
      },
      {
        id: "reason",
        header: t("queue.col.reason"),
        value: (p) => p.reason,
        // Takes the leftover width and ends long text in an ellipsis, so the table never scrolls sideways.
        className: "w-full max-w-0",
        headerClassName: "w-full",
        cell: (p) => (
          <span title={p.reason ?? undefined} className={cn("block truncate text-sm", !p.reason && "text-muted-foreground")}>
            {p.reason ?? t("queue.noReason")}
          </span>
        ),
      },
      {
        id: "priority",
        header: t("queue.col.severity"),
        // Sorts by how serious it is: high, medium, low, then untriaged.
        value: (p) => (p.priority ? SEVERITY_RANK[p.priority] : 3),
        sortable: true,
        cell: (p) => (
          // The doctor's risk triage, changed in place.
          <DotSelect
            label={t("queue.severityFor", { name: p.full_name })}
            value={p.priority ?? "none"}
            options={PRIORITY_OPTIONS.map((o) => ({ value: o, label: t(`queue.priority.${o}`) }))}
            dot={(o) => PRIORITY_DOT[o]}
            onChange={(o) => onUpdate(p, { priority: o === "none" ? null : o })}
          />
        ),
      },
      {
        id: "due_at",
        header: t("queue.col.due"),
        // Blank due dates stay at the bottom in both directions.
        value: (p) => (p.due_at ? new Date(p.due_at) : null),
        sortable: true,
        cell: (p) => {
          const due = p.due_at
          if (!due) return <span className="text-xs text-muted-foreground">{t("queue.noDue")}</span>
          const ms = +new Date(due) - Date.now()
          const done = p.queue_status === "completed"
          const overdue = ms < 0 && !done
          return (
            <div className={cn("flex flex-col text-xs leading-tight", overdue && "text-danger")}>
              <span className="font-medium tabular-nums">{clockLabel(due, lang)}</span>
              {!done && (
                <span className={cn("text-[11px]", !overdue && "text-muted-foreground")}>
                  {overdue
                    ? t("queue.overdue", { duration: shortDuration(ms, lang) })
                    : t("queue.dueIn", { duration: shortDuration(ms, lang) })}
                </span>
              )}
            </div>
          )
        },
      },
      {
        id: "queue_status",
        header: t("queue.col.status"),
        value: (p) => t(`queue.status.${p.queue_status}`),
        cell: (p) => (
          <DotSelect
            label={t("queue.statusFor", { name: p.full_name })}
            value={p.queue_status}
            options={QUEUE_STATUSES.map((s) => ({ value: s, label: t(`queue.status.${s}`) }))}
            dot={(s) => QUEUE_STATUS_DOT[s]}
            onChange={(s) => onUpdate(p, { queue_status: s })}
          />
        ),
      },
    ],
    [t, lang, onUpdate],
  )

  const rowActions = (p: PatientRow) => (
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("queue.actions", { name: p.full_name })} />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuGroup>
            <DropdownMenuItem render={<Link to={`/patients/${p.id}`} />}>
              <Eye />
              {t("patients.open")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onEdit(p)}>
              <Pencil />
              {t("queue.editDetails")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{t("queue.col.status")}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={p.queue_status} onValueChange={(v) => onUpdate(p, { queue_status: v as PatientRow["queue_status"] })}>
                {QUEUE_STATUSES.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s}>
                    {t(`queue.status.${s}`)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{t("queue.priorityLabel")}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={p.priority ?? "none"}
                onValueChange={(v) => onUpdate(p, { priority: v === "none" ? null : (v as PatientRow["priority"]) })}
              >
                {PRIORITY_OPTIONS.map((o) => (
                  <DropdownMenuRadioItem key={o} value={o}>
                    {t(`queue.priority.${o}`)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
  )

  return { columns, rowActions }
}
