import { RotateCw, Square, UserRound, Volume2 } from "lucide-react"
import { useEffect, useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { DoctorIcon } from "@/features/assistant/doctor-icon"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import type { Role } from "./speaker"
import type { Turn } from "./use-interpreter"

type Actions = {
  onReplay: (id: number) => void
  onRetry: (id: number) => void
}

const CHECK_BADGE = "h-4 border-caution/40 bg-caution-soft px-1 text-[10px] text-caution"

function Avatar({ role }: { role: Role }) {
  const doctor = role === "doctor"
  return (
    <span
      className={cn("flex size-6 shrink-0 items-center justify-center rounded-full", doctor ? "bg-primary/10 text-primary" : "bg-muted")}
      aria-hidden="true"
    >
      {doctor ? <DoctorIcon className="size-3.5" /> : <UserRound className="size-3.5" />}
    </span>
  )
}

/** One utterance: what was said (verbatim) above its translation, which is what the listener heard. */
function TurnBubble({ turn, speaking, onReplay, onRetry }: { turn: Turn; speaking: boolean } & Actions) {
  const { t } = useTranslation()
  const doctor = turn.speaker === "doctor"
  const from = getLanguage(turn.language)
  const to = getLanguage(turn.target)
  const who = doctor ? t("interpreter.doctor") : t("interpreter.patient")
  const time = new Date(turn.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  // Readable controls on both bubble colours.
  const control = doctor ? "text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground" : ""

  return (
    <div className={cn("flex items-end gap-2.5", doctor && "flex-row-reverse")}>
      <Avatar role={turn.speaker} />
      <div className={cn("flex max-w-[78%] flex-col gap-1", doctor ? "items-end" : "items-start")}>
        <div
          className={cn(
            "overflow-hidden rounded-2xl text-sm",
            doctor ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted",
            speaking && "ring-2 ring-primary/40 ring-offset-2 ring-offset-background",
          )}
        >
          <p lang={from.code} dir={from.dir} className="px-3 py-2 break-words whitespace-pre-wrap select-text">
            {turn.text || (turn.signing && <span className="text-muted-foreground italic">{t("interpreter.signCamera.signing")}</span>)}
          </p>
          {/* Still being signed: translated once the doctor takes their turn back. */}
          {!turn.signing && (
          <div
            className={cn(
              "flex items-start gap-1.5 border-t px-3 py-1.5",
              doctor ? "border-primary-foreground/20 bg-primary-foreground/10" : "border-border bg-background/70",
            )}
          >
            {turn.status === "translating" ? (
              // shadcn Skeleton in the translation's place, tinted to show on either bubble colour.
              <div className="flex min-w-28 flex-1 flex-col gap-1.5 py-1" role="status">
                <Skeleton className={cn("h-3 w-full", doctor ? "bg-primary-foreground/25" : "bg-foreground/10")} />
                <Skeleton className={cn("h-3 w-2/3", doctor ? "bg-primary-foreground/25" : "bg-foreground/10")} />
                <span className="sr-only">{t("interpreter.translating")}</span>
              </div>
            ) : turn.status === "failed" ? (
              <p className="flex flex-1 items-center gap-2 py-0.5 text-xs">
                {t(turn.unavailable ? "interpreter.translationUnavailable" : "interpreter.translateError")}
                <Button variant="ghost" size="xs" className={cn("ms-auto", control)} onClick={() => onRetry(turn.id)}>
                  <RotateCw />
                  {t("interpreter.retry")}
                </Button>
              </p>
            ) : (
              <>
                <p lang={to.code} dir={to.dir} className="flex-1 py-0.5 break-words whitespace-pre-wrap select-text">
                  {turn.translation}
                </p>
                {/* No voice for the listener's language, or a deaf patient: they read it, it is never spoken. */}
                {to.voice && !turn.forDeaf && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className={cn("-me-1.5 shrink-0", control)}
                    onClick={() => onReplay(turn.id)}
                    aria-label={speaking ? t("interpreter.stop") : t("interpreter.play")}
                    title={speaking ? t("interpreter.stop") : t("interpreter.play")}
                  >
                    {speaking ? <Square /> : <Volume2 />}
                  </Button>
                )}
              </>
            )}
          </div>
          )}
        </div>
        <div className={cn("flex flex-wrap items-center gap-1 px-1.5 text-[10px] text-muted-foreground", doctor && "flex-row-reverse")}>
          <span>
            {who} · {time}
            {turn.status === "silent" && ` · ${t("interpreter.notPlayed")}`}
            {turn.status === "shown" && !turn.forDeaf && ` · ${t("interpreter.textOnly")}`}
          </span>
          {turn.fromSigns && (
            <Badge variant="outline" className={CHECK_BADGE} title={t("interpreter.signCamera.fromSignsHint")}>
              {t("interpreter.signCamera.fromSigns")}
            </Badge>
          )}
          {turn.engine === "sarvam" && (
            <Badge variant="outline" className={CHECK_BADGE} title={t("interpreter.basicHint")}>
              {t("interpreter.basic")}
            </Badge>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The conversation as a chat: the doctor on the right, the patient on the left. Only finished
 * utterances are shown: Sarvam's in-progress text is often in the wrong language (it starts out
 * guessing English), so it would only distract.
 */
export function InterpreterChat({
  turns,
  speakingId,
  empty,
  ...actions
}: {
  turns: Turn[]
  speakingId: number | null
  empty: ReactNode
} & Actions) {
  const scroller = useRef<HTMLDivElement>(null)
  // Follow the conversation unless the doctor has scrolled up to read.
  const stick = useRef(true)
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [turns])

  if (turns.length === 0) return <>{empty}</>

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-2"
      role="log"
      aria-live="polite"
    >
      {turns.map((turn) => (
        <TurnBubble key={turn.id} turn={turn} speaking={turn.id === speakingId} {...actions} />
      ))}
    </div>
  )
}
