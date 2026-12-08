import { motion, useReducedMotion } from "motion/react"
import { CornerDownRight, UserRound } from "lucide-react"
import { useTranslation } from "react-i18next"

import { useAuth } from "@/auth/auth-provider"
import { displayName } from "@/auth/display-name"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Message, MessageAvatar, MessageContent, MessageFooter } from "@/components/ui/message"
import { AnswerContent, CopyAnswer } from "@/features/assistant/answer-content"
import { AssistantOrb } from "@/features/assistant/assistant-orb"
import { DoctorIcon } from "@/features/assistant/doctor-icon"
import { FilterChips, ReplyBlockView } from "@/features/assistant/reply-blocks"
import { RevealText } from "@/features/assistant/reveal-text"
import type { AssistantReply, Suggestion } from "@/features/assistant/types"
import { useMessageText } from "@/features/assistant/use-message-text"
import { EASE_OUT } from "@/lib/ease"
import { formatClock } from "@/lib/format"
import { cn } from "@/lib/utils"
import { LoadingState } from "@/components/loading-state"

function useEnter(animate: boolean, from: "start" | "end" = "start") {
  const reduced = useReducedMotion()
  if (!animate || reduced) return {}
  return {
    initial: { opacity: 0, y: 10, x: from === "end" ? 8 : 0, scale: 0.98 },
    animate: { opacity: 1, y: 0, x: 0, scale: 1 },
    transition: { duration: 0.4, ease: EASE_OUT },
  }
}

function Time({ at }: { at: number }) {
  const { i18n } = useTranslation()
  const d = new Date(at)
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
  return (
    <time dateTime={d.toISOString()} className="text-[11px] text-muted-foreground tabular-nums">
      {formatClock(hhmm, i18n.language)}
    </time>
  )
}

/** Avatars line up with the first line of the message, not its end (shadcn's default is the end,
 *  shifted up past a footer). */
const AVATAR_TOP = "self-start group-has-data-[slot=message-footer]/message:translate-y-0"

/** Message icons (shadcn Message + Avatar): the Assistant's doctor icon, and the signed-in doctor's initials. */
function AssistantAvatar({ thinking = false }: { thinking?: boolean }) {
  return (
    <>
      <Avatar className="max-md:hidden">
        <AvatarFallback className="bg-primary/10 text-primary">
          <DoctorIcon className="size-4" aria-hidden="true" />
        </AvatarFallback>
      </Avatar>
      {/* Phones: only while it works, the assistant's orb turning (answers themselves have no avatar). */}
      {thinking && <AssistantOrb size="sm" thinking className="md:hidden" />}
    </>
  )
}

/** Phones, after the Claude app: no avatar column beside an answer; a bare orb while one is on its way. */
const AVATAR_PHONE = "max-md:min-w-0 max-md:bg-transparent"

function UserAvatar() {
  const { user } = useAuth()
  const initials = displayName(user)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
  return (
    <Avatar>
      <AvatarFallback className="text-xs font-medium">{initials || <UserRound className="size-4" aria-hidden="true" />}</AvatarFallback>
    </Avatar>
  )
}

export function UserMessage({ text, at, animate }: { text: string; at: number; animate: boolean }) {
  const { t } = useTranslation()
  const enter = useEnter(animate, "end")
  return (
    <motion.div {...enter}>
      <Message align="end" className="ps-10 max-md:ps-12">
        <MessageAvatar className={cn(AVATAR_TOP, "max-md:hidden")}>
          <UserAvatar />
        </MessageAvatar>
        <MessageContent className="items-end gap-1">
          <span className="sr-only">{t("assistant.you")}</span>
          <p className="max-w-full rounded-2xl rounded-ee-md bg-primary px-3.5 py-2 text-sm max-md:rounded-[20px] max-md:bg-foreground/[0.06] max-md:px-4 max-md:py-2.5 max-md:text-[15px] max-md:text-foreground max-md:shadow-none whitespace-pre-wrap break-words text-primary-foreground shadow-xs">
            {text}
          </p>
          <MessageFooter className="px-1">
            <Time at={at} />
          </MessageFooter>
        </MessageContent>
      </Message>
    </motion.div>
  )
}

/** Follow-up questions, after the user's "Streaming text" design: a "Follow-ups" heading over
 *  divided rows, each with a reply arrow, fading up one after another once the answer is shown. */
function Suggestions({ items, onPick, disabled }: { items: Suggestion[]; onPick: (s: Suggestion) => void; disabled: boolean }) {
  const { t } = useTranslation()
  const { text } = useMessageText()
  const reduced = useReducedMotion()
  return (
    <div className="mt-0.5">
      <p className="text-[13px] font-medium text-foreground/80 max-md:text-[14px]">{t("assistant.followUps")}</p>
      <div className="mt-0.5 flex flex-col">
        {items.map((s, i) => (
          <motion.button
            key={s.query}
            type="button"
            disabled={disabled}
            onClick={() => onPick(s)}
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1], delay: reduced ? 0 : 0.45 + i * 0.09 }}
            className="-mx-1.5 flex items-center gap-2 rounded-[7px] border-b px-1.5 py-1.5 text-start text-sm text-foreground max-md:py-2 max-md:text-[15px] transition-colors duration-100 hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 rtl:-scale-x-100"
              aria-hidden="true"
            >
              <path d="M9 10l-5 5 5 5" />
              <path d="M20 4v7a4 4 0 0 1-4 4H4" />
            </svg>
            {text(s.label)}
          </motion.button>
        ))}
      </div>
    </div>
  )
}

type AssistantMessageProps = {
  reply: AssistantReply
  at: number
  animate: boolean
  /** Only the latest answer offers follow-up suggestions. */
  latest: boolean
  pending: boolean
  onPick: (s: Suggestion) => void
}

export function AssistantMessage({ reply, at, animate, latest, pending, onPick }: AssistantMessageProps) {
  const { t } = useTranslation()
  const { text } = useMessageText()
  const enter = useEnter(animate)

  return (
    <motion.article {...enter}>
      <Message className="pe-2 max-md:pe-0">
        <MessageAvatar className={cn(AVATAR_TOP, "max-md:hidden")}>
          <AssistantAvatar />
        </MessageAvatar>
        <MessageContent className="max-md:text-[15px]">
        <span className="sr-only">{t("assistant.name")}</span>
        {reply.carried && (
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <CornerDownRight className="size-3 rtl:-scale-x-100" />
            {t("assistant.carried")}
          </p>
        )}
        {reply.content ? (
          <AnswerContent blocks={reply.content} animate={animate} />
        ) : (
          <div className="flex flex-col gap-1.5 text-sm leading-relaxed max-md:text-[15px]">
            {reply.text.map((m, i) => (
              <p key={i} className="break-words whitespace-pre-wrap">
                <RevealText text={text(m)} animate={animate} delay={i * 0.25} />
              </p>
            ))}
          </div>
        )}
        {reply.filters && <FilterChips filters={reply.filters} />}
        {reply.blocks.map((b, i) => (
          <ReplyBlockView key={`${b.type}-${i}`} block={b} />
        ))}
        {latest && reply.suggestions.length > 0 && <Suggestions items={reply.suggestions} onPick={onPick} disabled={pending} />}
        <MessageFooter className="gap-1 px-0">
          <Time at={at} />
          {reply.content && <CopyAnswer blocks={reply.content} />}
        </MessageFooter>
        </MessageContent>
      </Message>
    </motion.article>
  )
}

/** Shown in the chat while the answer is on its way (no toast: it happens on every message). */
export function ThinkingMessage() {
  const { t } = useTranslation()
  const reduced = useReducedMotion()
  return (
    <motion.div initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: EASE_OUT }}>
      <Message>
        <MessageAvatar className={cn(AVATAR_TOP, AVATAR_PHONE)}>
          <AssistantAvatar thinking />
        </MessageAvatar>
        <MessageContent className="justify-center">
          <LoadingState label={t("assistant.thinking")} className="min-h-8" />
        </MessageContent>
      </Message>
    </motion.div>
  )
}
