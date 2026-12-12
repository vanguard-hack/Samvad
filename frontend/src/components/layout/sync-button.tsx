import { CloudCheck, CloudOff, CloudUpload, LoaderCircle, TriangleAlert } from "lucide-react"
import { useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { openReview, syncNow, useSyncState } from "@/lib/offline/sync"

function useOnline() {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener("online", l)
      window.addEventListener("offline", l)
      return () => {
        window.removeEventListener("online", l)
        window.removeEventListener("offline", l)
      }
    },
    () => navigator.onLine,
  )
}

/** Top-right sync status: what is waiting, and a manual Sync. `compact` shows the icon only (phones). */
export function SyncButton({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t } = useTranslation()
  const s = useSyncState()
  const online = useOnline() && !s.offline
  // Phones float this over the page: show it only when there is something to say.
  if (compact && online && !s.running && !s.failed && !s.pending) return null

  const view = s.running
    ? { icon: <LoaderCircle className="animate-spin" />, label: t("sync.syncing", { done: s.done, total: s.total }), badge: 0 }
    : s.failed
      ? { icon: <TriangleAlert className="text-amber-600 dark:text-amber-400" />, label: t("sync.failedCount", { count: s.failed }), badge: s.failed }
      : !online
        ? { icon: <CloudOff />, label: s.pending ? t("sync.offlineWaiting", { count: s.pending }) : t("sync.offline"), badge: s.pending }
        : s.pending
          ? { icon: <CloudUpload />, label: t("sync.waiting", { count: s.pending }), badge: s.pending }
          : { icon: <CloudCheck />, label: t("sync.synced"), badge: 0 }

  const hint = s.lastSyncedAt
    ? t("sync.lastSynced", { time: new Date(s.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })
    : t("sync.hint")

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size={compact ? "icon" : "sm"}
            className={cn("relative", className)}
            aria-label={`${view.label}. ${hint}`}
            disabled={s.running}
            onClick={() => (s.failed ? openReview() : void syncNow())}
          />
        }
      >
        {view.icon}
        {!compact && <span>{view.label}</span>}
        {compact && view.badge > 0 && (
          <span aria-hidden="true" className="absolute -top-0.5 -end-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] leading-4 font-medium text-primary-foreground">
            {view.badge}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>
        {view.label} · {hint}
      </TooltipContent>
    </Tooltip>
  )
}
