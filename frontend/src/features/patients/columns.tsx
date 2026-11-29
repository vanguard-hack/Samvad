import { Eye, MoreHorizontal, Pencil } from "lucide-react"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import type { DataTableColumn } from "@/components/data-table/data-table"
import { Badge } from "@/components/ui/badge"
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
import { patientCode, QUEUE_STATUSES, type PatientRow, type QueuePatch } from "./patients-api"
import { clockLabel, eventWhen, PRIORITY_OPTIONS, PRIORITY_STYLE, shortDuration, STATUS_STYLE } from "./queue-meta"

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
      {
        id: "full_name",
        header: t("queue.col.patient"),
        value: (p) => p.full_name,
        sortable: true,
        cell: (p) => (
          <div className="flex flex-col leading-tight">
            <Link to={`/patients/${p.id}`} className="text-sm font-semibold hover:underline">
              {p.full_name}
            </Link>
            <span className="text-[11px] text-muted-foreground">
              {p.age} · {p.consent === "declined" ? t("patients.notSaved") : patientCode(p.patient_number)}
            </span>
            <span className="text-[11px] text-muted-foreground">{p.clinic ?? t("queue.noClinic")}</span>
          </div>
        ),
      },
      {
        id: "reason",
        header: t("queue.col.reason"),
        value: (p) => p.reason,
        cell: (p) => (
          <div className="flex flex-col items-start gap-1">
            <span className={cn("text-xs", !p.reason && "text-muted-foreground")}>{p.reason ?? t("queue.noReason")}</span>
            <Badge variant="outline" className={PRIORITY_STYLE[p.priority ?? "none"]}>
              {t(`queue.priority.${p.priority ?? "none"}`)}
            </Badge>
          </div>
        ),
      },
      {
        id: "last_event_at",
        header: t("queue.col.lastEvent"),
        value: (p) => new Date(p.last_event_at),
        sortable: true,
        hideBelow: "md",
        cell: (p) => (
          <span className="text-xs text-muted-foreground">
            {t(`queue.event.${p.last_event}`)} · {eventWhen(p.last_event_at, lang)}
          </span>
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
          <Badge variant="outline" className={STATUS_STYLE[p.queue_status]}>
            {t(`queue.status.${p.queue_status}`)}
          </Badge>
        ),
      },
    ],
    [t, lang],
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
