import { CheckCircle2, Download, FileTextSparkles, FileUp, Languages, Lock, Paperclip, Save, Trash2 } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { motion } from "motion/react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { AppointmentStatusBadge } from "@/features/consultations/columns"
import { ReportLoader } from "@/features/reports/report-loader"
import { ReportStatusBadge } from "@/features/reports/report-status-badge"
import {
  approveReport,
  deleteReportFile,
  downloadReportPdf,
  editReport,
  errorText,
  FILE_ACCEPT,
  FOLLOW_UP_MAX,
  freezeReport,
  generateReport,
  getReport,
  MAX_FILE_BYTES,
  openReportFile,
  REPORT_SECTIONS,
  SECTION_MAX,
  translateReport,
  uploadReportFile,
  type PatientAppointment,
  type Report,
  type ReportContent,
} from "@/features/reports/reports-api"
import { getLanguage } from "@/i18n/languages"
import { formatShortDate, formatTimeSlot } from "@/lib/format"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"
import { FloatingLabelTextarea } from "@/components/ui/floating-label-textarea"
import { ViewOnlyNote } from "@/features/reports/view-only-note"

type Props = {
  appointment: PatientAppointment
  /** null = no report yet for this appointment. */
  report: Report | null
  /** The patient's other appointments (for linking earlier visits). */
  history: PatientAppointment[]
  onChange: (report: Report) => void
  /** Another doctor's visit: shown, never changed (only the doctor who booked it writes its report). */
  readOnly?: boolean
}

type Busy = "save" | "approve" | "freeze" | "generate" | "translate" | "pdf" | "upload" | null

const contentOf = (r: Report | null): ReportContent => ({
  ...(Object.fromEntries(REPORT_SECTIONS.map((s) => [s, r?.[s] ?? ""])) as Record<(typeof REPORT_SECTIONS)[number], string>),
  followUpNeeded: r?.followUpNeeded ?? false,
  followUpDate: r?.followUpDate ?? "",
  followUpInstructions: r?.followUpInstructions ?? "",
})
const TRANSLATED = [...REPORT_SECTIONS, "followUpInstructions"] as const
const linksOf = (r: Report | null) => (r?.relatedAppointments ?? []).map((a) => a.id)
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** One appointment's clinical report: AI draft, editing, approval, freezing, PDF and documents. */
export function ReportEditor({ appointment, report, history, onChange, readOnly = false }: Props) {
  const { t, i18n } = useTranslation()
  const lng = i18n.language
  const [content, setContent] = useState<ReportContent>(() => contentOf(report))
  const [links, setLinks] = useState<string[]>(() => linksOf(report))
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState<Busy>(null)
  const [freezeOpen, setFreezeOpen] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const [regenOpen, setRegenOpen] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  // A new report from the server (generated, saved, approved...) replaces the form.
  useEffect(() => {
    setContent(contentOf(report))
    setLinks(linksOf(report))
  }, [report])

  const frozen = report?.status === "frozen"
  const locked = frozen || readOnly
  const cancelled = appointment.status === "cancelled"
  const baseline = contentOf(report)
  // Bilingual report: the patient's language (Hindi, Kannada or Tamil) next to English.
  const bilingual = !!report && report.language !== "en"
  const nativeLang = bilingual ? getLanguage(report.language) : null
  const dirty =
    (Object.keys(content) as (keyof ReportContent)[]).some((k) => (content[k] ?? "") !== (baseline[k] ?? "")) ||
    !sameList(links, linksOf(report))
  const hasText = REPORT_SECTIONS.some((s) => (content[s] ?? "").trim())

  // Earlier appointments of this patient, newest first, that can be linked.
  const earlier = useMemo(
    () =>
      history.filter(
        (a) => a.id !== appointment.id && `${a.date} ${a.start}` < `${appointment.date} ${appointment.start}` && a.status !== "cancelled",
      ),
    [history, appointment],
  )

  // Outcomes are toasts; `working` shows a loading toast while the action runs.
  const run = async (kind: Busy, action: () => Promise<Report | void>, working?: string) => {
    setBusy(kind)
    const id = working ? toast.loading(working) : null
    try {
      const next = await action()
      if (next) onChange(next)
      if (id) toast.dismiss(id)
      return true
    } catch (err) {
      if (id) toast.update(id, { status: "error", title: errorText(err), duration: 7000 })
      else toast.error(errorText(err))
      return false
    } finally {
      setBusy(null)
    }
  }
  // A bilingual report is translated again on every save.
  const translating = bilingual && nativeLang ? t("report.translation.working", { language: nativeLang.englishName }) : undefined

  const edit = () =>
    editReport(appointment.id, {
      ...Object.fromEntries(REPORT_SECTIONS.map((s) => [s, content[s] ?? ""])),
      followUpNeeded: content.followUpNeeded,
      ...(content.followUpNeeded
        ? { followUpDate: content.followUpDate || null, followUpInstructions: content.followUpInstructions ?? "" }
        : {}),
      relatedAppointmentIds: links,
    })

  const save = async () => {
    if (await run("save", edit, translating)) toast.success(t("report.saved"))
  }
  const approve = () =>
    run("approve", async () => {
      if (dirty || !report) await edit()
      return approveReport(appointment.id)
    })
  const freeze = async () => {
    if (await run("freeze", () => freezeReport(appointment.id))) setFreezeOpen(false)
  }
  const generate = async () => {
    setRegenOpen(false)
    await run("generate", () => generateReport(appointment.id, { notes: notes.trim() || undefined, relatedAppointmentIds: links }))
  }
  // Translating is the Samvad agent's job: it follows the saved English. Retry after a failure.
  const retranslate = () => run("translate", () => translateReport(appointment.id), translating)
  // The saved translation of a section, shown read-only under its English text.
  const nativeText = (key: (typeof TRANSLATED)[number]) =>
    nativeLang &&
    report?.translation && (
      <div className="flex flex-col gap-0.5 border-s-2 border-primary/30 ps-2">
        <span className="text-xs text-muted-foreground">
          {nativeLang.nativeName} · {nativeLang.englishName}
        </span>
        <p lang={nativeLang.code} dir={nativeLang.dir} className="text-sm whitespace-pre-wrap">
          {report.translation[key] || <span className="text-muted-foreground">—</span>}
        </p>
      </div>
    )

  const upload = (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_FILE_BYTES) return void toast.error(t("report.files.tooLarge"))
    void run("upload", async () => {
      await uploadReportFile(appointment.id, file)
      if (fileInput.current) fileInput.current.value = ""
      return (await getReport(appointment.id)) ?? undefined
    })
  }
  const removeFile = (fileId: string) =>
    run("upload", async () => {
      await deleteReportFile(appointment.id, fileId)
      return (await getReport(appointment.id)) ?? undefined
    })

  const set = <K extends keyof ReportContent>(key: K, value: ReportContent[K]) => {
    setContent((c) => ({ ...c, [key]: value }))
  }

  if (readOnly && !report) {
    return <p className="rounded-sm border border-dashed px-3 py-2 text-sm text-muted-foreground">{t("patientHistory.noReportOther", { doctor: appointment.doctor.name })}</p>
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header: what this report is about and where it stands. */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-mono text-xs font-medium">{appointment.id}</span>
        <span className="text-muted-foreground">
          {formatShortDate(appointment.date, lng)} · {formatTimeSlot(appointment.start, appointment.end, lng)} · {appointment.doctor.name}
        </span>
        <AppointmentStatusBadge status={appointment.status} />
        {report ? <ReportStatusBadge status={report.status} /> : <span className="text-xs text-muted-foreground">{t("report.none")}</span>}
        {report?.aiSources && <span className="text-xs text-muted-foreground">· {t("report.sources", { sources: report.aiSources })}</span>}
      </div>

      {readOnly && <ViewOnlyNote doctor={appointment.doctor.name} />}
      {frozen && (
        <p className="flex items-start gap-2 rounded-sm border border-success/30 bg-success/5 px-3 py-2 text-xs">
          <Lock className="mt-0.5 size-3.5 shrink-0 text-success" />
          <span>
            {t("report.frozenNote", { when: report?.frozenAt ? new Date(report.frozenAt).toLocaleString(lng) : "" })} {report?.disclaimer}
          </span>
        </p>
      )}
      {!report && !cancelled && (
        <p className="rounded-sm border border-dashed px-3 py-2 text-xs text-muted-foreground">{t("report.emptyHint")}</p>
      )}
      {cancelled && !report && <p className="text-xs text-muted-foreground">{t("report.cancelledHint")}</p>}

      {bilingual && nativeLang && (
        <div className="flex flex-wrap items-center gap-2 rounded-sm border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
          <Languages className="size-3.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            {report?.translation
              ? t("report.translation.bilingual", { language: nativeLang.englishName })
              : t("report.translation.missing", { language: nativeLang.englishName })}
            {dirty && report?.translation && ` ${t("report.translation.pending", { language: nativeLang.englishName })}`}
          </span>
          {!locked && !report?.translation && (
            <Button variant="outline" size="sm" disabled={busy !== null || dirty} onClick={() => void retranslate()}>
              {busy === "translate" ? <Spinner size={null} className="text-current" /> : <Languages />}
              {t("report.translation.retry", { language: nativeLang.englishName })}
            </Button>
          )}
        </div>
      )}

      {report?.translationError && (
        <p role="alert" className="rounded-sm border border-caution/40 bg-caution-soft px-3 py-2 text-xs text-caution">
          {report.translationError}
        </p>
      )}

      {busy === "generate" ? (
        <ReportLoader language={bilingual && nativeLang ? nativeLang.englishName : null} />
      ) : (
      // The report's content fades in when a new draft arrives.
      <motion.div
        key={report?.generatedAt ?? "none"}
        className="flex flex-col gap-4"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      >
      {/* Patient details and consultation date, from the record (not editable here). */}
      {report && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-sm border bg-muted/30 p-3 text-sm sm:grid-cols-4">
          <Fact label={t("report.patient")}>{report.patient.name}</Fact>
          <Fact label={t("consultations.col.patientId")}>
            <span className="font-mono text-xs">{report.patient.code}</span>
          </Fact>
          <Fact label={t("report.ageSex")}>
            {report.patient.age ?? "—"} / {report.patient.sex ? t(`patients.sex.${report.patient.sex}`) : "—"}
          </Fact>
          <Fact label={t("report.consultationDate")}>{formatShortDate(appointment.date, lng)}</Fact>
        </dl>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {REPORT_SECTIONS.map((s) => (
          <div key={s} className="flex flex-col gap-1">
            <FloatingLabelTextarea
              label={t(`report.section.${s}`)}
              id={`report-${s}`}
              value={content[s] ?? ""}
              onChange={(e) => set(s, e.target.value)}
              maxLength={SECTION_MAX[s]}
              readOnly={locked || busy !== null}
              rows={3}
            />
            {nativeText(s)}
          </div>
        ))}
      </div>

      {/* Follow-up. */}
      <fieldset className="flex flex-col gap-2 rounded-sm border p-3">
        <legend className="px-1 text-sm font-medium">{t("report.followUp.title")}</legend>
        <RadioGroup
          value={content.followUpNeeded ? "yes" : "no"}
          onValueChange={(v) => set("followUpNeeded", v === "yes")}
          disabled={locked || busy !== null}
          className="flex gap-4"
          aria-label={t("report.followUp.required")}
        >
          {(["yes", "no"] as const).map((v) => (
            <Label key={v} className="flex items-center gap-1.5 font-normal">
              <RadioGroupItem value={v} />
              {t(`patientDetail.${v}`)}
            </Label>
          ))}
        </RadioGroup>
        {content.followUpNeeded && (
          <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <div className="flex flex-col gap-1">
              <FloatingLabelInput label={t("report.followUp.date")}
                id="report-follow-date"
                type="date"
                min={appointment.date}
                value={content.followUpDate ?? ""}
                onChange={(e) => set("followUpDate", e.target.value)}
                readOnly={locked}
              />
            </div>
            <div className="flex flex-col gap-1">
              <FloatingLabelTextarea
                label={t("report.followUp.instructions")}
                id="report-follow-notes"
                rows={2}
                maxLength={FOLLOW_UP_MAX}
                value={content.followUpInstructions ?? ""}
                onChange={(e) => set("followUpInstructions", e.target.value)}
                readOnly={locked}
              />
              {nativeText("followUpInstructions")}
            </div>
          </div>
        )}
      </fieldset>

      {/* Earlier appointments this report refers to. */}
      <fieldset className="flex flex-col gap-2 rounded-sm border p-3">
        <legend className="px-1 text-sm font-medium">{t("report.related.title")}</legend>
        {earlier.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("report.related.none")}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {earlier.map((a) => (
              <li key={a.id}>
                <Label className="flex items-start gap-2 font-normal">
                  <Checkbox
                    checked={links.includes(a.id)}
                    disabled={locked || busy !== null || (!links.includes(a.id) && links.length >= 10)}
                    onCheckedChange={(on) => {
                      setLinks((l) => (on ? [...l, a.id] : l.filter((x) => x !== a.id)))
                    }}
                  />
                  <span className="min-w-0">
                    <span className="font-mono text-xs">{a.id}</span> · {formatShortDate(a.date, lng)} · {a.doctor.name}
                    {a.reportSummary && <span className="block text-xs text-muted-foreground">{a.reportSummary}</span>}
                  </span>
                </Label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      {/* Documents: lab reports, scans and other files. */}
      <fieldset className="flex flex-col gap-2 rounded-sm border p-3">
        <legend className="px-1 text-sm font-medium">{t("report.files.title")}</legend>
        {report?.files.length ? (
          <ul className="flex flex-col gap-1">
            {report.files.map((f) => (
              <li key={f.id} className="flex items-center gap-2 text-sm">
                <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                <button
                  type="button"
                  className="min-w-0 truncate text-start underline-offset-2 hover:underline"
                  onClick={() => openReportFile(appointment.id, f.id).catch((err) => toast.error(errorText(err)))}
                >
                  {f.fileName}
                </button>
                <span className="shrink-0 text-xs text-muted-foreground">{Math.max(1, Math.round(f.sizeBytes / 1024))} KB</span>
                {!locked && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ms-auto"
                    disabled={busy !== null}
                    onClick={() => void removeFile(f.id)}
                    aria-label={t("report.files.remove", { name: f.fileName })}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{t("report.files.none")}</p>
        )}
        {!locked && !cancelled && (
          <div>
            <input ref={fileInput} type="file" accept={FILE_ACCEPT} className="sr-only" id={`report-file-${appointment.id}`} onChange={(e) => upload(e.target.files?.[0])} />
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
              {busy === "upload" ? <Spinner size={null} className="text-current" /> : <FileUp />}
              {t("report.files.add")}
            </Button>
            <span className="ms-2 text-xs text-muted-foreground">{t("report.files.hint")}</span>
          </div>
        )}
      </fieldset>

      </motion.div>
      )}

      {/* Actions. */}
      <div className="flex flex-wrap items-center gap-2">
        {!locked && !cancelled && (
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => (report && (hasText || dirty) ? setRegenOpen(true) : void generate())}>
            {busy === "generate" ? <Spinner size={null} className="text-current" /> : <FileTextSparkles />}
            {report ? t("report.regenerate") : t("consultations.dialog.generateReport")}
          </Button>
        )}
        {report && (
          <Button variant="outline" size="sm" disabled={busy !== null || dirty} onClick={() => run("pdf", () => downloadReportPdf(appointment.id))} title={dirty ? t("report.saveFirst") : undefined}>
            {busy === "pdf" ? <Spinner size={null} className="text-current" /> : <Download />}
            {t("report.downloadPdf")}
          </Button>
        )}
        {!locked && (
          <div className="ms-auto flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy !== null || (!dirty && !!report) || (cancelled && !report)} onClick={save}>
              {busy === "save" ? <Spinner size={null} className="text-current" /> : <Save />}
              {t("report.save")}
            </Button>
            {report?.status !== "approved" || dirty ? (
              <Button variant="secondary" size="sm" disabled={busy !== null || !hasText} onClick={() => void approve()}>
                {busy === "approve" ? <Spinner size={null} className="text-current" /> : <CheckCircle2 />}
                {t("report.approve")}
              </Button>
            ) : (
              <Button size="sm" disabled={busy !== null} onClick={() => { setAcknowledged(false); setFreezeOpen(true) }}>
                <Lock />
                {t("report.freeze")}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Regenerate: optional notes, and a warning that the draft is replaced. */}
      <Dialog open={regenOpen} onOpenChange={setRegenOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("report.regenerateTitle")}</DialogTitle>
            <DialogDescription>{t("report.regenerateBody")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <FloatingLabelTextarea label={t("report.notes")} id="report-notes" rows={4} maxLength={20000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRegenOpen(false)}>
              {t("report.cancel")}
            </Button>
            <Button size="sm" onClick={() => void generate()}>
              <FileTextSparkles />
              {t("report.regenerate")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Freeze: the disclaimer must be accepted. */}
      <Dialog open={freezeOpen} onOpenChange={(o) => busy !== "freeze" && setFreezeOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("report.freezeTitle")}</DialogTitle>
            <DialogDescription>{t("report.freezeBody")}</DialogDescription>
          </DialogHeader>
          <p className="rounded-sm border border-caution/40 bg-caution-soft px-3 py-2 text-xs text-caution">{report?.disclaimer}</p>
          <Label className="flex items-start gap-2 font-normal">
            <Checkbox checked={acknowledged} onCheckedChange={(on) => setAcknowledged(!!on)} />
            <span className="text-sm">{t("report.freezeAcknowledge")}</span>
          </Label>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setFreezeOpen(false)} disabled={busy === "freeze"}>
              {t("report.cancel")}
            </Button>
            <Button variant="destructive" size="sm" disabled={!acknowledged || busy === "freeze"} onClick={() => void freeze()}>
              {busy === "freeze" ? <Spinner size={null} className="text-current" /> : <Lock />}
              {t("report.freezeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{children}</dd>
    </div>
  )
}
