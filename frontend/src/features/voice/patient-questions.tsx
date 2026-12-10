import { Check, MessageCircleQuestion } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

import { ReadbackCallButton } from "./readback-call-dialog"
import { listPatientQuestions, markQuestionAnswered, type PatientQuestion } from "./voice-api"

/**
 * Questions the patient asked on automated calls, for the doctor. The call never answers them
 * ("I'll pass your question to the doctor"). Shown verbatim, in the patient's words, with the lines
 * around them; the English beside them is the assistant's and unverified.
 */
export function PatientQuestions({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation()
  const [rows, setRows] = useState<PatientQuestion[]>([])
  const [saving, setSaving] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listPatientQuestions(patientId, controller.signal)
      .then(setRows)
      .catch(() => {})
    return () => controller.abort()
  }, [patientId])

  if (rows.length === 0) return null

  const answered = async (q: PatientQuestion) => {
    setSaving(q.id)
    try {
      await markQuestionAnswered(q.id)
      setRows((list) => list.map((r) => (r.id === q.id ? { ...r, status: "answered", answeredAt: new Date().toISOString() } : r)))
    } catch (err) {
      toast.error(t("voice.questions.error", { message: (err as Error).message }))
    } finally {
      setSaving(null)
    }
  }

  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(i18n.language, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—"
  const open = rows.filter((r) => r.status === "open").length

  return (
    <section className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[11rem_1fr]">
      <div>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <MessageCircleQuestion className="size-4" />
          {t("voice.questions.title")}
        </h2>
        <p className="text-xs text-muted-foreground">{t("voice.questions.hint", { count: open })}</p>
      </div>
      <ul className="flex flex-col divide-y rounded-md border text-sm">
        {rows.map((q) => (
          <li key={q.id} className={cn("flex flex-col gap-1.5 px-3 py-2.5", q.status === "answered" && "opacity-60")}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <q lang={q.language} className="font-medium">{q.question}</q>
              <span className="text-xs text-muted-foreground tabular-nums">
                {when(q.askedAt)} · {q.callPurpose ? t(`voice.purpose.${q.callPurpose}`) : "—"}
              </span>
            </div>
            {q.english && q.language !== "en" && (
              <span className="text-xs text-muted-foreground">
                {t("voice.questions.english")}: {q.english}
              </span>
            )}
            {q.excerpt.length > 0 && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">{t("voice.questions.excerpt")}</summary>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
                  {q.excerpt.map((line, i) => (
                    <div key={i} className="contents">
                      <dt>{t(`voice.questions.who.${line.who}`)}</dt>
                      <dd lang={line.who === "patient" ? q.language : undefined}>{line.text}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            <div className="flex flex-wrap gap-1.5">
              {q.status === "open" ? (
                <Button size="xs" variant="outline" disabled={saving === q.id} onClick={() => void answered(q)}>
                  <Check />
                  {t("voice.questions.answered")}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">{t("voice.questions.answeredOn", { when: when(q.answeredAt) })}</span>
              )}
              {q.status === "open" && q.callPurpose === "medicine_reminder" && <ReadbackCallButton target={{ sourceCallId: q.callId }} size="xs" />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
