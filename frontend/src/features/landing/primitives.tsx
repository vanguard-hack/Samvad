import type { ReactNode } from "react"
import { Link } from "react-router"

import { cn } from "@/lib/utils"

/** The landing page’s own button: marketing scale, the app’s Action Blue. */
export function LinkButton({
  to,
  href,
  variant = "solid",
  className,
  children,
}: {
  to?: string
  href?: string
  /** `clear` / `clear-primary`: no fill, just an outline, for buttons sitting on an image or gradient. */
  variant?: "solid" | "outline" | "inverse" | "clear" | "clear-primary"
  className?: string
  children: ReactNode
}) {
  const classes = cn(
    "inline-flex h-12 items-center justify-center gap-2 rounded-[10px] px-6 text-[14px] font-semibold whitespace-nowrap transition-[background-color,box-shadow,transform] duration-200 ease-out active:translate-y-px",
    variant === "solid" && "bg-primary text-primary-foreground shadow-cta hover:bg-primary/90",
    variant === "outline" && "bg-surface text-foreground ring-1 ring-border hover:ring-foreground/30",
    variant === "inverse" && "bg-white text-field-ink hover:bg-white/90",
    variant === "clear" && "bg-transparent text-foreground ring-1 ring-foreground/25 ring-inset hover:bg-foreground/[0.06] hover:ring-foreground/45",
    variant === "clear-primary" && "bg-transparent text-link ring-1 ring-primary/60 ring-inset hover:bg-primary/10 hover:ring-primary",
    className,
  )
  if (to) {
    return (
      <Link to={to} className={classes}>
        {children}
      </Link>
    )
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" className={classes}>
      {children}
    </a>
  )
}

/** A physical key: white cap on a 4px base that sinks when pressed and lights amber when `lit`. */
export function Keycap({ children, pressed = false, lit = false, wide = false }: { children: ReactNode; pressed?: boolean; lit?: boolean; wide?: boolean }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-12 rounded-[11px] pb-[4px] font-sans transition-colors duration-200",
        lit ? "bg-key-amber-edge" : "bg-keycap-edge dark:bg-white/20",
        wide && "min-w-32",
      )}
    >
      <span
        className={cn(
          "inline-flex h-full w-full items-center justify-center rounded-[11px] border px-5 text-[15px] font-semibold transition-[transform,background-color,border-color,color] duration-200 ease-out",
          lit ? "border-key-amber-edge bg-key-amber text-key-amber-ink" : "border-keycap-edge bg-surface text-foreground dark:border-white/20",
          pressed && "translate-y-[2px]",
        )}
      >
        {children}
      </span>
    </kbd>
  )
}

export function ArrowIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={cn("size-4", className)} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  )
}

/** Section heading: the heading carries its own weight, no label above it. */
export function SectionTitle({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return (
    <h2 id={id} className={cn("max-w-[20ch] text-[23px] leading-[1.1] font-bold tracking-[-0.025em] text-balance sm:text-[28px] lg:text-[32px]", className)}>
      {children}
    </h2>
  )
}
