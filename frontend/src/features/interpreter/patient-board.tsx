import { Maximize2, RotateCw } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import type { Turn } from "./use-interpreter"

/**
 * For a deaf patient: the doctor's latest sentence, translated, in large text for the patient to
 * read, on the page or full screen (the screen turned towards them). It follows the conversation,
 * so the full-screen view can stay open while the doctor talks.
 */
export function PatientBoard({ turns, onRetry }: { turns: Turn[]; onRetry: (id: number) => void }) {
  const { t } = useTranslation()
  const [full, setFull] = useState(false)
  const latest = turns.findLast((turn) => turn.forDeaf)
  if (!latest) return null

  const to = getLanguage(latest.target)
  const translating = latest.status === "translating"
  const failed = latest.status === "failed"
  // While the newest sentence is being translated, the one before stays readable on the big screen.
  const shown = translating ? turns.findLast((turn) => turn.forDeaf && turn.id !== latest.id && turn.translation) : latest
  const words = (big: boolean) =>
    shown?.translation ? (
      <p
        lang={getLanguage(shown.target).code}
        dir={getLanguage(shown.target).dir}
        className={cn(
          "font-semibold text-pretty break-words whitespace-pre-wrap",
          big ? "text-4xl leading-tight md:text-6xl" : "text-2xl leading-snug md:text-3xl",
          translating && "opacity-40",
        )}
      >
        {shown.translation}
      </p>
    ) : null

  return (
    <section aria-label={t("interpreter.forPatient")} className="mb-3 flex max-h-[45%] shrink-0 flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-border md:p-5">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium">
          {t("interpreter.forPatient")} · {to.englishName}
        </span>
        {/* The backup translator has changed clinical facts before: the doctor checks it. */}
        {latest.engine === "sarvam" && (
          <Badge variant="outline" className="h-4 border-caution/40 bg-caution-soft px-1 text-[10px] text-caution" title={t("interpreter.basicHint")}>
            {t("interpreter.basic")}
          </Badge>
        )}
        <Button variant="ghost" size="xs" className="ms-auto -me-1.5 text-muted-foreground" onClick={() => setFull(true)} disabled={!shown?.translation}>
          <Maximize2 />
          {t("interpreter.showToPatient")}
        </Button>
      </div>

      <div className="min-h-0 overflow-y-auto" aria-live="polite">
        {failed ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {t("interpreter.translateError")}
            <Button variant="outline" size="xs" onClick={() => onRetry(latest.id)}>
              <RotateCw />
              {t("interpreter.retry")}
            </Button>
          </p>
        ) : (
          <>
            {words(false)}
            {translating && (
              <div className={cn("flex flex-col gap-2", shown && "mt-3")} role="status">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-2/3" />
                <span className="sr-only">{t("interpreter.translating")}</span>
              </div>
            )}
          </>
        )}
      </div>

      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent className="flex h-dvh w-screen max-w-none flex-col items-center justify-center rounded-none p-8 text-center ring-0 sm:max-w-none md:p-16">
          <DialogTitle className="sr-only">{t("interpreter.forPatient")}</DialogTitle>
          <div className="max-h-full max-w-5xl overflow-y-auto" aria-live="polite">
            {words(true)}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
