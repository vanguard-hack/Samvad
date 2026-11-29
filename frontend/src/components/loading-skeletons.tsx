// Loading placeholders built from shadcn's Skeleton (ui.shadcn.com/docs/components/base/skeleton),
// one per kind of content, so every page shows the shape of what is coming instead of a spinner.
// Spinners stay only inside buttons, for actions (save, generate, delete).
import { useTranslation } from "react-i18next"

import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** Announces loading to screen readers; the skeleton itself is decorative. */
function Loading({ className, children }: { className?: string; children: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{t("common.loading")}</span>
      {children}
    </div>
  )
}

const WIDTHS = ["w-full", "w-11/12", "w-4/5", "w-2/3", "w-3/4"]

/** A paragraph or short block of text. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <Loading className={cn("flex flex-col gap-2 py-2", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-3.5", i === lines - 1 ? "w-1/2" : WIDTHS[i % WIDTHS.length])} />
      ))}
    </Loading>
  )
}

/** A list of items: a title line and a smaller line each. */
export function SkeletonList({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <Loading className={cn("flex flex-col gap-3 py-1", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Skeleton className={cn("h-3.5", WIDTHS[i % WIDTHS.length])} />
          <Skeleton className="h-2.5 w-1/3" />
        </div>
      ))}
    </Loading>
  )
}

/** Label / value rows, as in appointment and record details. */
export function SkeletonDetails({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <Loading className={cn("flex flex-col gap-3 py-2", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          <Skeleton className="h-3 w-24 shrink-0" />
          <Skeleton className={cn("h-3.5", WIDTHS[(i + 2) % WIDTHS.length])} />
        </div>
      ))}
    </Loading>
  )
}

/** A conversation: bubbles alternating between the two sides. */
export function SkeletonChat({ bubbles = 4, className }: { bubbles?: number; className?: string }) {
  return (
    <Loading className={cn("flex flex-col gap-3", className)}>
      {Array.from({ length: bubbles }, (_, i) => (
        <div key={i} className={cn("flex items-end gap-2", i % 2 === 1 && "flex-row-reverse")}>
          <Skeleton className="size-6 shrink-0 rounded-full" />
          <Skeleton className={cn("h-10 rounded-2xl", i % 2 ? "w-1/2" : "w-2/3")} />
        </div>
      ))}
    </Loading>
  )
}

/** A thin bar for a background refresh while the content stays on screen. */
export function SkeletonBar({ className }: { className?: string }) {
  return (
    <Loading className={className}>
      <Skeleton className="h-1 w-full rounded-full" />
    </Loading>
  )
}
