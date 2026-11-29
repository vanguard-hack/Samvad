import { ArrowLeftRight, Loader2, RotateCw, Square, UserRound, Volume2 } from "lucide-react"
import { useEffect, useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DoctorIcon } from "@/features/assistant/doctor-icon"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import type { Role } from "./speaker"
import type { Turn } from "./use-interpreter"

type Actions = {
  onReplay: (id: number) => void
  onSwap: (id: number) => void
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
function TurnBubble({ turn, speaking, onReplay, onSwap, onRetry }: { turn: Turn; speaking: boolean } & Actions) {
  const { t } = useTranslation()
  const doctor = turn.speaker === "doctor"
  const from = getLanguage(turn.language)
  const to = getLanguage(turn.target)
  const who = doctor ? t("interpreter.doctor") : t("interpreter.patient")
  const time = new Date(turn.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  // Readable controls on both bubble colours.
  const control = doctor ? "text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground" : ""

  return (
    <div className={cn("flex items-end gap-2", doctor && "flex-row-reverse")}>
      <Avatar role={turn.speaker} />
      <div className={cn("flex max-w-[78%] flex-col gap-0.5", doctor && "items-end")}>
        <div
          className={cn(
            "overflow-hidden rounded-2xl text-sm",
            doctor ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted",
            speaking && "ring-2 ring-primary/40 ring-offset-2 ring-offset-background",
          )}
        >
          <p lang={from.code} dir={from.dir} className="px-3 py-2 break-words whitespace-pre-wrap select-text">
            {turn.text}
          </p>
          <div
            className={cn(
              "flex items-start gap-1.5 border-t px-3 py-1.5",
              doctor ? "border-primary-foreground/20 bg-primary-foreground/10" : "border-border bg-background/70",
            )}
          >
            {turn.status === "translating" ? (
              <p className="flex items-center gap-1.5 py-0.5 text-xs opacity-80">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                {t("interpreter.translating")}
              </p>
            ) : turn.status === "failed" ? (
              <p className="flex flex-1 items-center gap-2 py-0.5 text-xs">
                {t("interpreter.translateError")}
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
                {/* No voice for the listener's language: they read it, it is never spoken. */}
                {to.voice && (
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
        </div>
        <div className={cn("flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground", doctor && "flex-row-reverse")}>
          <span>
            {who} · {from.englishName} → {to.englishName} · {time}
            {turn.status === "silent" && ` · ${t("interpreter.notPlayed")}`}
            {turn.status === "shown" && ` · ${t("interpreter.textOnly")}`}
          </span>
          {!turn.sure && (
            <Badge variant="outline" className={CHECK_BADGE} title={t("interpreter.checkSpeakerHint")}>
              {t("interpreter.checkSpeaker")}
            </Badge>
          )}
          {turn.engine === "sarvam" && (
            <Badge variant="outline" className={CHECK_BADGE} title={t("interpreter.basicHint")}>
              {t("interpreter.basic")}
            </Badge>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-5 text-muted-foreground"
            onClick={() => onSwap(turn.id)}
            disabled={turn.status === "translating"}
            aria-label={t("interpreter.swap")}
            title={t("interpreter.swap")}
          >
            <ArrowLeftRight className="size-3" />
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * The conversation as a chat: the doctor on the right, the patient on the left, and what is
 * being said right now (before it is final) as a faint bubble on the speaker's side.
 */
export function InterpreterChat({
  turns,
  partial,
  speakingId,
  empty,
  ...actions
}: {
  turns: Turn[]
  partial: { text: string; speaker: Role | null } | null
  speakingId: number | null
  empty: ReactNode
} & Actions) {
  const scroller = useRef<HTMLDivElement>(null)
  // Follow the conversation unless the doctor has scrolled up to read.
  const stick = useRef(true)
  const live = partial?.text ?? ""
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [turns, live])

  if (turns.length === 0 && !live) return <>{empty}</>

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
      role="log"
      aria-live="polite"
    >
      {turns.map((turn) => (
        <TurnBubble key={turn.id} turn={turn} speaking={turn.id === speakingId} {...actions} />
      ))}
      {live && (
        <div className={cn("flex items-end gap-2", partial?.speaker === "doctor" && "flex-row-reverse", !partial?.speaker && "justify-center")}>
          {partial?.speaker && <Avatar role={partial.speaker} />}
          <p className="max-w-[78%] rounded-2xl border border-dashed px-3 py-2 text-sm break-words text-muted-foreground">{live}…</p>
        </div>
      )}
    </div>
  )
}
