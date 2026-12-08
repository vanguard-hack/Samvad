import { ChevronDown, Plus, Search, Stethoscope, Video, X } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import type { SampleAppointment } from "@/data/appointments"
import { formatClock, formatWeekdayDate, intlLocale } from "@/lib/format"
import { cn } from "@/lib/utils"
import { DEPARTMENT_COLORS, appointmentMeta, byStart, groupByDate, isSameDay, isoDate, monthGrid, startOfDay } from "./calendar-utils"

/** Months the month picker offers, around the current one. */
const MONTHS_BACK = 3
const MONTHS_AHEAD = 6

type Props = {
  appointments: SampleAppointment[]
  now: Date
  /** The selected day; its month is the one shown. */
  selected: Date
  onSelect: (day: Date) => void
  onOpen: (appointment: SampleAppointment) => void
  onBook?: () => void
  highlightId?: string
}

/**
 * Consultations on a phone: a big title with round search and book buttons, the month as a card
 * of round day chips (dots for booked days, the selected day filled in ink), and the selected
 * day's consultations as cards, each with its time in an ink pill.
 */
export function MobileCalendar({ appointments, now, selected, onSelect, onOpen, onBook, highlightId }: Props) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const locale = intlLocale(lang)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState("")

  const month = new Date(selected.getFullYear(), selected.getMonth(), 1)
  const term = query.trim().toLocaleLowerCase(locale)
  const matching = term ? appointments.filter((a) => appointmentMeta(a).patient.toLocaleLowerCase(locale).includes(term)) : appointments
  const byDay = groupByDate(matching)

  // A search lists every match in the month shown; otherwise the selected day's consultations.
  const monthKey = isoDate(month).slice(0, 7)
  const list = term
    ? matching.filter((a) => a.date.startsWith(monthKey)).sort(byStart)
    : (byDay.get(isoDate(selected)) ?? [])

  // 1 January 2023 was a Sunday: weeks start on Sunday, as in the rest of the calendar.
  const narrowDay = new Intl.DateTimeFormat(locale, { weekday: "narrow" })
  const weekdays = Array.from({ length: 7 }, (_, i) => narrowDay.format(new Date(2023, 0, 1 + i)))
  const fullDay = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" })
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" })

  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const months = Array.from({ length: MONTHS_BACK + MONTHS_AHEAD + 1 }, (_, i) => new Date(thisMonth.getFullYear(), thisMonth.getMonth() + i - MONTHS_BACK, 1))
  const pickMonth = (value: string) => {
    const [y, m] = value.split("-").map(Number)
    const first = new Date(y, m - 1, 1)
    // The current month opens on today; any other on its first day.
    onSelect(first.getTime() === thisMonth.getTime() ? startOfDay(now) : first)
  }

  const isToday = isSameDay(selected, now)
  const heading = term ? t("consultations.calendar.mobile.results") : isToday ? t("consultations.calendar.today") : fullDay.format(selected)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-4 pb-8">
      <header className="flex items-center gap-2">
        <p aria-hidden="true" className="me-auto truncate text-[32px] leading-tight font-bold tracking-tight">
          {t("consultations.title")}
        </p>
        <RoundButton
          label={searching ? t("consultations.calendar.mobile.closeSearch") : t("consultations.calendar.mobile.search")}
          onClick={() => {
            if (searching) setQuery("")
            setSearching(!searching)
          }}
        >
          {searching ? <X /> : <Search />}
        </RoundButton>
        {onBook && (
          <RoundButton label={t("consultations.booking.button")} onClick={onBook}>
            <Plus />
          </RoundButton>
        )}
      </header>

      {searching && (
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("consultations.calendar.mobile.searchPlaceholder")}
          aria-label={t("consultations.calendar.mobile.search")}
          className="mt-3 h-11 rounded-full bg-card px-4 text-sm shadow-xs ring-1 ring-foreground/10 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
      )}

      <section className="mt-4 rounded-[22px] bg-foreground/[0.04] px-3 pt-3.5 pb-3 dark:bg-foreground/[0.06]">
        <div className="flex items-center justify-between px-1.5">
          <h2 className="text-[15px] font-medium" aria-live="polite">
            {monthName.format(month)}
          </h2>
          {/* "This month ⌄": a native picker of the months around this one. */}
          <label className="relative flex items-center gap-1 text-[15px]">
            <span>{month.getTime() === thisMonth.getTime() ? t("consultations.calendar.mobile.thisMonth") : t("consultations.calendar.mobile.otherMonth")}</span>
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
            <select
              value={isoDate(month).slice(0, 7)}
              onChange={(e) => pickMonth(e.target.value)}
              aria-label={t("consultations.calendar.mobile.pickMonth")}
              className="absolute inset-0 cursor-pointer opacity-0"
            >
              {months.map((m) => (
                <option key={m.getTime()} value={isoDate(m).slice(0, 7)}>
                  {m.getTime() === thisMonth.getTime() ? `${monthName.format(m)} · ${t("consultations.calendar.mobile.thisMonth")}` : monthName.format(m)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 grid grid-cols-7 text-center text-[13px] font-medium" aria-hidden="true">
          {weekdays.map((name, i) => (
            <span key={i}>{name}</span>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-7 gap-y-1.5">
          {monthGrid(month).map((day) => {
            if (day.getMonth() !== month.getMonth()) return <span key={isoDate(day)} />
            // One dot per department booked that day.
            const departments = [...new Set((byDay.get(isoDate(day)) ?? []).map((a) => appointmentMeta(a).department))].slice(0, 3)
            const isSelected = isSameDay(day, selected)
            const today = isSameDay(day, now)
            return (
              <div key={isoDate(day)} className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelect(startOfDay(day))}
                  aria-label={fullDay.format(day)}
                  aria-current={today ? "date" : undefined}
                  aria-pressed={isSelected}
                  className={cn(
                    "flex size-10 items-center justify-center rounded-full text-[15px] tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected
                      ? "bg-foreground font-medium text-background"
                      : cn("bg-card shadow-xs active:bg-muted", today && "font-semibold text-primary"),
                  )}
                >
                  {day.getDate()}
                </button>
                <span className="flex h-1 gap-0.5" aria-hidden="true">
                  {departments.map((d) => (
                    <span key={d} className={cn("size-1 rounded-full", DEPARTMENT_COLORS[d].dot)} />
                  ))}
                </span>
              </div>
            )
          })}
        </div>
      </section>

      <div className="mt-6 flex items-baseline justify-between px-0.5">
        <h2 className="text-[22px] font-semibold tracking-tight">{heading}</h2>
        <span className="text-sm text-muted-foreground tabular-nums">{t("consultations.calendar.mobile.count", { count: list.length })}</span>
      </div>

      <ul className="mt-3 flex flex-col gap-2.5">
        {list.length === 0 && (
          <li className="rounded-[22px] bg-foreground/[0.04] px-4 py-6 text-center text-sm text-muted-foreground dark:bg-foreground/[0.06]">
            {term ? t("consultations.calendar.mobile.noMatches") : t("consultations.calendar.mobile.dayEmpty")}
          </li>
        )}
        {list.map((a) => {
          const { patient, department } = appointmentMeta(a)
          const Icon = a.meetingLink ? Video : Stethoscope
          const cancelled = a.status === "cancelled"
          return (
            <li key={a.id}>
              <button
                type="button"
                data-appointment={a.id}
                onClick={() => onOpen(a)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-[22px] bg-foreground/[0.04] p-3.5 text-start transition-colors outline-none active:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring dark:bg-foreground/[0.06]",
                  a.id === highlightId && "ring-2 ring-primary",
                )}
              >
                <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-card text-primary shadow-xs">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className={cn("truncate text-[15px] font-medium", cancelled && "text-muted-foreground line-through")}>{patient}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white", DEPARTMENT_COLORS[department].dot)}>
                      {initials(patient)}
                    </span>
                    <span className="truncate">
                      {term ? `${formatWeekdayDate(a.date, lang)} · ` : ""}
                      {cancelled ? t("consultations.status.cancelled") : t(`consultations.department.${department}`)}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-foreground px-3.5 py-2 text-[15px] font-medium text-background tabular-nums">
                  {formatClock(a.start, lang)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function RoundButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex size-12 shrink-0 items-center justify-center rounded-full bg-foreground/[0.05] transition-colors outline-none active:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring dark:bg-foreground/[0.08] [&_svg]:size-5"
    >
      {children}
    </button>
  )
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("")
}
