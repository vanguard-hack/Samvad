import { ChevronRight, Pill, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { listSessions, type InterpreterSession } from "./sessions-api"

type Item = { key: string; text: string; sessionId: string; at: string; doctor: string }

/**
 * On Patient details: the medicines the doctor prescribed and the doctor's critical remarks, picked
 * out by Claude from the patient's Interpreter sessions (newest first). The backend keeps only items
 * from turns the doctor certainly spoke whose numbers match that turn; they are shown as picked out by
 * AI and never become a prescription. Each opens the session it came from. Nothing to show: nothing.
 */
export function PatientSessionFindings({ patientId, onOpen }: { patientId: string; onOpen: (sessionId: string) => void }) {
  const { t } = useTranslation()
  const [sessions, setSessions] = useState<InterpreterSession[]>([])

  useEffect(() => {
    let gone = false
    listSessions(patientId)
      .then((rows) => !gone && setSessions(rows))
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [patientId])

  const items = (kind: "medicines" | "remarks"): Item[] =>
    sessions.flatMap((s) =>
      (s.findings?.[kind] ?? []).map((f) => ({
        key: `${s.id}-${kind}-${f.turn}-${f.text}`,
        text: f.text,
        sessionId: s.id,
        at: s.started_at,
        doctor: s.doctor_name,
      })),
    )
  const remarks = items("remarks")
  const medicines = items("medicines")
  if (remarks.length === 0 && medicines.length === 0) return null

  return (
    <section className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[11rem_1fr]" aria-labelledby="patient-findings">
      <div>
        <h2 id="patient-findings" className="flex items-center gap-1.5 text-sm font-semibold">
          <Sparkles className="size-3.5" aria-hidden="true" />
          {t("patientFindings.title")}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("patientFindings.hint")}</p>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {remarks.length > 0 && <Group icon={TriangleAlert} tone="text-caution" title={t("patientFindings.remarks")} items={remarks} onOpen={onOpen} />}
        {medicines.length > 0 && <Group icon={Pill} tone="text-primary" title={t("patientFindings.medicines")} items={medicines} onOpen={onOpen} />}
      </div>
    </section>
  )
}

function Group({ icon: Icon, tone, title, items, onOpen }: { icon: LucideIcon; tone: string; title: string; items: Item[]; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const when = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short", year: "numeric" })
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className={cn("size-3.5", tone)} aria-hidden="true" />
        {title}
      </h3>
      <ul className="flex flex-col divide-y overflow-hidden rounded-md border bg-background">
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              onClick={() => onOpen(item.sessionId)}
              title={t("patientFindings.open")}
              className="flex w-full min-w-0 items-start gap-3 px-3 py-2 text-start outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              <span className="min-w-0 flex-1 text-sm break-words">{item.text}</span>
              <span className="mt-0.5 shrink-0 text-xs text-muted-foreground tabular-nums">
                {when(item.at)} · {item.doctor}
              </span>
              <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
