import { AudioLinesIcon, BotMessageSquareIcon, MessagesSquareIcon, MicIcon, UserRoundIcon, UsersIcon, type LucideIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

import { useAuth } from "@/auth/auth-provider"
import { Button } from "@/components/ui/button"
import { bubbleBox, GLASS_BUBBLE, GLASS_SHADOW_SCRIM, slideBubble, type BubbleBox } from "@/components/layout/glass-bubble"
import { useSidebar } from "@/components/ui/sidebar"
import { DoctorIcon } from "@/features/assistant/doctor-icon"
import { useVoiceShortcutLabel } from "@/features/settings/speech-settings"
import { supabase } from "@/lib/supabase"
import { cn } from "@/lib/utils"
import { REPLAY_TOUR_EVENT } from "./tour-events"

/**
 * First sign-in tour: a welcome card, then one stop per sidebar section, each spotlighting the
 * real item it describes. Shown on the account's first sign-in only: it counts as seen the moment
 * it opens (remembered on the account, checked against the server so a second device doesn't
 * repeat it, and on this device in case that save fails); replayable from the account menu.
 */

const TOUR_VERSION = "v1"
const METADATA_KEY = `samvad_tour_${TOUR_VERSION}`
const storageKey = (userId: string) => `samvad.tour.${TOUR_VERSION}.${userId}`

// Left by the earlier test build that showed the tour on every sign-in: someone who has it has
// already seen the tour, so it counts as done.
const testSignInKey = (userId: string) => `samvad.tour.test-sign-in.${userId}`

type Stop = { key: string; target?: string; icon?: LucideIcon | typeof DoctorIcon; desktopTarget?: boolean }

// In sidebar order. `target` matches a data-tour attribute in the sidebar (on phones, the tab bar);
// the welcome card has none.
const STOPS: Stop[] = [
  { key: "welcome" },
  { key: "patients", target: "patients", icon: UsersIcon },
  { key: "interpreter", target: "interpreter", icon: AudioLinesIcon },
  { key: "conversations", target: "conversations", icon: BotMessageSquareIcon },
  { key: "consultations", target: "consultations", icon: MessagesSquareIcon },
  { key: "assistant", target: "assistant", icon: DoctorIcon },
  // On a computer nothing on screen marks voice mode until it is on, so this card stands alone and
  // shows the keys. On phones it points at the tab bar's voice button.
  { key: "voice", target: "voice", icon: MicIcon, desktopTarget: false },
  { key: "account", target: "account", icon: UserRoundIcon },
]

const MOBILE_ORDER = ["welcome", "patients", "interpreter", "consultations", "voice", "conversations", "assistant", "account"]

const CARD_WIDTH = 320
const GAP = 14
const EDGE = 16
const SPOT_PAD = 4

function useTourVisibility() {
  const { user, isLoaded } = useAuth()
  const [open, setOpen] = useState(false)

  const userId = user?.id
  useEffect(() => {
    if (!isLoaded || !user || !userId) return
    if (user.user_metadata?.[METADATA_KEY] === true || localStorage.getItem(storageKey(userId)) === "done") return
    if (localStorage.getItem(testSignInKey(userId)) !== null) {
      markTourDone(user)
      return
    }
    let cancelled = false
    let timer: number | undefined
    void (async () => {
      // The session cached in the browser can be older than the account's "seen" flag (set on
      // another device or in another tab), so ask the server. If it can't answer, don't show:
      // missing the tour is better than showing it a second time.
      const fresh = await supabase?.auth.getUser().catch(() => null)
      const freshUser = fresh?.data.user
      if (cancelled || !freshUser) return
      if (freshUser.user_metadata?.[METADATA_KEY] === true) {
        localStorage.setItem(storageKey(userId), "done")
        return
      }
      // Let the shell settle (sidebar width, fonts) before measuring the first stop.
      timer = window.setTimeout(() => {
        if (cancelled) return
        // Seen as soon as it opens: signing out, reloading or closing the tab mid-tour must not
        // bring it back on the next sign-in. Only the account menu's "replay" shows it again.
        markTourDone(freshUser)
        setOpen(true)
      }, 600)
    })()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
    // Keyed on the account, not the user object: a metadata update must not restart this check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, userId])

  useEffect(() => {
    const onReplay = () => setOpen(true)
    window.addEventListener(REPLAY_TOUR_EVENT, onReplay)
    return () => window.removeEventListener(REPLAY_TOUR_EVENT, onReplay)
  }, [])

  const close = useCallback(() => {
    setOpen(false)
    if (user) markTourDone(user)
  }, [user])

  return { open, close }
}

/** Remembers the tour as seen: on this device, and on the account so other devices skip it too. */
function markTourDone(user: { id: string; user_metadata?: Record<string, unknown> }) {
  localStorage.setItem(storageKey(user.id), "done")
  localStorage.removeItem(testSignInKey(user.id))
  if (user.user_metadata?.[METADATA_KEY] !== true) {
    // Best effort: the local flag above already stops a repeat on this device.
    void supabase?.auth.updateUser({ data: { [METADATA_KEY]: true } }).catch(() => {})
  }
}

export function FirstRunTour() {
  const { open, close } = useTourVisibility()
  // Mounting fresh on every open restarts the tour from the welcome card.
  return <AnimatePresence>{open && <Tour key="tour" onClose={close} />}</AnimatePresence>
}

function Tour({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const reduced = !!useReducedMotion()
  const { isMobile } = useSidebar()
  const shortcut = useVoiceShortcutLabel()
  const [index, setIndex] = useState(0)
  const cardRef = useRef<HTMLDivElement>(null)
  const spotRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const returnFocus = useRef<Element | null>(null)
  const lastBubble = useRef<BubbleBox | null>(null)

  // On phones, in tab bar order.
  const stops = useMemo(() => (isMobile ? [...STOPS].sort((a, b) => MOBILE_ORDER.indexOf(a.key) - MOBILE_ORDER.indexOf(b.key)) : STOPS), [isMobile])
  const stop = stops[Math.min(index, stops.length - 1)]
  const last = index >= stops.length - 1
  const Icon = stop.icon

  // Positions are read from the DOM and written straight back to it, so measuring never re-renders.
  const measure = useCallback(() => {
    const card = cardRef.current
    const spot = spotRef.current
    const scrim = scrimRef.current
    if (!card || !spot || !scrim) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const cw = card.offsetWidth
    const ch = card.offsetHeight
    const target = stop.target && (isMobile || stop.desktopTarget !== false) ? stop.target : null
    // The first one on screen: on phones the sidebar's copy sits in a closed sheet.
    const el = target
      ? Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)).find((e) => e.getBoundingClientRect().width > 0)
      : undefined
    const r = el?.getBoundingClientRect()
    const place = (top: number, left: number) => {
      card.style.top = `${Math.round(top)}px`
      card.style.left = `${Math.round(left)}px`
      card.style.visibility = "visible"
    }

    if (!el || !r || r.width === 0) {
      spot.style.display = "none"
      scrim.style.display = "block"
      lastBubble.current = null
      const left = Math.max(EDGE, (vw - cw) / 2)
      place(Math.max(EDGE, (vh - ch) / 2), left)
      return
    }

    // The spotlight's spread shadow is the scrim, leaving its own box clear.
    scrim.style.display = "none"
    spot.style.display = "block"
    const box: BubbleBox = isMobile
      ? bubbleBox(el, stop.key === "voice")
      : { left: r.left - SPOT_PAD, top: r.top - SPOT_PAD, width: r.width + SPOT_PAD * 2, height: r.height + SPOT_PAD * 2 }

    if (isMobile) {
      slideBubble(spot, box, lastBubble.current, reduced)
      lastBubble.current = box
    } else {
      spot.style.width = `${box.width}px`
      spot.style.height = `${box.height}px`
      spot.style.transform = `translate(${box.left}px, ${box.top}px)`
    }

    const right = box.left + box.width
    const bottom = box.top + box.height
    if (vw - right - GAP - EDGE >= cw) {
      place(Math.min(Math.max(EDGE, box.top + box.height / 2 - ch / 2), vh - ch - EDGE), right + GAP)
    } else {
      const below = bottom + GAP
      place(below + ch + EDGE <= vh ? below : Math.max(EDGE, box.top - GAP - ch), Math.min(Math.max(EDGE, box.left), vw - cw - EDGE))
    }
  }, [isMobile, reduced, stop.desktopTarget, stop.key, stop.target])

  useLayoutEffect(() => {
    measure()
    // Re-place when the card's height changes (new copy, late fonts) or the window resizes.
    const observer = new ResizeObserver(() => measure())
    if (cardRef.current) observer.observe(cardRef.current)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [measure])

  // Focus moves into the card and returns to where it was when the tour ends.
  useEffect(() => {
    returnFocus.current = document.activeElement
    return () => {
      if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus()
    }
  }, [])
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [index])

  const next = () => (last ? onClose() : setIndex((i) => i + 1))
  const back = () => setIndex((i) => Math.max(0, i - 1))

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault()
      onClose()
    } else if (e.key === "ArrowRight" && !(e.target instanceof HTMLButtonElement)) {
      next()
    } else if (e.key === "ArrowLeft" && !(e.target instanceof HTMLButtonElement)) {
      back()
    } else if (e.key === "Tab") {
      // Keep focus inside the card while it is open.
      const focusable = cardRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])")
      if (!focusable?.length) return
      const first = focusable[0]
      const end = focusable[focusable.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === headingRef.current)) {
        e.preventDefault()
        end.focus()
      } else if (!e.shiftKey && document.activeElement === end) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  const fade = { duration: reduced ? 0.12 : 0.2, ease: [0.22, 1, 0.36, 1] as const }
  const touchVoice = isMobile && stop.key === "voice"
  const body = t(touchVoice ? "tour.voice.bodyTouch" : `tour.${stop.key}.body`, {
    shortcut,
    newPatient: t("patients.add"),
    start: t("interpreter.start"),
    settings: t("nav.settings"),
  })

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[60]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={fade}
      onKeyDown={onKeyDown}
    >
      <div ref={scrimRef} aria-hidden="true" className="fixed inset-0 bg-black/50" />
      <div
        ref={spotRef}
        aria-hidden="true"
        className={cn(
          "pointer-events-none fixed top-0 left-0 hidden",
          isMobile
            ? [GLASS_BUBBLE, GLASS_SHADOW_SCRIM]
            : "rounded-[9px] shadow-[0_0_0_9999px_rgb(0_0_0/0.5)] outline-2 outline-white/80 transition-transform duration-200 ease-out motion-reduce:transition-none",
        )}
      />
      {/* The spotlight lets clicks through to nothing: a transparent layer keeps the tour in charge until it ends. */}
      <div aria-hidden="true" className="fixed inset-0" />

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className="fixed rounded-[10px] bg-popover p-5 text-popover-foreground shadow-[0_10px_30px_-8px_rgb(0_0_0/0.3),0_2px_6px_rgb(0_0_0/0.08)] ring-1 ring-border"
        style={{ width: `min(${CARD_WIDTH}px, calc(100vw - ${EDGE * 2}px))`, visibility: "hidden" }}
      >
        <motion.div key={stop.key} initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={fade}>
            <div className="flex items-center gap-2.5">
              {Icon && (
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] bg-muted text-foreground">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
              )}
              <h2 ref={headingRef} id="tour-title" tabIndex={-1} className="text-[15px] font-semibold text-balance outline-none">
                {t(`tour.${stop.key}.title`)}
              </h2>
            </div>
            <p id="tour-body" className="mt-2.5 text-sm leading-relaxed text-pretty text-muted-foreground">
              {body}
            </p>
            {stop.key === "voice" && !touchVoice && (
              <p className="mt-4 flex items-center justify-center gap-2" aria-label={shortcut}>
                {shortcut.split("+").map((k, i) => (
                  <span key={k} className="flex items-center gap-2" aria-hidden="true">
                    {i > 0 && <span className="text-sm text-muted-foreground">+</span>}
                    <kbd className="inline-flex h-9 min-w-9 items-center justify-center rounded-[8px] bg-muted px-3 font-sans text-sm font-semibold text-foreground shadow-[inset_0_-2px_0_rgb(0_0_0/0.14)] ring-1 ring-border">
                      {k}
                    </kbd>
                  </span>
                ))}
              </p>
            )}
        </motion.div>

        <div className="mt-5 flex items-center gap-2">
          {index === 0 ? (
            <Button variant="ghost" size="sm" onClick={onClose} className="-ms-2.5 text-muted-foreground">
              {t("tour.skip")}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
              {t("tour.progress", { current: index, total: stops.length - 1 })}
            </span>
          )}
          <div className="ms-auto flex items-center gap-1.5">
            {index > 0 && !last && (
              <Button variant="ghost" size="sm" onClick={onClose} className="text-muted-foreground">
                {t("tour.skip")}
              </Button>
            )}
            {index > 1 && (
              <Button variant="outline" size="sm" onClick={back}>
                {t("tour.back")}
              </Button>
            )}
            <Button size="sm" onClick={next}>
              {index === 0 ? t("tour.start") : last ? t("tour.done") : t("tour.next")}
            </Button>
          </div>
        </div>
      </div>
    </motion.div>,
    document.body,
  )
}
