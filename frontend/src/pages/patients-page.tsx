import { ArrowDownWideNarrow, ChevronDown, Plus, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router"

import { DataTable } from "@/components/data-table/data-table"
import { useDataTableLabels } from "@/components/data-table/use-data-table-labels"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { saveIntakeConversation } from "@/features/assistant/conversations-api"
import { useQueueColumns } from "@/features/patients/columns"
import { MobilePatientList, type StatusFilter } from "@/features/patients/mobile-patient-list"
import { NewPatientDialog, type NewPatientInput } from "@/features/patients/new-patient-dialog"
import {
  createPatient,
  eventFor,
  listPatients,
  markSavedByAssistant,
  patientCode,
  QUEUE_STATUSES,
  saveIntakeRecording,
  type PatientRow,
  type QueuePatch,
  type QueueStatus,
} from "@/features/patients/patients-api"
import { onPageAction } from "@/features/assistant/assistant-bus"
import { applyOutbox, PENDING_CODE, queueCreate, updateQueueOrQueue } from "@/features/patients/offline-patients"
import { isNetworkError } from "@/lib/offline/outbox"
import { SYNCED_EVENT } from "@/lib/offline/sync"
import { QueueDetailsDialog } from "@/features/patients/queue-details-dialog"
import { byAppointment, byLastEvent, byUrgency, PRIORITY_OPTIONS } from "@/features/patients/queue-meta"
import { addSessionPatient, isSessionPatient, listSessionPatients, updateSessionPatient } from "@/features/patients/session-patients"
import { cn } from "@/lib/utils"
import type { BookingDraft } from "@/features/consultations/booking-api"
import type { BookingReturnState } from "@/pages/consultations-page"
import { Skeleton } from "@/components/ui/skeleton"
import { useIsMobile } from "@/hooks/use-mobile"
import { toast } from "@/lib/toast"

const SORTS = { urgency: byUrgency, appointment: byAppointment, lastEvent: byLastEvent, name: (a: PatientRow, b: PatientRow) => a.full_name.localeCompare(b.full_name) }
type SortKey = keyof typeof SORTS

/** Patients saved in Supabase plus this tab's unsaved (consent declined) ones. */
const withSession = (saved: PatientRow[]) => [...listSessionPatients(), ...saved]

/**
 * Prioritized patient work queue: status tabs, search, priority
 * filters and urgency ordering. Everything shown is stored in Supabase.
 */
export function PatientsPage() {
  const { t } = useTranslation()
  const [patients, setPatients] = useState<PatientRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadOffline, setLoadOffline] = useState(false)
  // Consultations → Book → "New patient": after registering, go back to the booking with them selected.
  const location = useLocation()
  const navigate = useNavigate()
  const [bookingDraft, setBookingDraft] = useState<BookingDraft | null>(
    () => (location.state as { newPatientForBooking?: BookingDraft } | null)?.newPatientForBooking ?? null,
  )
  const [bookPatientId, setBookPatientId] = useState<string | null>(null)
  const [adding, setAdding] = useState(() => bookingDraft !== null)
  const [editing, setEditing] = useState<PatientRow | null>(null)
  useEffect(() => {
    // A reload shouldn't reopen the registration.
    if (location.state) navigate(location.pathname, { replace: true, state: null })
  }, [location, navigate])
  // Language for a registration the voice assistant started (auto voice + auto save).
  const [autoLanguage, setAutoLanguage] = useState<string | null>(null)

  const [tab, setTab] = useState<QueueStatus>("needs_action")
  const [query, setQuery] = useState("")
  const tableLabels = useDataTableLabels()
  const [priority, setPriority] = useState("all")
  const [sort, setSort] = useState<SortKey>("urgency")
  // Phones list every status unless filtered (their filters rise from the bottom).
  const isMobile = useIsMobile()
  const [mobileStatus, setMobileStatus] = useState<StatusFilter>("all")

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      setPatients(withSession(await applyOutbox(await listPatients())))
    } catch (err) {
      setLoadError(true)
      setLoadOffline(isNetworkError(err))
      // Offline: the patients registered or changed on this device are still shown.
      setPatients(withSession(await applyOutbox([])))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    // After offline changes sync: Supabase's rows, with their SMV numbers.
    const reload = () => void load()
    window.addEventListener(SYNCED_EVENT, reload)
    return () => window.removeEventListener(SYNCED_EVENT, reload)
  }, [load])

  // Actions from the Ctrl+Space voice assistant.
  useEffect(
    () =>
      onPageAction((action) => {
        if (action.type === "refresh") void load()
        else if (action.type === "start_registration") {
          setAutoLanguage(action.language)
          setAdding(true)
        } else if (action.type === "show_queue") {
          if (action.status && (QUEUE_STATUSES as readonly string[]).includes(action.status)) {
            setTab(action.status as QueueStatus)
            setMobileStatus(action.status as QueueStatus)
          }
          if (action.priority) setPriority(action.priority)
          // No clinic filter on screen: a clinic asked for by voice goes in the search box, which matches clinics.
          if (action.clinic && action.clinic !== "all") setQuery(action.clinic)
          if (action.search !== undefined) setQuery(action.search)
        }
      }),
    [load],
  )

  const replace = (row: PatientRow) => setPatients((list) => list.map((p) => (p.id === row.id ? row : p)))

  /** Saves a queue edit (status, priority, details). Unsaved patients change in memory only. */
  const save = useCallback(async (p: PatientRow, patch: QueuePatch) => {
    if (isSessionPatient(p.id)) {
      const row = updateSessionPatient(p.id, { ...patch, last_event: eventFor(patch), last_event_at: new Date().toISOString() })
      if (row) replace(row)
      return
    }
    replace({ ...p, ...patch }) // optimistic
    try {
      const row = await updateQueueOrQueue(p, patch)
      replace(row)
      if (row.pending) toast.info(t("sync.savedOffline"))
    } catch (err) {
      replace(p)
      toast.error(t("queue.updateError"))
      throw err
    }
  }, [t])

  const { columns, rowActions } = useQueueColumns({
    onUpdate: useCallback((p: PatientRow, patch: QueuePatch) => void save(p, patch).catch(() => {}), [save]),
    onEdit: setEditing,
  })

  /** Consent given → saved to Supabase. Declined → memory only, never stored (Critical Rule 3). */
  const onCreate = async ({ consent, recording, byAssistant, ...p }: NewPatientInput): Promise<string | null> => {
    if (consent === "given") {
      // Chosen here so a save whose reply was lost can't become a second patient when it syncs.
      const id = crypto.randomUUID()
      let row: PatientRow
      try {
        row = await createPatient(p, id)
      } catch (err) {
        if (!isNetworkError(err)) throw err
        // Offline: kept on this device with everything recorded, and synced when back online.
        const local = await queueCreate(id, p, recording, byAssistant)
        setPatients((list) => [local, ...list])
        setTab("needs_action")
        return PENDING_CODE
      }
      try {
        await saveIntakeRecording(row, recording) // the patient is kept even if audio upload fails
        if (byAssistant) await markSavedByAssistant(row)
      } catch {
        /* recording / audit mark optional */
      }
      // The voice intake also goes into the Conversations history, as a chat.
      if (recording.length) {
        const log = row.intake_log ?? []
        void saveIntakeConversation(
          row,
          row.language,
          recording.map((turn, i) => ({ ...turn, audio_path: log[i]?.audio_path ?? null })),
        ).catch(() => {})
      }
      setPatients((list) => [row, ...list])
      setTab("needs_action")
      if (bookingDraft) setBookPatientId(row.id)
      return patientCode(row.patient_number)
    }
    const now = new Date().toISOString()
    const row = addSessionPatient({
      ...p,
      clinic: null,
      reason: null,
      priority: null,
      queue_status: "needs_action",
      last_event: "registered",
      last_event_at: now,
      due_at: null,
      visits: 0,
      last_visit: now.slice(0, 10),
      created_at: now,
    })
    setPatients((list) => [row, ...list])
    setTab("needs_action")
    return null
  }

  const counts = useMemo(() => {
    const c = Object.fromEntries(QUEUE_STATUSES.map((s) => [s, 0])) as Record<QueueStatus, number>
    for (const p of patients) c[p.queue_status]++
    return c
  }, [patients])

  const clinics = useMemo(() => [...new Set(patients.map((p) => p.clinic).filter((c): c is string => !!c))].sort(), [patients])

  // Status tab and priority pick the rows; the table searches them (its own search box,
  // which the voice assistant can also fill) and sorts by its headers.
  const rows = useMemo(
    () =>
      patients
        .filter((p) => p.queue_status === tab)
        .filter((p) => priority === "all" || (p.priority ?? "none") === priority)
        .sort(SORTS[sort]),
    [patients, tab, priority, sort],
  )

  const filtered = priority !== "all"

  // Fit as many whole rows as the screen has room for (the page stays one screen).
  const fitRef = useRef<HTMLDivElement>(null)
  const [pageSize, setPageSize] = useState(6)
  useLayoutEffect(() => {
    const el = fitRef.current
    if (!el) return
    // The table fills the space; whole rows fit in its scroll area under the header.
    const fit = () => {
      const scroll = el.querySelector<HTMLElement>("[data-table-scroll]")
      const head = el.querySelector<HTMLElement>("thead")
      const row = el.querySelector<HTMLElement>("tbody tr")
      if (!scroll || !head || !row || !row.offsetHeight) return
      const fits = Math.max(3, Math.floor((scroll.clientHeight - head.offsetHeight) / row.offsetHeight))
      setPageSize((n) => (n === fits ? n : fits))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [rows, loading])

  const dialogs = (
    <>
      <NewPatientDialog
        key={autoLanguage ?? "manual"}
        open={adding}
        onOpenChange={(o) => {
          setAdding(o)
          if (o) return
          setAutoLanguage(null)
          if (bookingDraft) {
            // Back to the booking; a patient who wasn't saved (no consent) can't be booked, so none is preselected.
            const booking: BookingDraft = { ...bookingDraft, patientId: bookPatientId ?? undefined }
            setBookingDraft(null)
            navigate("/consultations", { state: { booking } satisfies BookingReturnState })
          }
        }}
        onCreate={onCreate}
        autoLanguage={autoLanguage}
      />
      <QueueDetailsDialog patient={editing} clinics={clinics} onOpenChange={(o) => !o && setEditing(null)} onSave={save} />
    </>
  )

  // Phones: a full-page list of records with search, filters from the bottom and a big round +.
  if (isMobile) {
    return (
      <>
        <MobilePatientList
          patients={patients}
          loading={loading}
          loadError={loadError}
          onRetry={() => void load()}
          onAdd={() => setAdding(true)}
          query={query}
          onQueryChange={setQuery}
          status={mobileStatus}
          onStatusChange={setMobileStatus}
          priority={priority}
          onPriorityChange={setPriority}
          sort={sort}
          onSortChange={setSort}
        />
        {dialogs}
      </>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          {/* Phones: just "Patients", big, with no subtitle. */}
          <h1 className="flex items-center gap-2 text-base font-semibold max-md:text-3xl max-md:font-bold">
            {isMobile ? t("nav.patients") : t("queue.title")}
            <Badge className="h-4.5 bg-danger px-1.5 text-[11px] text-white tabular-nums max-md:h-6 max-md:px-2 max-md:text-sm">
              {loading ? <Skeleton className="h-2.5 w-3 bg-white/40" /> : counts.needs_action}
            </Badge>
          </h1>
          <p className="text-xs text-muted-foreground max-md:hidden">{t("queue.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label={t("queue.col.status")} className="flex rounded-lg border bg-muted/50 p-0.5 max-md:hidden">
            {QUEUE_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={tab === s}
                onClick={() => setTab(s)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  tab === s ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`queue.status.${s}`)} · <span className="tabular-nums">{counts[s]}</span>
              </button>
            ))}
          </div>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus />
            {t("patients.add")}
          </Button>
        </div>
      </div>

      {loadError && (
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
          {loadOffline ? t("sync.offlineList") : t("patients.loadError")}
          <Button variant="outline" size="xs" onClick={() => void load()}>
            {t("patients.retry")}
          </Button>
        </p>
      )}

      {/* Spectrum UI Data Table: search, sortable headers, pages, and a menu on each row. */}
      <div ref={fitRef} className="min-h-0 flex-1 overflow-hidden">
        <DataTable
          data={rows}
          columns={columns}
          rowId={(p) => p.id}
          rowLabel={(p) => p.full_name}
          caption={t("queue.title")}
          searchable
          searchPlaceholder={t("queue.search")}
          search={query}
          onSearchChange={setQuery}
          searchText={(p) => [p.full_name, patientCode(p.patient_number), p.reason ?? "", p.clinic ?? ""].join(" ")}
          rowActions={rowActions}
          pageSize={pageSize}
          fill
          loading={loading && rows.length === 0}
          labels={tableLabels}
          toolbar={
            <>
          <FilterPill
            label={t("queue.priorityLabel")}
            value={priority}
            onChange={setPriority}
            options={[["all", t("queue.all")], ...PRIORITY_OPTIONS.map((o) => [o, t(`queue.priority.${o}`)] as [string, string])]}
          />
          <FilterPill
            icon={<ArrowDownWideNarrow />}
            label={t("queue.sortBy")}
            value={sort}
            onChange={(v) => setSort(v as SortKey)}
            options={(Object.keys(SORTS) as SortKey[]).map((k) => [k, t(`queue.sort.${k}`)])}
          />
          {filtered && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setQuery("")
                setPriority("all")
              }}
            >
              <X />
              {t("queue.clear")}
            </Button>
          )}
            </>
          }
        />
      </div>

      {dialogs}
    </div>
  )
}

/** "Label | Value ▾" filter button with a radio menu. */
function FilterPill({
  label,
  value,
  options,
  onChange,
  icon,
}: {
  label: string
  value: string
  options: [string, string][]
  onChange: (value: string) => void
  icon?: ReactNode
}) {
  const current = options.find(([v]) => v === value)?.[1] ?? value
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="xs" className="gap-1 text-xs" />}>
        {icon}
        <span className="text-muted-foreground">{label}:</span>
        <span className="font-medium">{current}</span>
        <ChevronDown className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 min-w-40">
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onChange(v as string)}>
          {options.map(([v, text]) => (
            <DropdownMenuRadioItem key={v} value={v}>
              {text}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
