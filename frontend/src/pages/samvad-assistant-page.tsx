import { useReducedMotion } from "motion/react"
import { History, PanelLeftOpen, SquarePen } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router"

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
import { EMPTY_CONTEXT, type ScheduleData, type Suggestion } from "@/features/assistant/types"
import { useAssistantChat } from "@/features/assistant/use-assistant-chat"
import { useMessageText } from "@/features/assistant/use-message-text"
import { cn } from "@/lib/utils"
import { AppointmentDialog } from "@/features/consultations/appointment-dialog"
import { openCalendar } from "@/features/consultations/calendar-focus"
import { toast } from "@/lib/toast"

/** Focus the composer on arrival with a mouse or pen, not on touch screens where it would pop the keyboard. */
const FINE_POINTER = typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches

/** Whether the history panel is hidden on wide screens (remembered on this device). */
const HISTORY_HIDDEN_KEY = "samvad.assistant.historyHidden"

function readHistoryHidden() {
  try {
    return localStorage.getItem(HISTORY_HIDDEN_KEY) === "1"
  } catch {
    return false // storage blocked: start with the panel shown
  }
}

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
  // Four starters keep the welcome screen on one page without scrolling.
  const starters = useMemo(() => engine.starters().slice(0, 4), [engine])

  const [openId, setOpenId] = useState<string | null>(null)
  const open = appointments.find((a) => a.id === openId) ?? null

  // History: open a saved chat (its messages, cards and context) or start over.
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyHidden, setHistoryHidden] = useState(readHistoryHidden)
  const toggleHistory = () => {
    const hidden = !historyHidden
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
  // The same list in the side panel (collapses it) and in the phone sheet (closes it).
  const history = (onHide: () => void) => (
    <ChatHistorySidebar
      activeId={activeChat}
      version={historyVersion}
      onOpen={(c) => void openChat(c)}
      onDeleted={(id) => {
        if (id === activeChat) chat.reset()
      }}
      onHide={onHide}
      className="h-full"
    />
  )

  const composer = useRef<ComposerHandle>(null)
  const { send } = chat
  const pick = useCallback(
    (s: Suggestion) => {
      send(text(s.label), s.query)
      composer.current?.focus()
    },
    [send, text],
  )

  // Ctrl+Space on this page dictates into the prompt bar instead of opening the floating assistant.
  useEffect(() => claimShortcut(() => composer.current?.toggleVoice()), [])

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

  const lastAssistant = chat.messages.findLastIndex((m) => m.role === "assistant")
  const empty = count === 0 && !chat.pending

  return (
    <AssistantContext.Provider value={value}>
      <div className="flex h-full min-h-0">
      {/* Chat history: a retractable side panel on wide screens, a sheet on narrow ones. */}
      <div
        id="assistant-history"
        inert={historyHidden}
        className={cn(
          "hidden shrink-0 overflow-hidden transition-[width] duration-300 ease-out motion-reduce:transition-none lg:block",
          historyHidden ? "w-0" : "w-64 border-e",
        )}
      >
        {/* Fixed width, so the list slides away instead of reflowing. */}
        <div className="flex h-full w-64 flex-col">{history(toggleHistory)}</div>
      </div>
      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetTitle className="sr-only">{t("assistant.history.title")}</SheetTitle>
          {history(() => setHistoryOpen(false))}
        </SheetContent>
      </Sheet>
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-2">
          <div className="flex items-center gap-2">
          {/* Expands the collapsed history panel; the panel's own button collapses it. */}
          {historyHidden && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="hidden lg:inline-flex"
              onClick={toggleHistory}
              aria-expanded={false}
              aria-controls="assistant-history"
              aria-label={t("assistant.history.show")}
              title={t("assistant.history.show")}
            >
              <PanelLeftOpen className="rtl:-scale-x-100" />
            </Button>
          )}
          <h1 className="text-base font-semibold">{t("assistant.title")}</h1>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="xs" className="lg:hidden" onClick={() => setHistoryOpen(true)}>
              <History />
              {t("assistant.history.title")}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={count === 0}
              onClick={() => {
                chat.reset()
                composer.current?.focus()
              }}
            >
              <SquarePen />
              {t("assistant.newChat")}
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
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 py-2">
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
            <ChatComposer
              ref={composer}
              onSend={send}
              onStop={chat.stop}
              pending={chat.pending}
              autoFocus={FINE_POINTER}
            />
          </div>
        </div>
      </div>
      </div>

      <AppointmentDialog appointment={open} onOpenChange={(next) => !next && setOpenId(null)} />
    </AssistantContext.Provider>
  )
}
