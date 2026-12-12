import { CircleCheck, CloudOff, LoaderCircle, LogIn, TriangleAlert } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { listItems, type OutboxItem } from "@/lib/offline/outbox"
import {
  discardItem,
  dismissOutcome,
  getSyncState,
  openReview,
  retryItem,
  useSyncState,
  type SyncState,
} from "@/lib/offline/sync"

/**
 * Full-screen, blocking while offline changes are being sent: nothing behind it can be clicked or
 * typed into. Any end (synced, refused, offline again, sign-in needed) unlocks it, so a stuck sync
 * can never lock the clinic out. Mount it before any component with global shortcuts.
 */
export function SyncOverlay() {
  const s = useSyncState()
  const open = s.running || s.outcome !== null || s.reviewing

  // Registered once, ahead of the app's shortcuts (Ctrl+Space voice orb…), so they can't fire mid-sync.
  useEffect(() => {
    const block = (e: KeyboardEvent) => {
      if (!getSyncState().running || e.key === "Tab") return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener("keydown", block, true)
    window.addEventListener("keyup", block, true)
    return () => {
      window.removeEventListener("keydown", block, true)
      window.removeEventListener("keyup", block, true)
    }
  }, [])

  // "All synced" closes by itself.
  useEffect(() => {
    if (s.outcome !== "synced" || s.reviewing) return
    const timer = setTimeout(dismissOutcome, 2000)
    return () => clearTimeout(timer)
  }, [s.outcome, s.reviewing])

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !getSyncState().running && dismissOutcome()} disablePointerDismissal>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        {s.running ? <Progress s={s} /> : s.reviewing ? <FailedList /> : <Result s={s} />}
      </DialogContent>
    </Dialog>
  )
}

function Progress({ s }: { s: SyncState }) {
  const { t } = useTranslation()
  const percent = s.total ? Math.round((s.done / s.total) * 100) : 0
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <LoaderCircle className="size-5 animate-spin text-primary" aria-hidden="true" />
          {t("sync.overlay.title")}
        </DialogTitle>
        <DialogDescription role="status" aria-live="polite">
          {t("sync.overlay.progress", { done: s.done, total: s.total })}
        </DialogDescription>
      </DialogHeader>
      <div
        role="progressbar"
        aria-label={t("sync.overlay.title")}
        aria-valuemin={0}
        aria-valuemax={s.total}
        aria-valuenow={s.done}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${percent}%` }} />
      </div>
      {s.current && <p className="truncate text-sm text-muted-foreground">{t("sync.overlay.current", { label: s.current })}</p>}
      <p className="text-xs text-muted-foreground">{t("sync.overlay.keepOpen")}</p>
    </>
  )
}

function Result({ s }: { s: SyncState }) {
  const { t } = useTranslation()
  const { Icon, tone, title, body } =
    s.outcome === "synced"
      ? { Icon: CircleCheck, tone: "text-emerald-600", title: t("sync.overlay.synced"), body: t("sync.overlay.syncedBody", { count: s.done }) }
      : s.outcome === "failed"
        ? { Icon: TriangleAlert, tone: "text-amber-600", title: t("sync.overlay.failed"), body: t("sync.overlay.failedBody", { done: s.done, count: s.failed }) }
        : s.outcome === "paused"
          ? { Icon: CloudOff, tone: "", title: t("sync.overlay.paused"), body: t("sync.overlay.pausedBody", { count: s.pending }) }
          : { Icon: LogIn, tone: "", title: t("sync.overlay.signin"), body: t("sync.overlay.signinBody") }
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Icon className={`size-5 ${tone}`} aria-hidden="true" />
          {title}
        </DialogTitle>
        <DialogDescription role="status" aria-live="polite">
          {body}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        {s.outcome === "failed" && (
          <Button variant="outline" onClick={openReview}>
            {t("sync.overlay.review")}
          </Button>
        )}
        <Button onClick={dismissOutcome}>{t("sync.overlay.close")}</Button>
      </DialogFooter>
    </>
  )
}

/** The changes the server refused, each with its reason: send again, or discard after confirming. */
function FailedList() {
  const { t } = useTranslation()
  const [items, setItems] = useState<OutboxItem[] | null>(null)
  const [confirming, setConfirming] = useState<number | null>(null)
  const reload = () => listItems().then((all) => setItems(all.filter((i) => i.error)))
  useEffect(() => {
    void listItems().then((all) => setItems(all.filter((i) => i.error)))
  }, [])

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("sync.review.title")}</DialogTitle>
        <DialogDescription>{t("sync.review.body")}</DialogDescription>
      </DialogHeader>
      <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
        {items?.length === 0 && <li className="text-sm text-muted-foreground">{t("sync.review.empty")}</li>}
        {items?.map((item) => (
          <li key={item.id} className="rounded-lg border p-3">
            <p className="font-medium">{item.label}</p>
            <p className="text-sm text-muted-foreground">{item.error}</p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void retryItem(item).then(reload)}>
                {t("sync.review.retry")}
              </Button>
              {confirming === item.id ? (
                <Button size="sm" variant="destructive" onClick={() => void discardItem(item).then(reload)}>
                  {t("sync.review.confirmDiscard")}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setConfirming(item.id)}>
                  {t("sync.review.discard")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button onClick={dismissOutcome}>{t("sync.overlay.close")}</Button>
      </DialogFooter>
    </>
  )
}
