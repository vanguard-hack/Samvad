import type { SampleAppointment } from "@/data/appointments"
import type { AnswerBlock, ChatMessage } from "@/features/assistant/types"
import { api } from "@/lib/api"

/** GET /api/samvad-agent/chats (backend/app/schemas/samvad_agent.py: AgentChatsOut). */
export interface AgentChatSummary {
  id: string
  title: string
  started_at: string
  last_message_at: string
  message_count: number
}

interface AgentChatsOut {
  chats: AgentChatSummary[]
  next_before: string | null
}

interface AgentChatMessage {
  id: number
  role: "user" | "assistant"
  text: string
  created_at: string
  paragraphs: string[]
  /** Empty for chats saved before answers were formatted. */
  blocks?: AnswerBlock[]
  appointment_ids: string[]
  appointments: SampleAppointment[]
  suggestions: string[]
}

export interface AgentChat extends AgentChatSummary {
  messages: AgentChatMessage[]
}

/** The signed-in user's saved chats, most recently active first; `before` pages to older ones. */
export async function listChats(before?: string | null, signal?: AbortSignal): Promise<AgentChatsOut> {
  const params = new URLSearchParams({ limit: "30" })
  if (before) params.set("before", before)
  const res = await api(`/samvad-agent/chats?${params}`, { signal })
  return (await res.json()) as AgentChatsOut
}

export async function getChat(id: string, signal?: AbortSignal): Promise<AgentChat> {
  const res = await api(`/samvad-agent/chats/${encodeURIComponent(id)}`, { signal })
  return (await res.json()) as AgentChat
}

export async function deleteChat(id: string): Promise<void> {
  await api(`/samvad-agent/chats/${encodeURIComponent(id)}`, { method: "DELETE" })
}

/** A saved chat as the chat view shows it, plus the appointments its cards need. */
export function toChatMessages(chat: AgentChat): { messages: ChatMessage[]; appointments: SampleAppointment[] } {
  const appointments = chat.messages.flatMap((m) => m.appointments)
  const messages = chat.messages.map((m): ChatMessage => {
    const at = Date.parse(m.created_at)
    if (m.role === "user") return { id: `saved-${m.id}`, role: "user", text: m.text, at }
    return {
      id: `saved-${m.id}`,
      role: "assistant",
      at,
      reply: {
        content: m.blocks?.length ? m.blocks : undefined,
        text: (m.paragraphs.length ? m.paragraphs : [m.text]).map((plain) => ({ plain })),
        blocks: m.appointment_ids.length ? [{ type: "appointments", ids: m.appointment_ids }] : [],
        suggestions: m.suggestions.map((q) => ({ label: { plain: q }, query: q })),
      },
    }
  })
  return { messages, appointments }
}
