import { AudioLinesIcon, MicIcon } from "lucide-react"
import { useReducedMotion } from "motion/react"
import { useLayoutEffect, useRef, type MouseEvent } from "react"
import { useTranslation } from "react-i18next"
import { Link, useLocation } from "react-router"

import { toggleVoiceMode, useVoiceActive } from "@/features/assistant/voice-mode"
import { useInterpreterControl } from "@/features/interpreter/interpreter-control"
import { cn } from "@/lib/utils"
import { AccountMenu } from "./account-menu"
import { GLASS_BUBBLE, GLASS_SHADOW, GlassShine, glideBubble, hideBubble, type BubbleBox } from "./glass-bubble"
import { ALL_NAV_ITEMS, isActivePath, TAB_BAR_LEFT, TAB_BAR_RIGHT, type NavItem } from "./nav"

const byKey = (key: string) => ALL_NAV_ITEMS.find((i) => i.key === key) as NavItem

function Tab({ item }: { item: NavItem }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const active = isActivePath(pathname, item.to)
  return (
    <Link
      to={item.to}
      data-tour={item.key}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "text-primary" : "text-muted-foreground",
      )}
    >
      <span className="flex h-6 w-11 items-center justify-center">
        <item.icon className="size-5" aria-hidden="true" />
      </span>
      <span className="max-w-full truncate px-0.5 text-[11px] leading-none font-medium">{t(`tabBar.${item.key}`)}</span>
    </Link>
  )
}

/**
 * The middle slot: a raised round button that does what Ctrl+Space does. On the interpreter page
 * it starts and ends the interpreter instead (the assistant can't share the microphone with it).
 */
function VoiceButton() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const voiceOn = useVoiceActive()
  const interpreter = useInterpreterControl()
  const onInterpreter = pathname === "/interpreter"

  const on = onInterpreter ? !!interpreter?.active : voiceOn
  const disabled = onInterpreter && !interpreter?.active && !interpreter?.canStart
  const onClick = () => {
    if (!onInterpreter) return toggleVoiceMode()
    if (interpreter?.active) interpreter.end()
    else interpreter?.start()
  }
  const label = onInterpreter
    ? t(on ? "interpreter.end" : "interpreter.start")
    : t(on ? "tabBar.voiceStop" : "tabBar.voiceStart")
  const Icon = on ? AudioLinesIcon : MicIcon

  return (
    <div className="relative flex min-w-0 flex-col items-center justify-end gap-1 pb-1.5" data-tour="voice">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-pressed={on}
        aria-label={label}
        className={cn(
          "absolute -top-5 left-1/2 flex size-14 -translate-x-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background outline-none transition-transform focus-visible:ring-ring active:scale-95 disabled:opacity-50",
          on && "shadow-primary/40",
        )}
      >
        {on && <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-primary/40 motion-reduce:hidden" />}
        <Icon className="relative size-6" aria-hidden="true" />
      </button>
      <span aria-hidden="true" className={cn("text-[11px] leading-none font-medium", on ? "text-primary" : "text-muted-foreground")}>
        {onInterpreter ? label : t(on ? "tabBar.stop" : "tabBar.voice")}
      </span>
    </div>
  )
}

/** The last slot: the account avatar, opening the same menu as the sidebar's (a bottom sheet here). */
function AccountTab() {
  const { t } = useTranslation()
  // The label is part of the target too: a tap on it opens the menu.
  const openMenu = (e: MouseEvent<HTMLElement>) => e.currentTarget.parentElement?.querySelector<HTMLButtonElement>("button")?.click()
  return (
    <div className="flex min-w-0 flex-col items-center justify-center gap-1" data-tour="account">
      <AccountMenu
        align="end"
        className="h-6! p-0! [&_span[data-size]]:[--dot-size:8px] [&_span[data-size]]:[--face-size:24px]"
      />
      <span aria-hidden="true" onClick={openMenu} className="max-w-full truncate px-0.5 text-[11px] leading-none font-medium text-muted-foreground">
        {t("tabBar.account")}
      </span>
    </div>
  )
}

// How far the bubble reaches past its tab: a little wider, and just over the bar's edges.
const BUBBLE_PAD_X = 4
const BUBBLE_PAD_Y = 2

/** A glass bubble behind the current section's tab, gliding to the next one when it changes. */
function useSelectionBubble() {
  const { pathname } = useLocation()
  const reduced = !!useReducedMotion()
  const barRef = useRef<HTMLDivElement>(null)
  const bubbleRef = useRef<HTMLSpanElement>(null)
  const last = useRef<BubbleBox | null>(null)

  useLayoutEffect(() => {
    const bar = barRef.current
    const bubble = bubbleRef.current
    if (!bar || !bubble) return
    const place = () => {
      const tab = bar.querySelector<HTMLElement>('a[aria-current="page"]')
      if (!tab || tab.offsetWidth === 0) {
        // On a page with no tab of its own (settings, say), nothing is marked.
        if (last.current) hideBubble(bubble, reduced)
        last.current = null
        return
      }
      const box = {
        left: tab.offsetLeft - BUBBLE_PAD_X,
        top: tab.offsetTop - BUBBLE_PAD_Y,
        width: tab.offsetWidth + BUBBLE_PAD_X * 2,
        height: tab.offsetHeight + BUBBLE_PAD_Y * 2,
      }
      glideBubble(bubble, box, last.current, reduced)
      last.current = box
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [pathname, reduced])

  return { barRef, bubbleRef }
}

/**
 * Phone navigation (under 768px, where the sidebar would be a sheet): every section, with voice
 * mode as a raised button in the middle and the account at the end.
 */
export function MobileTabBar() {
  const { t } = useTranslation()
  const { barRef, bubbleRef } = useSelectionBubble()
  return (
    <nav aria-label={t("tabBar.label")} className="shrink-0 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
      <div ref={barRef} className="relative grid h-14 grid-cols-7 px-1">
        <span
          ref={bubbleRef}
          aria-hidden="true"
          style={{ opacity: 0 }}
          className={cn(
            "pointer-events-none absolute top-0 left-0",
            GLASS_BUBBLE,
            GLASS_SHADOW,
            // A faint tint and edge so the clear glass still reads on a plain light or dark bar.
            "bg-black/[0.035] ring-1 ring-black/[0.06] dark:bg-white/[0.07] dark:ring-white/12",
          )}
        >
          <GlassShine />
        </span>
        {TAB_BAR_LEFT.map((key) => (
          <Tab key={key} item={byKey(key)} />
        ))}
        <VoiceButton />
        {TAB_BAR_RIGHT.map((key) => (
          <Tab key={key} item={byKey(key)} />
        ))}
        <AccountTab />
      </div>
    </nav>
  )
}
