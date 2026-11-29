import { Loader2, MessageSquare, PanelLeftClose, Trash2 } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { daysAgo } from "@/data/sample"
import { deleteChat, listChats, type AgentChatSummary } from "@/features/assistant/agent-history-api"
import { formatClock, formatWeekdayDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { SkeletonList } from "@/components/loading-skeletons"

type Props = {
  /** The chat on screen, highlighted in the list. */
  activeId: string | null
  /** Bump to reload the list (after an answer is saved, a chat is deleted…). */
  version: number
  onOpen: (chat: AgentChatSummary) => void
  /** A chat was deleted (the page starts a new chat if it was the open one). */
  onDeleted: (id: string) => void
  /** Collapses the panel (a button beside the title); the page shows a button to expand it again. */
  onHide?: () => void
  className?: string
}

const pad = (n: number) => String(n).padStart(2, "0")
const localDate = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const localTime = (iso: string) => {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The Samvad Assistant's saved chats, grouped by day (most recent first), scrollable and paged. */
export function ChatHistorySidebar({ activeId, version, onOpen, onDeleted, onHide, className }: Props) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [chats, setChats] = useState<AgentChatSummary[]>([])
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // The chat waiting for the doctor to confirm its deletion, and that request's state.
  const [toDelete, setToDelete] = useState<AgentChatSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const load = useCallback(async (before: string | null, signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const page = await listChats(before, signal)
      setChats((list) => (before ? [...list, ...page.chats] : page.chats))
      setNextBefore(page.next_before)
    } catch (err) {
      if (!signal?.aborted) setError((err as Error).message)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  // The first page, again whenever the page signals a change.
  useEffect(() => {
    const controller = new AbortController()
    listChats(null, controller.signal)
      .then((page) => {
        setChats(page.chats)
        setNextBefore(page.next_before)
        setError(null)
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [version])

  // Day groups, in the order the chats come (most recently active first).
  const groups = useMemo(() => {
    const today = daysAgo(0)
    const yesterday = daysAgo(1)
    const byDay = new Map<string, AgentChatSummary[]>()
    for (const chat of chats) {
      const day = localDate(chat.last_message_at)
      byDay.set(day, [...(byDay.get(day) ?? []), chat])
    }
    return [...byDay.entries()].map(([day, items]) => ({
      day,
      label: day === today ? t("assistant.history.today") : day === yesterday ? t("assistant.history.yesterday") : formatWeekdayDate(day, lang),
      items,
    }))
  }, [chats, lang, t])

  const askDelete = (chat: AgentChatSummary) => {
    setDeleteError(null)
    setToDelete(chat)
  }

  const confirmDelete = async () => {
    if (!toDelete) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteChat(toDelete.id)
      setChats((list) => list.filter((c) => c.id !== toDelete.id))
      onDeleted(toDelete.id)
      setToDelete(null)
    } catch (err) {
      setDeleteError((err as Error).message) // keep the dialog open, with the reason
    } finally {
      setDeleting(false)
    }
  }

  return (
    <aside aria-label={t("assistant.history.title")} className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex h-12 items-center justify-between gap-1.5 ps-4 pe-2 text-xs font-medium text-muted-foreground">
        {t("assistant.history.title")}
        {onHide && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onHide}
            aria-label={t("assistant.history.hide")}
            title={t("assistant.history.hide")}
          >
            <PanelLeftClose className="rtl:-scale-x-100" />
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {error && (
          <p role="alert" className="mx-1 mb-2 rounded-sm bg-danger-soft px-2 py-1.5 text-xs text-danger">
            {t("assistant.history.error", { message: error })}
          </p>
        )}
        {loading && chats.length === 0 && <SkeletonList rows={6} className="px-2 py-2" />}
        {!loading && !error && chats.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">{t("assistant.history.empty")}</p>
        )}

        {groups.map((group) => (
          <section key={group.day} className="mb-2">
            <h3 className="sticky top-0 z-[1] bg-background px-2 py-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {group.label}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {group.items.map((chat) => (
                <li key={chat.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onOpen(chat)}
                    aria-current={chat.id === activeId ? "true" : undefined}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-md px-2 py-1.5 pe-8 text-start text-sm transition-colors hover:bg-muted",
                      chat.id === activeId && "bg-muted font-medium",
                    )}
                  >
                    <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{chat.title}</span>
                      <span className="block text-[11px] text-muted-foreground tabular-nums">
                        {formatClock(localTime(chat.last_message_at), lang)} · {t("assistant.history.messages", { count: chat.message_count })}
                      </span>
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute end-1 top-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => askDelete(chat)}
                    aria-label={t("assistant.history.delete", { title: chat.title })}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {nextBefore && (
          <Button variant="ghost" size="sm" className="w-full" disabled={loading} onClick={() => void load(nextBefore)}>
            {loading ? <Loader2 className="animate-spin" /> : t("assistant.history.more")}
          </Button>
        )}
      </div>

      <Dialog open={toDelete !== null} onOpenChange={(open) => !open && !deleting && setToDelete(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("assistant.history.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("assistant.history.deleteBody", { title: toDelete?.title ?? "" })}</DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="rounded-sm bg-danger-soft px-3 py-2 text-sm text-danger">
              {t("assistant.history.deleteError", { message: deleteError })}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setToDelete(null)}>
              {t("assistant.history.cancel")}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()} autoFocus>
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {t("assistant.history.deleteAction")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
