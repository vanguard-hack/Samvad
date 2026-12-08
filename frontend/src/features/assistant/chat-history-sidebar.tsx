// The Assistant's chat sidebar, after the user's "Sidebar nav" design: a top row (the Assistant,
// and a collapse control), a "New chat" row, a "Chats" heading whose search field grows out from
// the search button, the saved chats, and a footer button. It collapses to a 52px rail that keeps
// the icons in place. Samvad changes: no workspace switcher, Home or Invite users rows; Lucide
// icons; the footer button loads older chats; each chat can be deleted (trash on hover).
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Search, SquarePen, Trash2, X } from "lucide-react"
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { SkeletonList } from "@/components/loading-skeletons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { deleteChat, listChats, type AgentChatSummary } from "@/features/assistant/agent-history-api"
import { DoctorIcon } from "@/features/assistant/doctor-icon"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

const SIDEBAR_MOTION = { expandedWidth: 224, collapsedWidth: 52, duration: 280, copyDuration: 180, copyOffset: 8, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
// Chat search: the field grows right → left from the search button in 180ms, then takes focus.
const CHAT_SEARCH_MOTION = { duration: 180, closedWidth: 28, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }

/** One highlight that glides to whichever row the pointer is over (stands in for the design's GlideMenu). */
function GlideGroup({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [spot, setSpot] = useState<{ top: number; height: number } | null>(null)
  return (
    <div
      ref={box}
      className="group/glide relative flex flex-col gap-px"
      onPointerMove={(e) => {
        const row = (e.target as Element).closest<HTMLElement>("[data-row]")
        if (!row || !box.current?.contains(row)) return
        setSpot({ top: row.offsetTop, height: row.offsetHeight })
      }}
      onPointerLeave={() => setSpot(null)}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-2 rounded-[7px] bg-accent transition-[top,height,opacity] duration-150 ease-out"
        style={{ top: spot?.top ?? 0, height: spot?.height ?? 0, opacity: spot ? 1 : 0 }}
      />
      {children}
    </div>
  )
}

function RailButton({ icon, label, active = false, onClick }: { icon: ReactNode; label: string; active?: boolean; onClick?: () => void }) {
  return (
    <button
      data-row
      type="button"
      onClick={onClick}
      title={label}
      className={cn(
        "sidebar-row relative z-10 mx-2 flex h-8 items-center max-md:h-10 rounded-[8px] px-2 text-start transition-[width,background-color,color,transform] duration-150 active:scale-[0.98]",
        active && "bg-accent group-hover/glide:bg-transparent",
      )}
    >
      <span className={cn("flex size-5 shrink-0 items-center justify-center", active ? "text-foreground" : "text-foreground/80")}>{icon}</span>
      <span className={cn("sidebar-copy ms-1.5 min-w-0 flex-1 truncate text-[14px] font-medium max-md:text-[16px]", active ? "text-foreground" : "text-foreground/80")}>{label}</span>
    </button>
  )
}

type Props = {
  /** The chat on screen, highlighted in the list. */
  activeId: string | null
  /** Bump to reload the list (after an answer is saved, a chat is deleted…). */
  version: number
  onOpen: (chat: AgentChatSummary) => void
  /** A chat was deleted (the page starts a new chat if it was the open one). */
  onDeleted: (id: string) => void
  onNewChat: () => void
  /** Collapsed to the icon rail (wide screens); omit `onCollapsedChange` for a panel that never collapses. */
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  /** Closes the panel instead (the phone sheet). */
  onClose?: () => void
  /** Open width in px (narrower in the phone sheet). */
  width?: number
  className?: string
}

export function ChatHistorySidebar({ activeId, version, onOpen, onDeleted, onNewChat, collapsed = false, onCollapsedChange, onClose, width = SIDEBAR_MOTION.expandedWidth, className }: Props) {
  const { t } = useTranslation()
  const [chats, setChats] = useState<AgentChatSummary[]>([])
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState("")
  const searchRef = useRef<HTMLInputElement>(null)
  // The chat waiting for the doctor to confirm its deletion.
  const [toDelete, setToDelete] = useState<AgentChatSummary | null>(null)
  const [deleting, setDeleting] = useState(false)

  const loadOlder = async () => {
    if (!nextBefore) return
    setLoading(true)
    try {
      const page = await listChats(nextBefore)
      setChats((list) => [...list, ...page.chats])
      setNextBefore(page.next_before)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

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

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus()
  }, [searchOpen])

  const closeSearch = () => {
    setSearchOpen(false)
    setQuery("")
  }
  const collapse = () => {
    closeSearch()
    onCollapsedChange?.(true)
  }

  const visible = chats.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()))

  const confirmDelete = async () => {
    if (!toDelete) return
    setDeleting(true)
    try {
      await deleteChat(toDelete.id)
      setChats((list) => list.filter((c) => c.id !== toDelete.id))
      onDeleted(toDelete.id)
      setToDelete(null)
      toast.success(t("assistant.history.deleted"))
    } catch (err) {
      // The dialog stays open so the doctor can try again.
      toast.error(t("assistant.history.deleteError", { message: (err as Error).message }))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <aside
      data-sidebar-collapsed={collapsed}
      aria-label={t("assistant.history.title")}
      className={cn("relative flex h-full shrink-0 overflow-hidden py-2 transition-[width]", className)}
      style={
        {
          width: collapsed ? SIDEBAR_MOTION.collapsedWidth : width,
          transitionDuration: `${SIDEBAR_MOTION.duration}ms`,
          transitionTimingFunction: SIDEBAR_MOTION.easing,
          "--sidebar-copy-duration": `${SIDEBAR_MOTION.copyDuration}ms`,
          "--sidebar-copy-offset": `${SIDEBAR_MOTION.copyOffset}px`,
          "--sidebar-easing": SIDEBAR_MOTION.easing,
        } as CSSProperties
      }
    >
      <div className="flex min-h-0 shrink-0 flex-col" style={{ width }}>
        {/* Top row: the Assistant, and collapse (or close, in the phone sheet). */}
        <div className="relative mb-2.5 h-10 shrink-0">
          {/* The phone panel leaves the Assistant icon and label out: the page already says where you are. */}
          {!onClose && (
            <div className="sidebar-workspace-control absolute start-2 top-1 flex h-8 items-center rounded-[8px] px-2" style={{ width: width - 60 }} aria-hidden={collapsed}>
              <span className="sidebar-logo flex size-5 shrink-0 items-center justify-center text-foreground">
                <DoctorIcon className="size-[18px]" />
              </span>
              <span className="sidebar-copy ms-1.5 min-w-0 flex-1 truncate text-[14px] font-medium text-foreground/80">{t("assistant.title")}</span>
            </div>
          )}
          {onClose ? (
            // Phone panel: New chat (icon and text) at the start of the top row, level with the close button.
            <div className="absolute inset-x-2 top-1 flex h-8 items-center justify-between gap-1">
              <button
                type="button"
                onClick={onNewChat}
                className="flex h-8 min-w-0 items-center gap-1.5 rounded-[8px] px-2 text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
              >
                <SquarePen className="size-[18px] shrink-0" />
                <span className="truncate text-[14px] leading-none font-medium max-md:text-[16px]">{t("assistant.newChat")}</span>
              </button>
              <button
                type="button"
                aria-label={t("assistant.history.hide")}
                title={t("assistant.history.hide")}
                onClick={onClose}
                className="flex size-8 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <PanelLeftClose className="size-[18px] rtl:-scale-x-100" />
              </button>
            </div>
          ) : (
            onCollapsedChange && (
              <>
                <button
                  type="button"
                  aria-label={t("assistant.history.hide")}
                  title={t("assistant.history.hide")}
                  aria-hidden={collapsed}
                  tabIndex={collapsed ? -1 : 0}
                  onClick={collapse}
                  className="sidebar-collapse-control absolute end-2 top-1 flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-[opacity,background-color,color] duration-150 hover:bg-accent hover:text-foreground"
                >
                  <PanelLeftClose className="size-[18px] rtl:-scale-x-100" />
                </button>
                <button
                  type="button"
                  aria-label={t("assistant.history.show")}
                  title={t("assistant.history.show")}
                  aria-hidden={!collapsed}
                  tabIndex={collapsed ? 0 : -1}
                  onClick={() => onCollapsedChange(false)}
                  className="sidebar-expand-control absolute start-2 top-0.5 flex size-9 items-center justify-center rounded-[8px] text-muted-foreground transition-[opacity,background-color,color] duration-150 hover:bg-accent hover:text-foreground"
                >
                  <PanelLeftOpen className="size-[18px] rtl:-scale-x-100" />
                </button>
              </>
            )
          )}
        </div>

        {/* Collapsed, the rail keeps only the expand button (the page header has New chat then). */}
        {!onClose && (
          <div className="sidebar-copy">
            <GlideGroup>
              <RailButton icon={<SquarePen className="size-[18px]" />} label={t("assistant.newChat")} onClick={onNewChat} />
            </GlideGroup>
          </div>
        )}

        <div className={cn("sidebar-list min-h-0 flex-1 overflow-y-auto", !onClose && "mt-3")}>
          {/* "Chats", with a search field that grows out from the search button. */}
          <div className="sidebar-copy relative mx-2 mb-1 h-8">
            <div
              aria-hidden={searchOpen}
              className={cn(
                "absolute inset-0 flex items-center gap-1.5 px-2 text-[12.5px] max-md:text-[15px] font-medium text-muted-foreground transition-[opacity,transform]",
                searchOpen ? "pointer-events-none -translate-x-1 opacity-0" : "translate-x-0 opacity-100",
              )}
              style={{ transitionDuration: `${CHAT_SEARCH_MOTION.duration}ms`, transitionTimingFunction: CHAT_SEARCH_MOTION.easing }}
            >
              <ChevronDown className="size-4" />
              <span>{t("assistant.history.chats")}</span>
            </div>
            <button
              type="button"
              aria-label={t("assistant.history.search")}
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen(true)}
              className={cn(
                "absolute end-0 top-0 z-10 flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-[opacity,background-color,color,transform] hover:bg-accent hover:text-foreground active:scale-[0.96]",
                searchOpen ? "pointer-events-none opacity-0" : "opacity-100",
              )}
              style={{ transitionDuration: `${CHAT_SEARCH_MOTION.duration}ms` }}
            >
              <Search className="size-4" />
            </button>
            <div
              className={cn(
                "absolute end-0 top-0 z-20 flex h-8 items-center overflow-hidden rounded-[8px] bg-card text-muted-foreground ring-1 ring-border transition-[width,opacity] focus-within:text-foreground/80",
                searchOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
              )}
              style={{
                width: searchOpen ? "100%" : CHAT_SEARCH_MOTION.closedWidth,
                transitionDuration: `${CHAT_SEARCH_MOTION.duration}ms`,
                transitionTimingFunction: CHAT_SEARCH_MOTION.easing,
              }}
            >
              <span className="ms-2 flex shrink-0 items-center justify-center">
                <Search className="size-[15px]" />
              </span>
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && closeSearch()}
                placeholder={t("assistant.history.search")}
                aria-label={t("assistant.history.search")}
                tabIndex={searchOpen ? 0 : -1}
                className="ms-1.5 min-w-0 flex-1 bg-transparent text-[13px] font-medium max-md:text-[16px] text-foreground outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                aria-label={t("assistant.history.closeSearch")}
                tabIndex={searchOpen ? 0 : -1}
                onClick={closeSearch}
                className="flex size-8 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-accent hover:text-foreground active:scale-[0.96]"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="sidebar-copy mx-3 mb-2 rounded-sm bg-danger-soft px-2 py-1.5 text-xs text-danger">
              {t("assistant.history.error", { message: error })}
            </p>
          )}
          {loading && chats.length === 0 && <SkeletonList rows={6} className="sidebar-copy px-4 py-2" />}
          {!loading && !error && chats.length === 0 && (
            <p className="sidebar-copy mx-2 px-2 py-2 text-[12.5px] max-md:text-[15px] text-muted-foreground">{t("assistant.history.empty")}</p>
          )}

          <GlideGroup>
            {visible.map((chat) => {
              const active = chat.id === activeId
              return (
                <div key={chat.id} data-row className="group/row relative z-10 mx-2">
                  <button
                    type="button"
                    title={chat.title}
                    aria-current={active ? "true" : undefined}
                    onClick={() => {
                      onOpen(chat)
                      onClose?.()
                    }}
                    className={cn(
                      "sidebar-row flex h-8 w-full items-center max-md:h-10 rounded-[8px] px-2 pe-8 text-start transition-[width,background-color,color,transform] duration-150 active:scale-[0.98]",
                      active && "bg-accent group-hover/glide:bg-transparent",
                    )}
                  >
                    <span className={cn("sidebar-copy min-w-0 flex-1 truncate text-[14px] font-medium max-md:text-[16px]", active ? "text-foreground" : "text-foreground/80")}>
                      {chat.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setToDelete(chat)}
                    aria-label={t("assistant.history.delete", { title: chat.title })}
                    className="sidebar-copy absolute end-1 top-1 flex size-6 items-center max-md:top-2 justify-center rounded-[6px] text-muted-foreground opacity-0 transition-[opacity,color] group-hover/row:opacity-100 hover:text-danger focus-visible:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              )
            })}
            {query && visible.length === 0 && <div className="sidebar-copy mx-2 px-2 py-2 text-[12.5px] max-md:text-[15px] text-muted-foreground">{t("assistant.history.noMatches")}</div>}
          </GlideGroup>
        </div>

        {nextBefore && (
          <div className="sidebar-copy mx-2 mt-3 w-[208px] border-t pt-3">
            <button
              type="button"
              onClick={() => void loadOlder()}
              disabled={loading}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] bg-accent text-[12.5px] max-md:text-[15px] font-medium text-foreground transition-[background-color,transform] duration-150 hover:bg-accent/70 active:scale-[0.98] disabled:opacity-60"
            >
              {loading && <Spinner size={null} className="size-3.5 text-current" />}
              {t("assistant.history.more")}
            </button>
          </div>
        )}
      </div>

      <Dialog open={toDelete !== null} onOpenChange={(open) => !open && !deleting && setToDelete(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("assistant.history.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("assistant.history.deleteBody", { title: toDelete?.title ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setToDelete(null)}>
              {t("assistant.history.cancel")}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()} autoFocus>
              {deleting ? <Spinner size={null} className="text-current" /> : <Trash2 />}
              {t("assistant.history.deleteAction")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
