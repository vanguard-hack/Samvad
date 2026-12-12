import { ChevronLeft, EllipsisVertical, ExternalLink, FileDown, MessagesSquare, Trash2, UserRound } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, useSearchParams } from "react-router"

import { LogoMark } from "@/components/brand/logo"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"
import {
  deleteSession,
  downloadConversationPdf,
  listMessages,
  listSessions,
  LOG_EVENT,
  type AssistantMessage,
  type AssistantSession,
} from "@/features/assistant/conversations-api"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"
import { SkeletonChat, SkeletonList } from "@/components/loading-skeletons"
import { useVoiceShortcutLabel } from "@/features/settings/speech-settings"
import { useIsMobile } from "@/hooks/use-mobile"

/** Read when the list arrives (the hook can still be settling then). */
const phoneNow = () => window.matchMedia("(max-width: 767px)").matches

/**
 * Every voice conversation as a chat: assistant sessions and New patient voice
 * intakes (saved with the patient, only when they consented). Shown: sessions on the left (newest first),
 * the selected conversation on the right. A session runs from opening the
 * assistant (Ctrl+Space) to closing it. Updates live while a session is going.
 *
 * Phones: one thing at a time, edge to edge. The list of conversations under a big title; tapping
 * one opens it full page, with a back arrow to the list.
 */
export function ConversationsPage() {
  const { t, i18n } = useTranslation()
  const shortcut = useVoiceShortcutLabel()
  const lang = i18n.language
  const [sessions, setSessions] = useState<AssistantSession[]>([])
  // ?open=<id>: the voice assistant pulled this conversation up.
  const [params] = useSearchParams()
  const asked = params.get("open")
  const [selected, setSelected] = useState<string | null>(asked)
  const [lastAsked, setLastAsked] = useState(asked)
  if (asked !== lastAsked) {
    setLastAsked(asked)
    if (asked) setSelected(asked)
  }
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingChat, setLoadingChat] = useState(false)
  const [error, setError] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)
  const isMobile = useIsMobile()
  const [toDelete, setToDelete] = useState<AssistantSession | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Export: built by the backend and downloaded; shown as a toast while it runs.
  const exportPdf = async (s: AssistantSession) => {
    const id = toast.loading(t("conversations.exporting"))
    try {
      await downloadConversationPdf(s.id)
      toast.update(id, { status: "success", title: t("conversations.exported"), duration: 4000 })
    } catch (err) {
      toast.update(id, { status: "error", title: t("conversations.exportError", { message: (err as Error).message }), duration: 7000 })
    }
  }

  const confirmDelete = async () => {
    if (!toDelete) return
    setDeleting(true)
    try {
      await deleteSession(toDelete.id)
      const gone = toDelete.id
      setSessions((list) => list.filter((x) => x.id !== gone))
      if (selected === gone) setSelected(null)
      setToDelete(null)
      toast.success(t("conversations.deleted"))
    } catch (err) {
      toast.error(t("conversations.deleteError", { message: (err as Error).message }))
    } finally {
      setDeleting(false)
    }
  }

  const loadSessions = useCallback(async () => {
    try {
      const list = await listSessions()
      setSessions(list)
      // Wide screens open the newest one beside the list; phones wait for a tap.
      setSelected((cur) => cur ?? (phoneNow() ? null : (list[0]?.id ?? null)))
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadChat = useCallback(async (id: string) => {
    try {
      setMessages(await listMessages(id))
    } catch {
      setError(true)
    } finally {
      setLoadingChat(false)
    }
  }, [])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  useEffect(() => {
    if (!selected) return
    setMessages([]) // never show the previous conversation while this one loads
    setLoadingChat(true)
    void loadChat(selected)
  }, [selected, loadChat])

  // A session in progress: refresh as each turn is saved.
  useEffect(() => {
    const onLog = (e: Event) => {
      void loadSessions()
      const id = (e as CustomEvent<{ sessionId: string }>).detail?.sessionId
      if (id && id === selected) void loadChat(id)
    }
    window.addEventListener(LOG_EVENT, onLog)
    return () => window.removeEventListener(LOG_EVENT, onLog)
  }, [selected, loadSessions, loadChat])

  // Conversations are read here, not played (recordings stay on the patient's record).
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" })
  }, [messages])

  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" })
  const current = sessions.find((s) => s.id === selected)
  // Phones show the list or the open conversation, never both.
  const showList = !isMobile || !current
  const showChat = !isMobile || !!current

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4 max-md:gap-2 max-md:px-0 max-md:pb-0">
      <h1 className={cn("text-base font-semibold max-md:px-4 max-md:pt-2 max-md:text-3xl max-md:font-bold", !showList && "sr-only")}>
        {t("conversations.title")}
      </h1>

      {error && (
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive max-md:px-4">
          {t("conversations.loadError")}
          <Button variant="outline" size="xs" onClick={() => void loadSessions()}>
            {t("patients.retry")}
          </Button>
        </p>
      )}

      {loading ? (
        <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[16rem_1fr]">
          <SkeletonList rows={6} className="rounded-lg border bg-background p-3 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:px-4" />
          <SkeletonChat className="rounded-lg border bg-background p-4 max-md:hidden" />
        </div>
      ) : sessions.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-sm text-muted-foreground max-md:text-base">
          <MessagesSquare className="size-8" aria-hidden="true" />
          <p>{isMobile ? t("conversations.emptyTouch") : t("conversations.empty", { shortcut })}</p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[16rem_1fr]">
          {/* Sessions (phones: the whole page, rows divided by hairlines, no box) */}
          {showList && (
          <nav
            aria-label={t("conversations.sessions")}
            className="flex min-h-0 flex-col overflow-y-auto rounded-lg border bg-background p-1 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:p-0"
          >
            {sessions.map((s) => (
              // Each row: the conversation, and a ⋮ menu (export as PDF, delete) at its end.
              <div key={s.id} className="relative max-md:border-b">
              <button
                type="button"
                onClick={() => setSelected(s.id)}
                aria-current={s.id === selected ? "true" : undefined}
                className={cn(
                  "flex w-full flex-col items-start gap-0.5 rounded-md py-2 ps-2.5 pe-9 text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-md:gap-1 max-md:rounded-none max-md:py-3.5 max-md:ps-4 max-md:pe-12",
                  s.id === selected && !isMobile ? "bg-muted" : "hover:bg-muted/60 active:bg-muted/60",
                )}
              >
                <span className="flex w-full items-center gap-1.5">
                  <span className="line-clamp-1 text-xs font-medium max-md:text-[17px] max-md:font-semibold">{s.title || t("conversations.untitled")}</span>
                </span>
                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground max-md:text-sm">
                  {when(s.started_at)} · {t("conversations.messages", { count: s.message_count })}
                </span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="absolute end-1 top-1/2 -translate-y-1/2 text-muted-foreground max-md:end-2 max-md:size-10 max-md:[&_svg:not([class*='size-'])]:size-5"
                    />
                  }
                  aria-label={t("conversations.options", { title: s.title || t("conversations.untitled") })}
                >
                  <EllipsisVertical />
                </DropdownMenuTrigger>
                {/* As wide as its two items, no empty space after them. */}
                <DropdownMenuContent align="end" className="w-auto">
                  <DropdownMenuItem onClick={() => void exportPdf(s)} className="pe-2.5 max-md:py-2 max-md:text-base">
                    <FileDown />
                    {t("conversations.exportPdf")}
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => setToDelete(s)} className="pe-2.5 max-md:py-2 max-md:text-base">
                    <Trash2 />
                    {t("conversations.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              </div>
            ))}
          </nav>
          )}

          {/* Chat (phones: the whole page, no box, with a way back to the list) */}
          {showChat && (
          <section
            aria-label={t("conversations.chat")}
            className="flex min-h-0 flex-col rounded-lg border bg-background max-md:rounded-none max-md:border-0 max-md:bg-transparent"
          >
            {current && (
              <header className="border-b px-4 py-2.5 max-md:flex max-md:items-start max-md:gap-1 max-md:ps-1.5 max-md:pt-0 max-md:pb-3">
                {isMobile && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0 [&_svg:not([class*='size-'])]:size-6"
                    onClick={() => setSelected(null)}
                    aria-label={t("conversations.backToList")}
                    title={t("conversations.backToList")}
                  >
                    <ChevronLeft className="rtl:-scale-x-100" />
                  </Button>
                )}
                <div className="min-w-0 flex-1 max-md:pt-1">
                <p className="flex items-center gap-2 text-sm font-medium max-md:text-xl max-md:font-semibold">
                  <span className="line-clamp-1">{current.title || t("conversations.untitled")}</span>
                  {current.kind === "intake" && current.patient_id && (
                    // Phones: just the external-link icon (the name stays for screen readers).
                    <Button
                      variant="link"
                      size="xs"
                      className="ms-auto h-auto shrink-0 p-0 max-md:size-9 max-md:justify-center max-md:text-foreground max-md:[&_svg]:size-5"
                      title={t("conversations.openPatient")}
                      render={<Link to={`/patients/${current.patient_id}`} />}
                    >
                      <ExternalLink className="md:hidden" aria-hidden="true" />
                      <span className="max-md:sr-only">{t("conversations.openPatient")}</span>
                    </Button>
                  )}
                </p>
                <p className="text-[11px] text-muted-foreground max-md:text-sm">
                  {when(current.started_at)}
                  {current.ended_at ? ` – ${time(current.ended_at)}` : ""}
                </p>
                </div>
              </header>
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
              {loadingChat && messages.length === 0 ? (
                <SkeletonChat />
              ) : (
                messages.map((m) => {
                  const mine = m.role === "user"
                  const intake = current?.kind === "intake"
                  const l = m.language ? getLanguage(m.language) : null
                  return (
                    <div key={m.id} className={cn("flex items-end gap-2", mine && "flex-row-reverse")}>
                      <span
                        className={cn(
                          "flex size-6 shrink-0 items-center justify-center rounded-full",
                          mine ? "bg-primary/10 text-primary" : "bg-muted",
                        )}
                        aria-hidden="true"
                      >
                        {mine ? <UserRound className="size-3.5" /> : <LogoMark className="size-3.5" />}
                      </span>
                      <div className={cn("flex max-w-[75%] flex-col gap-0.5 max-md:max-w-[85%]", mine ? "items-end" : "items-start")}>
                        <div
                          lang={m.language ?? undefined}
                          dir={l?.dir}
                          className={cn(
                            "rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap max-md:px-3.5 max-md:py-2.5 max-md:text-base",
                            mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted",
                          )}
                        >
                          {m.text}
                        </div>
                        <span className="text-[10px] text-muted-foreground max-md:text-xs">
                          {mine ? (intake ? t("conversations.patient") : t("conversations.you")) : "Samvad"} · {time(m.created_at)}
                          {l && l.code !== "en" ? ` · ${l.englishName}` : ""}
                          {m.interrupted ? ` · ${t("conversations.interrupted")}` : ""}
                        </span>
                      </div>
                    </div>
                  )
                })
              )}
              <div ref={bottom} />
            </div>
          </section>
          )}
        </div>
      )}

      <Dialog open={toDelete !== null} onOpenChange={(open) => !open && !deleting && setToDelete(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("conversations.deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("conversations.deleteBody", { title: toDelete?.title || t("conversations.untitled") })}
              {toDelete?.kind === "intake" && ` ${t("conversations.deleteIntakeNote")}`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setToDelete(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()} autoFocus>
              {deleting ? <Spinner size={null} className="text-current" /> : <Trash2 />}
              {t("conversations.deleteAction")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
