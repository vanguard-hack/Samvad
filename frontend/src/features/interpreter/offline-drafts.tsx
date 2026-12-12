import { ClipboardCopy, Download, FileText, Languages, Pill, RotateCw } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { boxActive } from "@/features/speech/box/connectivity"
import { BOX_TRANSLATION_LANGUAGES, draftPrescription, draftReport, translateDraft, type ConversationLine } from "@/features/speech/box/inference"
import { getLanguage } from "@/i18n/languages"
import { LanguageSelect } from "./language-select"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import type { Turn } from "./use-interpreter"

type Kind = "report" | "prescription"

const supported = (code: string) => (BOX_TRANSLATION_LANGUAGES as readonly string[]).includes(code) || code === "bho"

/** Whether drafts come from the clinic box now (Samvad's server or the internet can't be reached). */
function useBoxActive(): boolean {
  const [active, setActive] = useState(false)
  useEffect(() => {
    let live = true
    const check = () => void boxActive().then((a) => live && setActive(a))
    check()
    const timer = window.setInterval(check, 15_000)
    window.addEventListener("online", check)
    window.addEventListener("offline", check)
    return () => {
      live = false
      window.clearInterval(timer)
      window.removeEventListener("online", check)
      window.removeEventListener("offline", check)
    }
  }, [])
  return active
}

const lineOf = (turn: Turn): ConversationLine => ({
  speaker: turn.speaker,
  text: turn.text,
  language: turn.language,
  translation: turn.translation,
  target: turn.target,
})

/**
 * Offline mode: a draft report or prescription from this conversation, written by the clinic box's
 * small model (/inference) when Samvad's server can't be reached. Shown for the doctor to check,
 * edit, copy or download; nothing is saved.
 */
export function OfflineDrafts({ turns, disabled, patientLanguage }: { turns: Turn[]; disabled?: boolean; patientLanguage?: string }) {
  const { t } = useTranslation()
  const offline = useBoxActive()
  const [open, setOpen] = useState<Kind | null>(null)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  // The draft in the patient's language (the box's /translate), shown under the English.
  const [target, setTarget] = useState(patientLanguage && patientLanguage !== "en" ? patientLanguage : "hi")
  const [translated, setTranslated] = useState("")
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const translation = useRef<AbortController | null>(null)

  const resetTranslation = () => {
    translation.current?.abort()
    setTranslating(false)
    setTranslated("")
    setTranslateError(null)
  }
  const translate = async () => {
    translation.current?.abort()
    const ctrl = new AbortController()
    translation.current = ctrl
    setTranslating(true)
    setTranslateError(null)
    try {
      const out = await translateDraft(text, target, ctrl.signal)
      if (!ctrl.signal.aborted) setTranslated(out)
    } catch (err) {
      if (!ctrl.signal.aborted) setTranslateError(err instanceof Error ? err.message : String(err))
    } finally {
      if (translation.current === ctrl) setTranslating(false)
    }
  }

  const generate = async (kind: Kind) => {
    request.current?.abort()
    const ctrl = new AbortController()
    request.current = ctrl
    setBusy(true)
    setError(null)
    setText("")
    resetTranslation()
    try {
      const lines = turns.map(lineOf)
      const out = kind === "report" ? await draftReport(lines, ctrl.signal) : await draftPrescription(lines, ctrl.signal)
      if (!ctrl.signal.aborted) setText(out.cut ? `${out.text}\n\n[${t("offlineDrafts.cut")}]` : out.text)
    } catch (err) {
      if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (request.current === ctrl) setBusy(false)
    }
  }

  const show = (kind: Kind) => {
    if (patientLanguage && patientLanguage !== "en") setTarget(patientLanguage)
    setOpen(kind)
    void generate(kind)
  }
  const close = () => {
    request.current?.abort()
    resetTranslation()
    setBusy(false)
    setOpen(null)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(full())
      toast.success(t("offlineDrafts.copied"))
    } catch {
      toast.error(t("offlineDrafts.copyFailed"))
    }
  }
  /** The English draft, and its translation under it when there is one. */
  const full = () => (translated ? `${text}\n\n--- ${getLanguage(target).englishName} ---\n${translated}` : text)
  const download = () => {
    const url = URL.createObjectURL(new Blob([full()], { type: "text/plain;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `${open === "prescription" ? "prescription" : "report"}-draft-${new Date().toISOString().slice(0, 10)}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!offline || turns.length === 0) return null
  return (
    <>
      <div className="flex items-center gap-1 self-start">
        <Button variant="outline" size="xs" onClick={() => show("report")} disabled={disabled} title={t("offlineDrafts.hint")}>
          <FileText />
          {t("offlineDrafts.report")}
        </Button>
        <Button variant="outline" size="xs" onClick={() => show("prescription")} disabled={disabled} title={t("offlineDrafts.hint")}>
          <Pill />
          {t("offlineDrafts.prescription")}
        </Button>
      </div>
      <Dialog open={open !== null} onOpenChange={(next) => !next && close()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t(open === "prescription" ? "offlineDrafts.prescriptionTitle" : "offlineDrafts.reportTitle")}</DialogTitle>
            <DialogDescription>{t("offlineDrafts.description")}</DialogDescription>
          </DialogHeader>
          {busy ? (
            <p role="status" className="py-8 text-center text-muted-foreground">
              {t("offlineDrafts.writing")}
            </p>
          ) : error ? (
            <p role="alert" className="text-destructive">
              {t("offlineDrafts.failed", { error })}
            </p>
          ) : (
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              className={cn("font-mono text-xs", translated || translating ? "min-h-48" : "min-h-72")}
              aria-label={t(open === "prescription" ? "offlineDrafts.prescriptionTitle" : "offlineDrafts.reportTitle")}
            />
          )}
          {!busy && !error && text && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <LanguageSelect
                  id="offline-draft-language"
                  value={target}
                  onChange={(code) => {
                    if (!code) return
                    setTarget(code)
                    setTranslated("")
                    setTranslateError(null)
                  }}
                  disabled={translating}
                  className="w-44"
                />
                <Button variant="outline" size="sm" onClick={() => void translate()} disabled={translating || target === "en" || !supported(target)}>
                  <Languages />
                  {t(translating ? "offlineDrafts.translating" : "offlineDrafts.translate")}
                </Button>
                {!supported(target) && <span className="text-xs text-caution">{t("offlineDrafts.noTranslation", { language: getLanguage(target).englishName })}</span>}
              </div>
              {translateError && (
                <p role="alert" className="text-xs text-destructive">
                  {t("offlineDrafts.translateFailed", { error: translateError })}
                </p>
              )}
              {translated && (
                <Textarea
                  value={translated}
                  onChange={(e) => setTranslated(e.target.value)}
                  lang={target}
                  dir={getLanguage(target).dir}
                  className="min-h-48 text-sm"
                  aria-label={t("offlineDrafts.translationLabel", { language: getLanguage(target).englishName })}
                />
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => open && void generate(open)} disabled={busy}>
              <RotateCw />
              {t("offlineDrafts.again")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void copy()} disabled={busy || !text}>
              <ClipboardCopy />
              {t("offlineDrafts.copy")}
            </Button>
            <Button size="sm" onClick={download} disabled={busy || !text}>
              <Download />
              {t("offlineDrafts.download")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
