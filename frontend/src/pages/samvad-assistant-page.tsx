import { useReducedMotion } from "motion/react"
import { AudioLines, PanelLeft, PanelLeftOpen, SquarePen, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import type { SampleDoctor } from "@/data/appointments"
import { mergeAppointments, useAppointments } from "@/data/appointments-store"
import { createAgentEngine } from "@/features/assistant/agent-engine"
import { getChat, toChatMessages, type AgentChatSummary } from "@/features/assistant/agent-history-api"
import { ChatHistorySidebar } from "@/features/assistant/chat-history-sidebar"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { claimShortcut } from "@/features/assistant/assistant-bus"
import { AssistantContext, type AssistantContextValue } from "@/features/assistant/assistant-context"
import { ChatComposer, type ComposerHandle } from "@/features/assistant/chat-composer"
import { AssistantMessage, ThinkingMessage, UserMessage } from "@/features/assistant/chat-message"
import { EmptyState } from "@/features/assistant/empty-state"
import { EMPTY_CONTEXT, type AssistantReply, type ScheduleData, type Suggestion } from "@/features/assistant/types"
import { useAssistantChat } from "@/features/assistant/use-assistant-chat"
import { useMessageText } from "@/features/assistant/use-message-text"
import { AppointmentDialog } from "@/features/consultations/appointment-dialog"
import { openCalendar } from "@/features/consultations/calendar-focus"
import { useIsMobile } from "@/hooks/use-mobile"
import { toast } from "@/lib/toast"
import { speak } from "@/lib/api"
import { usePlayback } from "@/features/speech/use-playback"
import { getLanguage } from "@/i18n/languages"

/** Focus the composer on arrival with a mouse or pen, not on touch screens where it would pop the keyboard. */
const FINE_POINTER = typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches

/** Whether the history panel is hidden on wide screens (remembered on this device). */
// v2: the panel now starts closed, so choices saved under the old key (open by default) are dropped.
const HISTORY_HIDDEN_KEY = "samvad.assistant.historyHidden.v2"

function readHistoryHidden() {
  try {
    return localStorage.getItem(HISTORY_HIDDEN_KEY) !== "0"
  } catch {
    return true // storage blocked: start with the panel closed
  }
}

/** What voice mode reads aloud: the answer's sentences, not its tables and cards. */
function spokenText(reply: AssistantReply, text: (m: AssistantReply["text"][number]) => string) {
  let said = reply.text.map(text).join(" ").trim()
  if (!said && reply.content) {
    said = reply.content.filter((b) => b.type === "text" || b.type === "note" || b.type === "heading").map((b) => b.text).join(". ")
  }
  if (said.length <= 600) return said
  const cut = said.slice(0, 600)
  return cut.slice(0, Math.max(cut.lastIndexOf(". "), 200) + 1)
}

type VoiceState = "off" | "listening" | "thinking" | "speaking"

export function SamvadAssistantPage() {
  const { t, i18n } = useTranslation()
  const { text } = useMessageText()
  const reduced = useReducedMotion()

  // Shared with the Consultations calendar; answers add the appointments they show.
  const appointments = useAppointments()
  const data = useMemo<ScheduleData>(() => {
    // Doctors as booked on the appointments (answer cards read them from here).
    const doctors = new Map<string, SampleDoctor>()
    for (const a of appointments) if (a.doctor) doctors.set(a.doctor.id, a.doctor)
    return { appointments, patients: [], doctors: [...doctors.values()] }
  }, [appointments])
  // Answers come from the Samvad agent on the backend, in the interface language
  // (read when each question is sent); each saved answer refreshes the history sidebar.
  const [historyVersion, setHistoryVersion] = useState(0)
  const engine = useMemo(() => createAgentEngine(() => i18n.language, () => setHistoryVersion((v) => v + 1)), [i18n])
  const chat = useAssistantChat(engine)
  // Four starters keep the welcome screen on one page without scrolling; phones scroll them sideways, so all of them.
  const isMobile = useIsMobile()
  const starters = useMemo(() => (isMobile ? engine.starters() : engine.starters().slice(0, 4)), [engine, isMobile])

  const [openId, setOpenId] = useState<string | null>(null)
  const open = appointments.find((a) => a.id === openId) ?? null

  // History: open a saved chat (its messages, cards and context) or start over.
  const [historyOpen, setHistoryOpen] = useState(false)
  const [section, setSection] = useState<HTMLDivElement | null>(null)
  const [historyHidden, setHistoryHidden] = useState(readHistoryHidden)
  const setHistoryCollapsed = (hidden: boolean) => {
    setHistoryHidden(hidden)
    try {
      localStorage.setItem(HISTORY_HIDDEN_KEY, hidden ? "1" : "0")
    } catch {
      // Storage blocked: the choice still holds for this visit.
    }
  }
  const activeChat = chat.context.sessionId ?? null
  // Opening a saved chat runs in the background, shown as a toast.
  const openChat = async (summary: AgentChatSummary) => {
    setHistoryOpen(false)
    if (summary.id === activeChat) return
    const id = toast.loading(t("assistant.history.opening"))
    try {
      const saved = await getChat(summary.id)
      const { messages, appointments: cards } = toChatMessages(saved)
      mergeAppointments(cards)
      chat.load(messages, { ...EMPTY_CONTEXT, sessionId: saved.id })
      toast.dismiss(id)
    } catch (err) {
      toast.update(id, { status: "error", title: t("assistant.history.openError", { message: (err as Error).message }), duration: 7000 })
    }
  }
  // ?chat=<id>: the voice assistant pulled up this saved chat.
  const [params] = useSearchParams()
  const askedChat = params.get("chat")
  const openedFromLink = useRef<string | null>(null)
  useEffect(() => {
    if (!askedChat || openedFromLink.current === askedChat) return
    openedFromLink.current = askedChat
    void openChat({ id: askedChat } as AgentChatSummary)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedChat])
  // The same list in the side panel (collapses it) and in the phone sheet (closes it).
  const newChat = () => {
    chat.reset()
    composer.current?.focus()
  }
  // The same sidebar on wide screens (collapses to an icon rail) and in the phone sheet (closes).
  const historyProps = {
    activeId: activeChat,
    version: historyVersion,
    onOpen: (c: AgentChatSummary) => void openChat(c),
    onDeleted: (id: string) => {
      if (id === activeChat) chat.reset()
    },
    onNewChat: () => {
      newChat()
      setHistoryOpen(false)
    },
  }

  const composer = useRef<ComposerHandle>(null)
  const { send } = chat
  const pick = useCallback(
    (s: Suggestion) => {
      send(text(s.label), s.query)
      composer.current?.focus()
    },
    [send, text],
  )

  // Voice mode: speak, the question goes when you pause, the answer is read aloud, then it listens
  // again. Ctrl+Space (the voice orb's shortcut) turns it on here, and so does arriving from the orb.
  const [voice, setVoice] = useState<VoiceState>("off")
  const voiceRef = useRef<VoiceState>("off")
  const moveVoice = useCallback((next: VoiceState) => {
    voiceRef.current = next
    setVoice(next)
  }, [])
  const playback = usePlayback()
  const { play, stop: stopPlayback, unlock } = playback
  const voiceSince = useRef(0) // answers older than this are not read aloud
  const endVoice = useCallback(() => {
    moveVoice("off")
    composer.current?.stopVoice()
    stopPlayback()
  }, [moveVoice, stopPlayback])
  const startVoice = useCallback(() => {
    unlock() // inside the key press, so the answers are allowed to play
    voiceSince.current = Date.now()
    moveVoice("listening")
    composer.current?.startVoice()
  }, [moveVoice, unlock])
  useEffect(() => claimShortcut(() => (voiceRef.current === "off" ? startVoice() : endVoice())), [startVoice, endVoice])
  useEffect(() => () => stopPlayback(), [stopPlayback])
  const voiceSend = useCallback(
    (question: string) => {
      if (chat.pending) {
        composer.current?.startVoice() // still answering the last one: keep listening
        return
      }
      if (voiceRef.current !== "off") moveVoice("thinking")
      send(question)
    },
    [chat.pending, moveVoice, send],
  )
  // Esc ends voice mode, as it closes the voice orb.
  useEffect(() => {
    if (voice === "off") return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && endVoice()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [voice, endVoice])
  // The microphone closed by itself (a long silence) or was stopped: voice mode ends,
  // unless it closed because the question was just sent.
  const onVoiceEnd = useCallback(() => {
    if (voiceRef.current === "listening") endVoice()
  }, [endVoice])

  // "Put up Lakshmi's appointment details": after a moment to read the reply, go to the calendar at it.
  // Only for replies made now, not ones restored from earlier in the session.
  const navigate = useNavigate()
  const latest = chat.messages.at(-1)
  const handledOpen = useRef<string | null>(null)
  useEffect(() => {
    if (latest?.role !== "assistant" || !latest.reply.open || latest.at < chat.openedAt || handledOpen.current === latest.id) return
    handledOpen.current = latest.id
    const { appointmentId, date } = latest.reply.open
    const timer = window.setTimeout(() => openCalendar(navigate, { appointmentId, date }), 900)
    return () => window.clearTimeout(timer)
  }, [latest, chat.openedAt, navigate])

  const value = useMemo<AssistantContextValue>(
    () => ({ data, openAppointment: setOpenId, ask: send, pending: chat.pending }),
    [data, send, chat.pending],
  )

  // Keep the newest message in view.
  const end = useRef<HTMLDivElement>(null)
  const count = chat.messages.length
  useEffect(() => {
    if (count === 0 && !chat.pending) return // the welcome screen starts at the top
    end.current?.scrollIntoView({ block: "end", behavior: reduced ? "auto" : "smooth" })
  }, [count, chat.pending, reduced])

  // Only a failed answer is a toast (with Try again); the wait shows in the chat itself.
  const { retry } = chat
  const wasPending = useRef(false)
  useEffect(() => {
    const finished = wasPending.current && !chat.pending
    wasPending.current = chat.pending
    if (!finished || latest?.role !== "error") return
    toast.error(t("assistant.error"), {
      action: { label: t("assistant.retry"), onClick: (shown) => { toast.dismiss(shown.id); retry(latest.id) } },
    })
  }, [chat.pending, latest, retry, t])

  // Voice mode: read the answer aloud in the interface language, then listen for the next question.
  useEffect(() => {
    if (voice !== "thinking" || chat.pending || !latest || latest.role === "user" || latest.at < voiceSince.current) return
    let cancelled = false
    const listenAgain = () => {
      if (cancelled || voiceRef.current === "off") return
      moveVoice("listening")
      composer.current?.startVoice()
    }
    if (latest.role !== "assistant") {
      listenAgain() // a failed answer shows its toast; ask again
      return
    }
    const said = spokenText(latest.reply, text)
    const language = getLanguage(i18n.language).voice ? i18n.language : "en"
    moveVoice("speaking")
    ;(async () => {
      try {
        if (said) await play(await speak(said, language))
      } catch {
        // The answer is on screen; carry on listening.
      }
      listenAgain()
    })()
    return () => {
      cancelled = true
    }
  }, [voice, chat.pending, latest, text, i18n.language, play, moveVoice])

  const lastAssistant = chat.messages.findLastIndex((m) => m.role === "assistant")
  const empty = count === 0 && !chat.pending

  return (
    <AssistantContext.Provider value={value}>
      {/* Relative: on narrow screens the history sheet opens inside this section, not over the whole page. */}
      <div ref={setSection} className="relative flex h-full min-h-0">
      {/* Chat sidebar: collapses to an icon rail on wide screens; a sheet on narrow ones. */}
      <ChatHistorySidebar {...historyProps} collapsed={historyHidden} onCollapsedChange={setHistoryCollapsed} className="hidden bg-sidebar transition-[width,background-color] data-[sidebar-collapsed=true]:bg-transparent lg:flex" />
      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent
          side="left"
          container={section}
          showCloseButton={false}
          overlayClassName="absolute"
          className="absolute bg-sidebar p-0 data-[side=left]:w-[200px]"
        >
          <SheetTitle className="sr-only">{t("assistant.history.title")}</SheetTitle>
          <ChatHistorySidebar {...historyProps} width={200} onClose={() => setHistoryOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        {/* Phones, after the Claude app: history on the left, the title in the middle, new chat on the right. */}
        <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2 max-md:px-2 max-md:pt-2 max-md:pb-0">
          {/* The panel icon "opens" (arrow out) on hover or press. */}
          <Button
            variant="ghost"
            size="icon"
            className="group/history md:hidden [&_svg:not([class*='size-'])]:size-5"
            onClick={() => setHistoryOpen(true)}
            aria-label={t("assistant.history.title")}
            title={t("assistant.history.title")}
          >
            <PanelLeft className="rtl:-scale-x-100 group-hover/history:hidden group-active/history:hidden" />
            <PanelLeftOpen className="hidden rtl:-scale-x-100 group-hover/history:block group-active/history:block" />
          </Button>
          <h1 className="text-base font-semibold max-md:truncate max-md:text-[15px]">{t("assistant.title")}</h1>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="xs" className="max-md:hidden lg:hidden" onClick={() => setHistoryOpen(true)}>
              <PanelLeft className="rtl:-scale-x-100" />
              {t("assistant.history.title")}
            </Button>
            <Button
              variant="outline"
              size="xs"
              className={historyHidden ? "max-md:hidden" : "max-md:hidden lg:hidden"}
              disabled={count === 0}
              onClick={newChat}
            >
              <SquarePen />
              {t("assistant.newChat")}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden [&_svg:not([class*='size-'])]:size-5"
              disabled={count === 0}
              onClick={newChat}
              aria-label={t("assistant.newChat")}
              title={t("assistant.newChat")}
            >
              <SquarePen />
            </Button>
          </div>
        </div>

        <div
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label={t("assistant.conversation")}
          className="min-h-0 flex-1 overflow-y-auto px-4"
        >
          {/* At least full height, so the phone welcome screen can sit at the bottom, just above the composer. */}
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 py-2">
            {empty && <EmptyState starters={starters} onPick={pick} />}
            {chat.messages.map((m, i) => {
              const animate = m.at >= chat.openedAt
              if (m.role === "user") return <UserMessage key={m.id} text={m.text} at={m.at} animate={animate} />
              if (m.role === "error") return null // shown as a toast with Try again
              return (
                <AssistantMessage
                  key={m.id}
                  reply={m.reply}
                  at={m.at}
                  animate={animate}
                  latest={i === lastAssistant && i === count - 1}
                  pending={chat.pending}
                  onPick={pick}
                />
              )
            })}
            {chat.pending && <ThinkingMessage />}
            <div ref={end} />
          </div>
        </div>

        <div className="px-4 pt-1 pb-3">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-1">
            {voice !== "off" && (
              <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground" aria-live="polite">
                <span className="inline-flex items-center gap-1.5">
                  <AudioLines className={voice === "listening" || voice === "speaking" ? "size-3.5 animate-pulse text-primary" : "size-3.5"} aria-hidden="true" />
                  {t(`assistant.voiceMode.${voice}`)}
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={endVoice}>
                  <X />
                  {t("assistant.voiceMode.end")}
                </Button>
              </div>
            )}
            <ChatComposer
              ref={composer}
              onSend={voice === "off" ? send : voiceSend}
              onStop={() => {
                chat.stop()
                if (voiceRef.current !== "off") endVoice()
              }}
              pending={chat.pending}
              autoFocus={FINE_POINTER}
              autoSend={voice !== "off"}
              onVoiceEnd={onVoiceEnd}
            />
          </div>
        </div>
      </div>
      </div>

      <AppointmentDialog appointment={open} onOpenChange={(next) => !next && setOpenId(null)} />
    </AssistantContext.Provider>
  )
}
