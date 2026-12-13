import { ArrowLeft, Eye, EyeOff, History, Languages, PhoneCall, UserRound } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"

import { LogoMark } from "@/components/brand/logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { eventWhen, PRIORITY_FILL, PRIORITY_OPTIONS, PRIORITY_STYLE, STATUS_STYLE } from "@/features/patients/queue-meta"
import { DotSelect } from "@/features/reports/history-selects"
import { toast } from "@/lib/toast"
import { getPatient, intakeAudioUrls, maskPhone, patientCode, type PatientRow } from "@/features/patients/patients-api"
import { DeletePatientButton } from "@/features/patients/delete-patient-dialog"
import { EditPatientButton } from "@/features/patients/edit-patient-dialog"
import { RECORDS_CHANGED } from "@/features/assistant/assistant-bus"
import { getSessionPatient } from "@/features/patients/session-patients"
import { applyOutbox, pendingPatient, updateQueueOrQueue } from "@/features/patients/offline-patients"
import { SYNCED_EVENT } from "@/lib/offline/sync"
import { INTAKE_FIELDS } from "@/features/patients/use-voice-intake"
import { PatientInterpreterSessions } from "@/features/interpreter/patient-interpreter-sessions"
import { PatientSessionFindings } from "@/features/interpreter/patient-session-findings"
import { PatientReports } from "@/features/reports/patient-reports"
import { CallPatientButton } from "@/features/voice/call-patient-dialog"
import { PatientCallHistory } from "@/features/voice/patient-call-history"
import { PatientQuestions } from "@/features/voice/patient-questions"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import { SkeletonDetails } from "@/components/loading-skeletons"
import { Skeleton } from "@/components/ui/skeleton"
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/underline-tabs"

/** The record's tabs, which ?tab= can open. */
const TABS = new Set(["details", "history", "interpreter", "calls"])

/** Everything recorded for one patient in the New patient form. */
export function PatientDetailPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { patientId = "" } = useParams()
  const session = getSessionPatient(patientId)
  const [patient, setPatient] = useState<PatientRow | null>(session)
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">(session ? "ready" : "loading")
  const [showPhone, setShowPhone] = useState(false)
  const [callsKey, setCallsKey] = useState(0)  // bumped when a call is placed, to reload Call history
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({})
  // ?tab=history|interpreter|calls and ?call=1: where the voice assistant asked to open this record.
  const [params] = useSearchParams()
  const asked = params.get("tab")
  const [tab, setTab] = useState(asked && TABS.has(asked) ? asked : "details")
  const [lastAsked, setLastAsked] = useState(asked)
  if (asked !== lastAsked) {
    setLastAsked(asked)
    if (asked && TABS.has(asked)) setTab(asked)
  }
  const [reloads, setReloads] = useState(0)
  // A medicine or remark on Patient details opens the Interpreter session it came from.
  const [focusSession, setFocusSession] = useState<{ id: string; n: number } | null>(null)
  const openSession = (id: string) => {
    setFocusSession({ id, n: Date.now() })
    setTab("interpreter")
  }
  // The voice assistant saved a change (or placed a call): show it.
  useEffect(() => {
    const reload = () => {
      setReloads((n) => n + 1)
      setCallsKey((k) => k + 1)
    }
    window.addEventListener(RECORDS_CHANGED, reload)
    window.addEventListener(SYNCED_EVENT, reload) // offline changes reached Supabase
    return () => {
      window.removeEventListener(RECORDS_CHANGED, reload)
      window.removeEventListener(SYNCED_EVENT, reload)
    }
  }, [])

  // Signed, short-lived links for the stored intake audio (private bucket).
  useEffect(() => {
    const paths = (patient?.intake_log ?? []).map((t) => t.audio_path).filter((p): p is string => !!p)
    if (!paths.length) return
    let cancelled = false
    intakeAudioUrls(paths)
      .then((urls) => !cancelled && setAudioUrls(urls))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [patient])

  useEffect(() => {
    if (session) return
    let cancelled = false
    getPatient(patientId)
      // This device's waiting changes on top (and a patient registered offline, not yet in Supabase).
      .then(async (p) => (await applyOutbox(p ? [p] : [])).find((r) => r.id === patientId) ?? null)
      .then((p) => {
        if (cancelled) return
        setPatient(p)
        setState(p ? "ready" : "missing")
      })
      .catch(async () => {
        // Offline: a patient registered on this device can still be opened.
        const p = await pendingPatient(patientId)
        if (cancelled) return
        setPatient(p)
        setState(p ? "ready" : "error")
      })
    return () => {
      cancelled = true
    }
  }, [patientId, session, reloads])

  const back = (
    <Button variant="ghost" size="sm" className="-ms-2 w-fit" nativeButton={false} render={<Link to="/" />}>
      <ArrowLeft />
      {t("patients.title")}
    </Button>
  )

  if (state !== "ready" || !patient) {
    return (
      <div className="flex h-full flex-col gap-4 p-5">
        {back}
        {state === "loading" ? (
          <SkeletonDetails rows={6} />
        ) : (
          <p className="text-sm text-muted-foreground" role="status">
            {t(`patientDetail.${state}`)}
          </p>
        )}
      </div>
    )
  }

  const lang = getLanguage(patient.language)
  const unsaved = patient.consent === "declined"
  const none = t("newPatient.noneRecorded")
  const words = INTAKE_FIELDS.filter((f) => patient.patient_words?.[f.key])
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short", year: "numeric" })

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5">
      {back}

      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">{patient.full_name}</h1>
        {unsaved ? (
          <Badge variant="outline" className="border-caution/40 bg-caution-soft text-caution">
            {t("patients.notSaved")}
          </Badge>
        ) : (
          patient.patient_number > 0 && (
            <Badge variant="secondary" className="font-mono">
              {patientCode(patient.patient_number)}
            </Badge>
          )
        )}
        {patient.pending && (
          <Badge variant="outline" className="border-caution/40 bg-caution-soft text-caution">
            {t("sync.notSynced")}
          </Badge>
        )}
        <Badge variant="outline" className={STATUS_STYLE[patient.queue_status]}>
          {t(`queue.status.${patient.queue_status}`)}
        </Badge>
        {unsaved ? (
          <Badge variant="outline" className={PRIORITY_STYLE[patient.priority ?? "none"]}>
            {t(`queue.priority.${patient.priority ?? "none"}`)}
          </Badge>
        ) : (
          // Severity, changed in place: shown at once, put back if saving fails.
          <DotSelect
            label={t("queue.severityFor", { name: patient.full_name })}
            value={patient.priority ?? "none"}
            options={PRIORITY_OPTIONS.map((o) => ({ value: o, label: t(`queue.priority.${o}`) }))}
            dot={() => ""}
            fill={(o) => PRIORITY_FILL[o]}
            onChange={(o) => {
              const before = patient
              setPatient({ ...patient, priority: o === "none" ? null : o })
              updateQueueOrQueue(before, { priority: o === "none" ? null : o })
                .then(setPatient)
                .catch(() => {
                  setPatient(before)
                  toast.error(t("queue.updateError"))
                })
            }}
          />
        )}
        <ButtonGroup className="ms-auto">
          {/* Every detail staff entered. Saved patients only (an unsaved one lives in this session). */}
          {!unsaved && <EditPatientButton patient={patient} onSaved={setPatient} />}
          {/* Samvad's Vyora phone agent calls the patient (booking or prescription read-back). Saved patients only. */}
          {/* Not for a patient registered offline: the call needs them in Supabase. */}
          {!unsaved && patient.patient_number > 0 && patient.phone && (
            <CallPatientButton key={params.get("call") ?? ""} patientId={patient.id} defaultOpen={params.get("call") === "1"} onPlaced={() => setCallsKey((k) => k + 1)} />
          )}
          {/* Deletes the patient and everything about them, after a confirmation. Any clinic staff member. */}
          <DeletePatientButton patientId={patient.id} patientName={patient.full_name} onDeleted={() => navigate("/")} />
        </ButtonGroup>
      </div>
      {unsaved && <p className="text-xs text-caution">{t("newPatient.unsavedNote")}</p>}

      {/* BoardUI-style underline tabs: everything about the patient, and their consultation history. */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as string)}>
        <TabList aria-label={patient.full_name}>
          <Tab value="details" icon={UserRound}>
            {t("patientDetail.tabs.details")}
          </Tab>
          <Tab value="history" icon={History}>
            {t("patientDetail.tabs.history")}
          </Tab>
          <Tab value="interpreter" icon={Languages}>
            {t("patientDetail.tabs.interpreter")}
          </Tab>
          <Tab value="calls" icon={PhoneCall}>
            {t("patientDetail.tabs.calls")}
          </Tab>
        </TabList>

        {/* One continuous page, groups split by thin lines (no boxes). */}
        <TabPanel value="details" className="divide-y">
      <div className="divide-y">
        <Section title={t("newPatient.step.details")}>
          <Row label={t("auth.fullName")}>{patient.full_name}</Row>
          <Row label={t("newPatient.age")}>{patient.age}</Row>
          <Row label={t("newPatient.sex")}>{t(`patients.sex.${patient.sex}`)}</Row>
          <Row label={t("newPatient.phone")}>
            {patient.phone ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                {showPhone ? `+91 ${patient.phone.replace(/(\d{5})(\d{5})/, "$1 $2")}` : maskPhone(patient.phone)}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setShowPhone((v) => !v)}
                  aria-label={showPhone ? t("patientDetail.hidePhone") : t("patientDetail.showPhone")}
                >
                  {showPhone ? <EyeOff /> : <Eye />}
                </Button>
              </span>
            ) : (
              none
            )}
          </Row>
        </Section>

        <Section title={t("newPatient.step.language")}>
          <Row label={t("newPatient.language")}>
            {lang.englishName}
            {!lang.voice && <span className="text-caution"> · {t("newPatient.pictureMode")}</span>}
          </Row>
          <Row label={t("newPatient.canRead")}>{patient.can_read ? t("patientDetail.yes") : t("patientDetail.no")}</Row>
          <Row label={t("newPatient.companion")}>{patient.companion ? t("patientDetail.yes") : t("patientDetail.no")}</Row>
        </Section>

        <Section title={t("newPatient.step.health")}>
          <Row label={t("newPatient.allergies")}>{patient.allergies || none}</Row>
          <Row label={t("newPatient.conditions")}>
            {patient.conditions.length ? patient.conditions.map((c) => t(`newPatient.condition.${c}`)).join(", ") : none}
          </Row>
          <Row label={t("newPatient.medicines")}>{patient.medicines || none}</Row>
        </Section>

        <Section title={t("patientDetail.record")}>
          <Row label={t("queue.col.reason")}>{patient.reason ?? none}</Row>
          <Row label={t("queue.clinic")}>{patient.clinic ?? none}</Row>
          <Row label={t("queue.col.appointment")}>
            {patient.appointment
              ? new Date(patient.appointment.at).toLocaleString(i18n.language, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
              : t("queue.noAppointment")}
          </Row>
          <Row label={t("queue.col.lastEvent")}>
            {t(`queue.event.${patient.last_event}`)} · {eventWhen(patient.last_event_at, i18n.language)}
          </Row>
          <Row label={t("newPatient.consent")}>{t(`newPatient.consentOption.${patient.consent}`)}</Row>
          <Row label={t("patientDetail.registered")}>{date(patient.created_at)}</Row>
          <Row label={t("patients.col.lastVisit")}>{date(patient.last_visit)}</Row>
          <Row label={t("patients.col.visits")}>{patient.visits}</Row>
        </Section>
      </div>

      {/* Medicines the doctor prescribed and critical remarks, picked out of Interpreter sessions by AI. */}
      {!unsaved && <PatientSessionFindings patientId={patient.id} onOpen={openSession} />}

      {/* Questions the patient asked on automated calls: for the doctor, verbatim. */}
      {!unsaved && <PatientQuestions patientId={patient.id} />}

      {patient.intake_log.length > 0 && (
        <section className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[11rem_1fr]">
          <div>
            <h2 className="text-sm font-semibold">{t("patientDetail.recording")}</h2>
            <p className="text-xs text-muted-foreground">{t("patientDetail.recordingHint")}</p>
          </div>
          <ol className="flex flex-col gap-2">
            {patient.intake_log.map((turn) => {
              const isPatient = turn.role === "patient"
              const url = turn.audio_path ? audioUrls[turn.audio_path] : undefined
              return (
                <li key={turn.seq} className={cn("flex flex-col gap-1.5 rounded-md p-2.5 sm:flex-row sm:items-center sm:gap-3", isPatient ? "bg-primary/5" : "bg-muted/50")}>
                  <div className="flex shrink-0 items-center gap-1.5 text-xs font-medium sm:w-28">
                    {isPatient ? (
                      <UserRound className="size-3.5 text-primary" aria-hidden="true" />
                    ) : (
                      <LogoMark className="size-3.5" />
                    )}
                    {isPatient ? t("patientDetail.patient") : "Samvad"}
                  </div>
                  <div className="min-w-0 flex-1 text-sm">
                    <p lang={patient.language} dir={lang.dir} className="break-words">
                      {turn.text}
                    </p>
                    {turn.english && turn.english !== turn.text && (
                      <p className="text-xs text-muted-foreground">{turn.english}</p>
                    )}
                  </div>
                  {turn.audio_path ? (
                    url ? (
                      <audio controls preload="none" src={url} className="h-8 w-full sm:w-56" aria-label={t("patientDetail.play")} />
                    ) : (
                      <Skeleton className="h-8 w-full rounded-full sm:w-56" />
                    )
                  ) : (
                    <span className="text-xs text-muted-foreground">{t("patientDetail.noAudio")}</span>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {words.length > 0 && (
        <Section title={t("patientDetail.patientWords")} description={t("patientDetail.patientWordsHint")}>
          {words.map((f) => (
            <Row key={f.key} label={t(`newPatient.voice.field.${f.key}`)}>
              <span lang={patient.language} dir={lang.dir}>
                “{patient.patient_words[f.key]}”
              </span>
            </Row>
          ))}
        </Section>
      )}
        </TabPanel>

        <TabPanel value="history">
          {/* Saved patients only: an unsaved (declined consent) patient has no appointments or reports. */}
          {unsaved ? <p className="text-sm text-muted-foreground">{t("patientDetail.noHistoryUnsaved")}</p> : <PatientReports patientId={patient.id} />}
        </TabPanel>

        <TabPanel value="interpreter">
          {/* Interpreter sessions saved under the patient: conversation, recording, AI summary and PDF. */}
          {unsaved ? <p className="text-sm text-muted-foreground">{t("patientDetail.noHistoryUnsaved")}</p> : <PatientInterpreterSessions patientId={patient.id} focus={focusSession} />}
        </TabPanel>

        <TabPanel value="calls">
          {/* Every automated call to the patient: select one for its recording and transcript. Saved patients only. */}
          {unsaved ? <p className="text-sm text-muted-foreground">{t("patientDetail.noCallsUnsaved")}</p> : <PatientCallHistory patientId={patient.id} refreshKey={callsKey} />}
        </TabPanel>
      </Tabs>
    </div>
  )
}

/** A group of fields: its title on the left, the fields across the row (label above value). */
function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-8 gap-y-3 py-5 first:pt-1 md:grid-cols-[11rem_1fr]">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">{children}</dl>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  )
}
