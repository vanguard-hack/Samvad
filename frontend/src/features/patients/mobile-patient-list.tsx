import { ChevronLeft, ChevronRight, ListFilter, Plus, Search, X } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router"

import { BottomSheet } from "@/components/bottom-sheet"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { patientCode, QUEUE_STATUSES, type PatientRow, type QueueStatus } from "./patients-api"
import { byAppointment, byLastEvent, byUrgency, PRIORITY_OPTIONS, PRIORITY_STYLE, STATUS_STYLE } from "./queue-meta"

const PAGE_SIZE = 10

const MOBILE_SORTS = {
  urgency: byUrgency,
  appointment: byAppointment,
  lastEvent: byLastEvent,
  name: (a: PatientRow, b: PatientRow) => a.full_name.localeCompare(b.full_name),
}
export type MobileSort = keyof typeof MOBILE_SORTS
export type StatusFilter = "all" | QueueStatus

type Props = {
  patients: PatientRow[]
  loading: boolean
  loadError: boolean
  onRetry: () => void
  onAdd: () => void
  query: string
  onQueryChange: (q: string) => void
  status: StatusFilter
  onStatusChange: (s: StatusFilter) => void
  priority: string
  onPriorityChange: (p: string) => void
  sort: MobileSort
  onSortChange: (s: MobileSort) => void
}

/**
 * Patients on a phone: the whole page is the list, no box around it. A big title, a search bar
 * with a filter button (the filters rise from the bottom), then one record per patient: name,
 * severity with age and symptoms under it, status on the right. Ten to a page; tapping a record
 * opens the patient's full record. A large round + registers a new patient.
 */
export function MobilePatientList({
  patients,
  loading,
  loadError,
  onRetry,
  onAdd,
  query,
  onQueryChange,
  status,
  onStatusChange,
  priority,
  onPriorityChange,
  sort,
  onSortChange,
}: Props) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [page, setPage] = useState(0)

  const term = query.trim().toLowerCase()
  const matches = (p: PatientRow, s: StatusFilter, pr: string) =>
    (s === "all" || p.queue_status === s) &&
    (pr === "all" || (p.priority ?? "none") === pr) &&
    (!term || [p.full_name, patientCode(p.patient_number), p.reason ?? "", p.clinic ?? ""].join(" ").toLowerCase().includes(term))
  const rows = patients.filter((p) => matches(p, status, priority)).sort(MOBILE_SORTS[sort])

  // Back to the first page whenever what's listed changes.
  const listKey = `${term}|${status}|${priority}|${sort}`
  const [seenKey, setSeenKey] = useState(listKey)
  if (seenKey !== listKey) {
    setSeenKey(listKey)
    setPage(0)
  }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const shown = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)

  const active = (status !== "all" ? 1 : 0) + (priority !== "all" ? 1 : 0) + (sort !== "urgency" ? 1 : 0)
  const statusCount = (s: StatusFilter) => patients.filter((p) => matches(p, s, priority)).length
  const priorityCount = (pr: string) => patients.filter((p) => matches(p, status, pr)).length

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-4 pt-4">
        <h1 className="text-[32px] leading-tight font-bold tracking-tight">{t("patients.title")}</h1>
        <div className="mt-3 flex items-center gap-2">
          <label className="relative flex h-11 min-w-0 flex-1 items-center">
            <Search className="pointer-events-none absolute start-3.5 size-[18px] text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={t("patients.searchPlaceholder")}
              aria-label={t("table.search")}
              className="h-full w-full rounded-full bg-foreground/[0.05] ps-10 pe-10 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring dark:bg-foreground/[0.08] [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange("")}
                aria-label={t("table.clearSearch")}
                className="absolute end-2 grid size-7 place-items-center rounded-full text-muted-foreground"
              >
                <X className="size-4" />
              </button>
            )}
          </label>
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            aria-label={t("table.filterRows")}
            aria-haspopup="dialog"
            className="relative grid size-11 shrink-0 place-items-center rounded-full bg-foreground/[0.05] outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-foreground/10 dark:bg-foreground/[0.08]"
          >
            <ListFilter className="size-5" aria-hidden="true" />
            {active > 0 && (
              <span className="absolute -top-0.5 -end-0.5 grid size-[18px] place-items-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground tabular-nums">
                {active}
              </span>
            )}
          </button>
        </div>
      </div>

      {loadError && (
        <p role="alert" className="mx-4 mt-3 flex items-center gap-2 text-sm text-destructive">
          {t("patients.loadError")}
          <Button variant="outline" size="xs" onClick={onRetry}>
            {t("patients.retry")}
          </Button>
        </p>
      )}

      {/* The records: edge to edge, a hairline between them. Room at the end for the + button. */}
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-24">
        {loading && patients.length === 0 ? (
          <ul aria-label={t("table.loadingRows")} className="divide-y">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3.5">
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3 w-56" />
                </div>
                <Skeleton className="h-5 w-20 rounded-full" />
              </li>
            ))}
          </ul>
        ) : rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium">{patients.length ? t("table.noMatches") : t("table.empty")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{patients.length ? t("table.noMatchesHint") : t("table.emptyHint")}</p>
          </div>
        ) : (
          <ul className="divide-y border-y">
            {shown.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/patients/${p.id}`)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-start outline-none active:bg-foreground/[0.04] focus-visible:bg-foreground/[0.04]"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-base font-semibold">{p.full_name}</span>
                      {p.pending && <span className="shrink-0 text-xs text-caution">{t("sync.notSynced")}</span>}
                    </span>
                    <span className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
                      <Badge variant="outline" className={cn("h-5 shrink-0 px-2 text-[11px]", PRIORITY_STYLE[p.priority ?? "none"])}>
                        {t(`queue.priority.${p.priority ?? "none"}`)}
                      </Badge>
                      <span className="truncate">
                        {t("patients.ageSex", { age: p.age, sex: t(`patients.sex.${p.sex}`) })}
                        {" · "}
                        {p.reason || t("queue.noReason")}
                      </span>
                    </span>
                  </span>
                  <Badge variant="outline" className={cn("h-6 shrink-0 px-2.5 text-xs", STATUS_STYLE[p.queue_status])}>
                    {t(`queue.status.${p.queue_status}`)}
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        )}

        {rows.length > PAGE_SIZE && (
          <nav aria-label={t("table.pagination")} className="flex items-center justify-between px-4 pt-4">
            <span className="text-sm text-muted-foreground tabular-nums">
              {t("table.range", { start: current * PAGE_SIZE + 1, end: current * PAGE_SIZE + shown.length, total: rows.length })}
            </span>
            <span className="flex items-center gap-2">
              <PageButton label={t("table.previousPage")} disabled={current === 0} onClick={() => setPage(current - 1)}>
                <ChevronLeft className="rtl:-scale-x-100" />
              </PageButton>
              <span className="min-w-12 text-center text-sm font-medium tabular-nums">
                {current + 1} / {pages}
              </span>
              <PageButton label={t("table.nextPage")} disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                <ChevronRight className="rtl:-scale-x-100" />
              </PageButton>
            </span>
          </nav>
        )}
      </div>

      {/* New patient: a large round button floating over the list's bottom corner. */}
      <button
        type="button"
        onClick={onAdd}
        aria-label={t("patients.add")}
        title={t("patients.add")}
        className="absolute end-4 bottom-4 z-10 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background outline-none transition-transform focus-visible:ring-ring active:scale-95"
      >
        <Plus className="size-6" aria-hidden="true" />
      </button>

      <BottomSheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title={t("queue.mobile.filters")}
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              className="h-12 rounded-full px-5 text-base"
              disabled={active === 0}
              onClick={() => {
                onStatusChange("all")
                onPriorityChange("all")
                onSortChange("urgency")
              }}
            >
              {t("queue.clear")}
            </Button>
            <Button className="h-12 flex-1 rounded-full text-base" onClick={() => setFiltersOpen(false)}>
              {t("queue.mobile.show", { count: rows.length })}
            </Button>
          </div>
        }
      >
        <FilterGroup label={t("queue.col.status")}>
          {(["all", ...QUEUE_STATUSES] as StatusFilter[]).map((s) => (
            <Chip key={s} selected={status === s} onClick={() => onStatusChange(s)}>
              {s === "all" ? t("queue.all") : t(`queue.status.${s}`)}
              <span className="tabular-nums opacity-60">{statusCount(s)}</span>
            </Chip>
          ))}
        </FilterGroup>
        <FilterGroup label={t("queue.col.severity")}>
          {["all", ...PRIORITY_OPTIONS].map((pr) => (
            <Chip key={pr} selected={priority === pr} onClick={() => onPriorityChange(pr)}>
              {pr === "all" ? t("queue.all") : t(`queue.priority.${pr}`)}
              <span className="tabular-nums opacity-60">{priorityCount(pr)}</span>
            </Chip>
          ))}
        </FilterGroup>
        <FilterGroup label={t("queue.sortBy")}>
          {(Object.keys(MOBILE_SORTS) as MobileSort[]).map((k) => (
            <Chip key={k} selected={sort === k} onClick={() => onSortChange(k)}>
              {t(`queue.sort.${k}`)}
            </Chip>
          ))}
        </FilterGroup>
      </BottomSheet>
    </div>
  )
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="py-3">
      <legend className="mb-2.5 text-sm font-medium text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  )
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "bg-foreground text-background" : "bg-foreground/[0.05] active:bg-foreground/10 dark:bg-foreground/[0.08]",
      )}
    >
      {children}
    </button>
  )
}

function PageButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="grid size-10 place-items-center rounded-full bg-foreground/[0.05] outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-foreground/10 disabled:opacity-40 dark:bg-foreground/[0.08] [&_svg]:size-5"
    >
      {children}
    </button>
  )
}
