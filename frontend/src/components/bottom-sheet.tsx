import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "motion/react"
import { useEffect, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"

import { cn } from "@/lib/utils"

/**
 * A panel that rises from the bottom of the screen over a dim scrim, the way the account menu
 * opens on phones: a grab handle on top, drag it (or the panel) down to close, tap the scrim or
 * press Esc to close. The page behind stays put while it is open.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  children,
  footer,
  className,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Shown as the sheet's heading and used as its accessible name. */
  title: string
  children: ReactNode
  /** Pinned under the scrolling content (e.g. the apply button). */
  footer?: ReactNode
  className?: string
}) {
  const reduced = useReducedMotion()
  const panel = useRef<HTMLDivElement>(null)
  const close = () => onOpenChange(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOpenChange(false)
    window.addEventListener("keydown", onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const before = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => {
      window.removeEventListener("keydown", onKey)
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [open, onOpenChange])

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 80 || info.velocity.y > 500) close()
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="scrim"
          aria-hidden="true"
          className="fixed inset-0 z-[70] bg-black/30"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={close}
        />
      )}
      {open && (
        <motion.div
          key="sheet"
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          className={cn(
            "fixed inset-x-0 bottom-0 z-[71] flex max-h-[88dvh] flex-col rounded-t-[18px] bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none",
            className,
          )}
          initial={reduced ? { opacity: 0 } : { y: "100%" }}
          animate={reduced ? { opacity: 1 } : { y: 0, transition: { type: "spring", visualDuration: 0.36, bounce: 0 } }}
          exit={reduced ? { opacity: 0 } : { y: "100%", transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }}
          drag={reduced ? false : "y"}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.04, bottom: 0.9 }}
          dragMomentum={false}
          onDragEnd={onDragEnd}
        >
          <span aria-hidden="true" className="mx-auto mt-2 mb-1 block h-[5px] w-9 shrink-0 cursor-grab rounded-full bg-foreground/20" />
          <h2 className="shrink-0 px-5 pt-1 pb-2 text-lg font-semibold">{title}</h2>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-3">{children}</div>
          {footer && <div className="shrink-0 border-t px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">{footer}</div>}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
