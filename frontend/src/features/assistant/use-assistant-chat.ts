import { useCallback, useEffect, useRef, useState } from "react"

import { useAuth } from "@/auth/auth-provider"

import {
  EMPTY_CONTEXT,
  type AssistantEngine,
  type AssistantReply,
  type ChatMessage,
  type ConversationContext,
} from "@/features/assistant/types"

/**
 * Per tab and per account: the conversation survives moving between pages, not closing the
 * tab, and another doctor signing in on this tab never sees it.
 */
const STORAGE_KEY = "samvad.assistant.chat"
const storageKey = (userId: string | undefined) => `${STORAGE_KEY}.${userId ?? "signed-out"}`

interface ChatState {
  messages: ChatMessage[]
  context: ConversationContext
}

const EMPTY_STATE: ChatState = { messages: [], context: EMPTY_CONTEXT }

function restore(userId: string | undefined): ChatState {
  try {
    sessionStorage.removeItem(STORAGE_KEY) // the old entry shared by every account in this tab
    const saved = JSON.parse(sessionStorage.getItem(storageKey(userId)) ?? "null") as Partial<ChatState> | null
    if (saved && Array.isArray(saved.messages) && saved.context && typeof saved.context === "object") {
      return { messages: saved.messages, context: { ...EMPTY_CONTEXT, ...saved.context } }
    }
  } catch {
    // Unreadable or from an older shape: start a new conversation.
  }
  return EMPTY_STATE
}

const newId = () => crypto.randomUUID()

const STOPPED_REPLY: AssistantReply = { text: [{ key: "stopped" }], blocks: [], suggestions: [] }

/**
 * A multi-turn conversation with an `AssistantEngine`: the messages, the
 * context the engine carries between turns, and one question in flight at a time.
 */
export function useAssistantChat(engine: AssistantEngine) {
  const userId = useAuth().user?.id
  const [owner] = useState(userId) // the account this conversation was restored for
  const [state, setState] = useState(() => restore(owner))
  const [pending, setPending] = useState(false)
  // Messages older than this were restored, so they appear without animating again.
  const [openedAt] = useState(() => Date.now())
  const context = useRef(state.context)
  const inFlight = useRef<AbortController | null>(null)

  useEffect(() => {
    try {
      if (userId === owner) sessionStorage.setItem(storageKey(owner), JSON.stringify(state))
    } catch {
      // Storage full or blocked: the chat still works for this visit.
    }
  }, [state, userId, owner])

  useEffect(() => () => inFlight.current?.abort(), [])

  const append = (message: ChatMessage, next?: ConversationContext) =>
    setState((s) => ({ messages: [...s.messages, message], context: next ?? s.context }))

  const ask = useCallback(
    async (query: string) => {
      const controller = new AbortController()
      inFlight.current = controller
      setPending(true)
      try {
        const res = await engine.respond({ query, context: context.current }, controller.signal)
        context.current = res.context
        append({ id: newId(), role: "assistant", reply: res.reply, at: Date.now() }, res.context)
      } catch {
        if (inFlight.current !== controller) return // the chat was reset meanwhile
        if (controller.signal.aborted) append({ id: newId(), role: "assistant", reply: STOPPED_REPLY, at: Date.now() })
        else append({ id: newId(), role: "error", query, at: Date.now() })
      } finally {
        if (inFlight.current === controller) inFlight.current = null
        setPending(false)
      }
    },
    [engine],
  )

  /** Sends `text` as the doctor's message; `query` is what the engine reads (a suggestion's canonical wording). */
  const send = useCallback(
    (text: string, query: string = text) => {
      const shown = text.trim()
      if (!shown || inFlight.current) return
      append({ id: newId(), role: "user", text: shown, at: Date.now() })
      void ask(query.trim())
    },
    [ask],
  )

  const retry = useCallback(
    (errorId: string) => {
      const failed = state.messages.find((m) => m.id === errorId)
      if (!failed || failed.role !== "error" || inFlight.current) return
      setState((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== errorId) }))
      void ask(failed.query)
    },
    [ask, state.messages],
  )

  const stop = useCallback(() => inFlight.current?.abort(), [])

  const reset = useCallback(() => {
    inFlight.current?.abort()
    inFlight.current = null
    context.current = EMPTY_CONTEXT
    setState(EMPTY_STATE)
  }, [])

  /** Show a saved conversation and continue it (its context, e.g. the backend chat id, comes with it). */
  const load = useCallback((messages: ChatMessage[], next: ConversationContext) => {
    inFlight.current?.abort()
    inFlight.current = null
    context.current = next
    setState({ messages, context: next })
  }, [])

  return { messages: state.messages, context: state.context, pending, openedAt, send, retry, stop, reset, load }
}
