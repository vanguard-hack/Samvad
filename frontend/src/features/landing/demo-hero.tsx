import { animate, AnimatePresence, motion, useAnimationFrame, useMotionValue, useReducedMotion, useTransform, useVelocity, type MotionValue } from "motion/react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react"

import LineSpiral from "@/components/backgrounds/line-spiral"
import LiquidChrome from "@/components/backgrounds/liquid-chrome"
import { LiveOrb, type VoiceOrbState } from "@/features/interpreter/live-orb"
import { cn } from "@/lib/utils"

import { DEMO_TURNS, LANDING_LANGUAGES, REPO_URL, SPEAKER_LABEL, type DemoTurn } from "./content"
import { BrandLogo } from "./brand-logos"
import { ArrowIcon, Keycap, LinkButton } from "./primitives"

/** How long each beat of a turn lasts, in ms. */
const BEAT = { listening: 1700, thinking: 650, speaking: 1900, gap: 350 } as const
type Beat = keyof typeof BEAT

type Playback =
  | { status: "idle" }
  | { status: "playing"; turn: number; beat: Exclude<Beat, "gap"> }
  | { status: "done" }

const ORB_STATE: Record<Exclude<Beat, "gap">, VoiceOrbState> = {
  listening: "listening",
  thinking: "thinking",
  speaking: "speaking",
}

/**
 * Plays the sample consultation: each turn is heard (original appears), translated, then
 * spoken (translation appears). Ctrl+Space, a click on the orb, or the Play button starts it;
 * pressing again stops it.
 */
function usePlayback() {
  const [playback, setPlayback] = useState<Playback>({ status: "idle" })
  const timers = useRef<number[]>([])

  const clear = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id))
    timers.current = []
  }, [])

  const start = useCallback(() => {
    clear()
    let at = 0
    const at_ = (ms: number, next: Playback) => {
      timers.current.push(window.setTimeout(() => setPlayback(next), ms))
    }
    DEMO_TURNS.forEach((_, turn) => {
      at_(at, { status: "playing", turn, beat: "listening" })
      at += BEAT.listening
      at_(at, { status: "playing", turn, beat: "thinking" })
      at += BEAT.thinking
      at_(at, { status: "playing", turn, beat: "speaking" })
      at += BEAT.speaking + BEAT.gap
    })
    at_(at, { status: "done" })
  }, [clear])

  const stop = useCallback(() => {
    clear()
    setPlayback({ status: "idle" })
  }, [clear])

  useEffect(() => clear, [clear])
  return { playback, start, stop }
}

function useMedia(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query)
      mq.addEventListener("change", onChange)
      return () => mq.removeEventListener("change", onChange)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** A voice-like level for the orb while someone is "speaking": layered sines, never flat. */
function useSyntheticLevel(active: boolean) {
  const level = useMotionValue(0)
  useAnimationFrame((t) => {
    if (!active) {
      level.set(level.get() * 0.9)
      return
    }
    const s = t / 1000
    const v = 0.28 + 0.22 * Math.abs(Math.sin(s * 7.3)) + 0.18 * Math.abs(Math.sin(s * 3.1 + 1)) + 0.1 * Math.sin(s * 13)
    level.set(Math.max(0, Math.min(1, v)))
  })
  return level
}

/** Phones and tablets have no Ctrl+Space, and below 640px the keycaps are hidden: the hint follows. */
function statusLine(p: Playback, touch: boolean, keysShown: boolean): string {
  if (p.status === "idle") {
    if (touch) return "Tap the orb to see a sample consultation"
    return keysShown ? "Press it, or click the orb, to see a sample consultation" : "Click the orb to see a sample consultation"
  }
  if (p.status === "done") return "That was a sample consultation."
  const turn = DEMO_TURNS[p.turn]
  const doctor = turn.speaker === "doctor"
  if (p.beat === "listening") return doctor ? "Listening to the doctor, in English" : "Listening to the patient, in Hindi"
  if (p.beat === "thinking") return "Translating"
  return doctor ? "Speaking Hindi to the patient" : "Speaking English to the doctor"
}

/** Every language Samvad offers, by English name: what the headline reels land on. */
const REEL_LANGUAGES = LANDING_LANGUAGES.map((l) => l.english)
/** A new pair every this many ms; the doctor’s reel and the patient’s spin together. */
const SPIN_EVERY_MS = 2000
const ROW = 1.3 // reel row height, in em of the headline
const RADIUS = 1.5 // drum radius, in em: rows sit on a cylinder this deep
const STEP = ((ROW / RADIUS) * 180) / Math.PI // degrees between neighbouring rows on the drum

type Reels = { doctor: string[]; patient: string[]; spin: number }

function pickOther(exclude: string[]) {
  const pool = REEL_LANGUAGES.filter((n) => !exclude.includes(n))
  return pool[Math.floor(Math.random() * pool.length)]
}

/** A reel strip from the current language to the target, through `fillers` random ones. */
function strip(from: string, to: string, fillers: number) {
  const out = [from]
  for (let k = 0; k < fillers; k++) out.push(pickOther([out[out.length - 1], to]))
  out.push(to)
  return out
}

/**
 * The headline’s two reels, kept in step: every few seconds both spin to a new pair of
 * different languages. While the sample consultation plays they land on English and Hindi,
 * the pair it actually speaks, and stay there. Hover pauses them.
 */
function useReels(pinned: boolean, paused: boolean): Reels {
  // Opens on a pair with no English in it: the doctor isn’t assumed to speak English.
  const [reels, setReels] = useState<Reels>({ doctor: ["Malayalam"], patient: ["Tamil"], spin: 0 })
  // When the demo starts, spin straight to its pair (adjusting state during render, not in an effect).
  const [wasPinned, setWasPinned] = useState(pinned)
  if (pinned !== wasPinned) {
    setWasPinned(pinned)
    if (pinned) {
      setReels((r) => {
        const d = r.doctor[r.doctor.length - 1]
        const p = r.patient[r.patient.length - 1]
        if (d === "English" && p === "Hindi") return r
        return { doctor: strip(d, "English", 5), patient: strip(p, "Hindi", 7), spin: r.spin + 1 }
      })
    }
  }
  useEffect(() => {
    if (pinned) return
    if (paused) return
    const id = window.setInterval(() => {
      setReels((r) => {
        const d = r.doctor[r.doctor.length - 1]
        const p = r.patient[r.patient.length - 1]
        const doctor = pickOther([d, p])
        const patient = pickOther([p, d, doctor])
        return { doctor: strip(d, doctor, 5), patient: strip(p, patient, 7), spin: r.spin + 1 }
      })
    }, SPIN_EVERY_MS)
    return () => window.clearInterval(id)
  }, [pinned, paused])
  return reels
}

/** One name on the drum: placed on the cylinder by the drum’s angle, dimming as it turns away. */
function DrumRow({ text, index, angle }: { text: string; index: number; angle: MotionValue<number> }) {
  const transform = useTransform(angle, (a) => `translateZ(-${RADIUS}em) rotateX(${a - index * STEP}deg) translateZ(${RADIUS}em)`)
  const opacity = useTransform(angle, (a) => {
    const d = Math.abs(index * STEP - a)
    return d >= 90 ? 0 : Math.cos((d * Math.PI) / 180)
  })
  return (
    <motion.span style={{ transform, opacity }} className="col-start-1 row-start-1 block h-[1.3em] leading-[1.3em] whitespace-nowrap [backface-visibility:hidden]">
      {text}
    </motion.span>
  )
}

/**
 * A slot drum for one spin: the rows ride a cylinder that rolls upward, blurs with its own
 * speed, decelerates and clunks into place with a small overshoot. Reduced motion rolls one
 * notch, gently, with no blur.
 */
function Drum({ rows, duration, reduced }: { rows: string[]; duration: number; reduced: boolean }) {
  const angle = useMotionValue(0)
  const velocity = useVelocity(angle)
  const filter = useTransform(velocity, (v) => (reduced ? "none" : `blur(${Math.min(Math.abs(v) / 450, 3).toFixed(2)}px)`))
  useEffect(() => {
    if (rows.length < 2) return
    const controls = animate(angle, (rows.length - 1) * STEP, {
      duration: reduced ? 0.5 : duration,
      ease: reduced ? [0.3, 0.8, 0.3, 1] : [0.18, 0.84, 0.3, 1.07],
    })
    return () => controls.stop()
  }, [angle, rows.length, duration, reduced])
  return (
    <motion.span style={{ filter }} className="col-start-1 row-start-1 grid">
      <span className="grid justify-items-center [perspective:5em]">
        {rows.map((n, k) => (
          <DrumRow key={k} text={n} index={k} angle={angle} />
        ))}
      </span>
    </motion.span>
  )
}

/**
 * One slot window. It hugs the language it is landing on and eases to the next one’s width
 * as it spins. An invisible, out-of-flow copy of every name is there only to measure, so the
 * column fits the words on show and the headline stays centred, gliding as the width eases.
 */
function Reel({ items, spin, duration, reduced }: { items: string[]; spin: number; duration: number; reduced: boolean }) {
  const word = items[items.length - 1]
  const sizer = useRef<HTMLSpanElement>(null)
  const clip = useRef<HTMLSpanElement>(null)
  // Size the window to the landing word straight from the DOM (no state), again whenever the
  // web font arrives or a breakpoint changes the headline size.
  useLayoutEffect(() => {
    const fit = () => {
      const target = Array.from(sizer.current?.children ?? []).find((c) => c.textContent === word)
      if (target && clip.current) clip.current.style.width = `${Math.ceil(target.getBoundingClientRect().width) + 1}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    if (sizer.current) ro.observe(sizer.current)
    void document.fonts?.ready.then(fit)
    return () => ro.disconnect()
  }, [word])

  return (
    <span className="relative grid">
      <span ref={sizer} aria-hidden="true" className="invisible absolute top-0 left-0 flex h-0 w-max flex-col items-start overflow-hidden px-[0.16em]">
        {REEL_LANGUAGES.map((n) => (
          <span key={n} className="whitespace-nowrap">
            {n}
          </span>
        ))}
      </span>
      <span className="col-start-1 row-start-1 inline-flex justify-self-center rounded-[0.18em] bg-primary/[0.07] px-[0.16em] text-primary ring-1 ring-primary/15 ring-inset md:justify-self-start">
        <span
          ref={clip}
          style={{ transition: reduced ? undefined : `width ${duration * 0.8}s cubic-bezier(0.2, 0.9, 0.25, 1)` }}
          className="grid h-[1.3em] justify-center justify-items-center overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_9%,black_91%,transparent)]"
        >
          <Drum key={spin} rows={reduced ? items.slice(-2) : items} duration={duration} reduced={reduced} />
        </span>
      </span>
    </span>
  )
}

function Bubble({
  turn,
  showTranslation,
  reduced,
  className,
  style,
}: {
  turn: DemoTurn
  showTranslation: boolean
  reduced: boolean
  className?: string
  style?: CSSProperties
}) {
  const doctor = turn.speaker === "doctor"
  return (
    <motion.div
      role="listitem"
      style={style}
      layout={!reduced}
      initial={{ opacity: 0, y: reduced ? 0 : 10, filter: reduced ? "none" : "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className={cn("flex max-w-[24rem] flex-col gap-1", doctor ? "items-end self-end justify-self-end text-right" : "items-start self-start justify-self-start text-left", className)}
    >
      <span className="text-[12px] font-medium text-muted-foreground">{SPEAKER_LABEL[turn.speaker]}</span>
      <div
        className={cn(
          "rounded-[20px] px-4 py-3 text-left shadow-bubble",
          doctor ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-surface text-foreground",
        )}
      >
        <p className="text-[13px] leading-snug font-medium">{turn.original}</p>
        <AnimatePresence initial={false}>
          {showTranslation && (
            <motion.p
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className={cn("overflow-hidden pt-1.5 text-[12.5px] leading-snug", doctor ? "text-white/80" : "text-muted-foreground")}
            >
              {turn.translation}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      {turn.note && showTranslation && (
        <span className="rounded-full bg-surface px-2.5 py-1 text-[12px] font-medium text-foreground ring-1 ring-border">{turn.note}</span>
      )}
    </motion.div>
  )
}

/** Turns heard so far, with the translation shown once Samvad has spoken it. */
function visibleTurns(p: Playback) {
  if (p.status === "idle") return []
  if (p.status === "done") return DEMO_TURNS.map((turn) => ({ turn, translated: true }))
  return DEMO_TURNS.slice(0, p.turn + 1).map((turn, i) => ({ turn, translated: i < p.turn || p.beat === "speaking" }))
}

type KeyName = "ctrl" | "space"

/**
 * Wiggles its key once each time `beat` changes: a quick tilt left, right and back to rest.
 * It follows the visitor’s own press, so reduced motion keeps it, smaller and shorter.
 */
function Squiggle({ beat, reduced, children }: { beat: number; reduced: boolean; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!beat || !ref.current) return
    const a = reduced ? 3 : 8
    const controls = animate(
      ref.current,
      { rotate: [0, -a, a * 0.8, -a * 0.5, a * 0.25, 0] },
      { duration: reduced ? 0.3 : 0.5, ease: "easeOut" },
    )
    return () => controls.stop()
  }, [beat, reduced])
  return (
    <span ref={ref} className="inline-flex">
      {children}
    </span>
  )
}

/**
 * Which of the two hero keys are lit amber. Each lights on its own: while that key is held on
 * the keyboard, and for a moment after a click on its cap.
 */
function useKeyLights() {
  const [held, setHeld] = useState({ ctrl: false, space: false })
  const [flashing, setFlashing] = useState({ ctrl: false, space: false })
  const [presses, setPresses] = useState({ ctrl: 0, space: 0 })
  const bump = useCallback((k: KeyName) => setPresses((p) => ({ ...p, [k]: p[k] + 1 })), [])
  const timers = useRef<Partial<Record<KeyName, number>>>({})
  useEffect(() => {
    const which = (e: KeyboardEvent): KeyName | null => (e.key === "Control" ? "ctrl" : e.code === "Space" ? "space" : null)
    const down = (e: KeyboardEvent) => {
      const k = which(e)
      if (!k) return
      setHeld((h) => (h[k] ? h : { ...h, [k]: true }))
      if (!e.repeat) bump(k)
    }
    const up = (e: KeyboardEvent) => {
      const k = which(e)
      if (k) setHeld((h) => ({ ...h, [k]: false }))
    }
    const reset = () => setHeld({ ctrl: false, space: false })
    const t = timers.current
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    window.addEventListener("blur", reset)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
      window.removeEventListener("blur", reset)
      Object.values(t).forEach((id) => window.clearTimeout(id))
    }
  }, [bump])
  const flash = useCallback((k: KeyName) => {
    bump(k)
    setFlashing((f) => ({ ...f, [k]: true }))
    window.clearTimeout(timers.current[k])
    timers.current[k] = window.setTimeout(() => setFlashing((f) => ({ ...f, [k]: false })), 650)
  }, [bump])
  return { ctrl: held.ctrl || flashing.ctrl, space: held.space || flashing.space, presses, flash }
}



/**
 * The hero's moving backdrop, both from React Bits. Two candidates while the team chooses:
 * Line Spiral (the default) and Liquid Chrome on its Mercury preset in black. Add ?hero-bg=mercury
 * to the URL to see the chrome.
 */
function HeroBackdrop() {
  const choice = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("hero-bg")
  if (choice === "mercury") {
    return (
      <LiquidChrome
        color="#000000"
        speed={0.14}
        amplitude={0.22}
        frequencyX={2.5}
        frequencyY={2.5}
        detail={3}
        thickness={1.15}
        roughness={0.2}
        className="pointer-events-none absolute! inset-0 -z-10"
      />
    )
  }
  return (
    <LineSpiral
      colors={["#f2f5ff", "#7fb2ff", "#2f6bff"]}
      lines={5}
      layers={3}
      twist={1}
      speed={1}
      spin={0.2}
      streaks={0.6}
      glow={0.6}
      mouseInteraction
      clickBurst
      className="pointer-events-none absolute! inset-0 -z-10"
    />
  )
}

export function DemoHero() {
  const { playback, start, stop } = usePlayback()
  const reduced = !!useReducedMotion()
  const touch = useMedia("(pointer: coarse)")
  const keysShown = useMedia("(min-width: 640px)")
  const isDesktop = useMedia("(min-width: 1024px)")
  const playing = playback.status === "playing"
  const voiceActive = playing && playback.beat !== "thinking"
  const level = useSyntheticLevel(voiceActive)
  const orbState: VoiceOrbState = playing ? ORB_STATE[playback.beat] : "idle"

  const toggle = useCallback(() => (playing ? stop() : start()), [playing, start, stop])
  const lit = useKeyLights()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.code === "Space" || e.key === " ")) {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [toggle])

  const turns = visibleTurns(playback)
  const started = playback.status !== "idle"
  const [hovered, setHovered] = useState(false)
  const reels = useReels(started, hovered)

  return (
    <section aria-labelledby="hero-title" className="dark relative isolate flex bg-background text-foreground flex-col items-center px-5 pt-7 pb-24 md:pt-10 lg:min-h-[calc(100svh-4rem)] lg:justify-center lg:pb-16">
      <HeroBackdrop />
      <h1
        id="hero-title"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        className="text-[24px] leading-[1.08] font-bold tracking-[-0.025em] sm:text-[30px] lg:text-[38px]"
      >
        <span className="sr-only">The doctor speaks one language and the patient another: any two of 22 Indian languages.</span>
        {/* Two reels, one above the other: prefixes right-aligned so the windows line up. */}
        <span aria-hidden="true" className="mx-auto grid w-fit grid-cols-1 justify-items-center gap-y-[0.1em] md:grid-cols-[auto_auto] md:items-center md:gap-x-[0.28em] md:gap-y-[0.14em]">
          <span className="md:justify-self-end">The doctor speaks</span>
          <span className="w-full md:w-auto">
            <Reel items={reels.doctor} spin={reels.spin} duration={0.9} reduced={reduced} />
          </span>
          <span className="mt-[0.3em] md:mt-0 md:justify-self-end">The patient speaks</span>
          <span className="w-full md:w-auto">
            <Reel items={reels.patient} spin={reels.spin} duration={1.15} reduced={reduced} />
          </span>
        </span>
      </h1>
      <p className="mt-3 max-w-[48ch] text-center text-[14px] text-balance leading-relaxed text-muted-foreground sm:text-[16px]">
        Any pair of 22 Indian languages. Samvad interprets out loud, in both directions, and keeps the patient’s own words beside every translation.
      </p>

      {/* The orb and its controls stay in the page flow, so the buttons below never move. */}
      <div className="relative mt-5 flex w-full max-w-[76rem] flex-col items-center">
        <button
          type="button"
          onClick={toggle}
          aria-pressed={playing}
          aria-label={playing ? "Stop the sample consultation" : "Play a sample consultation"}
          className="group relative size-32 cursor-pointer rounded-full outline-offset-8 transition-transform duration-300 ease-out hover:scale-[1.03] active:scale-[0.98] sm:size-44 lg:size-48"
        >
          <LiveOrb level={level} state={orbState} className="size-full" />
        </button>

        {/* The keys work too: a click does what Ctrl+Space does. The orb is the focusable control. */}
        <div className="mt-5 hidden items-center gap-2.5 text-[15px] text-muted-foreground sm:flex" aria-hidden="true">
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onPointerDown={() => lit.flash("ctrl")} onClick={toggle} className="cursor-pointer">
            <Squiggle beat={lit.presses.ctrl} reduced={reduced}>
              <Keycap pressed={playing} lit={lit.ctrl}>
                Ctrl
              </Keycap>
            </Squiggle>
          </button>
          <span>+</span>
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onPointerDown={() => lit.flash("space")} onClick={toggle} className="cursor-pointer">
            <Squiggle beat={lit.presses.space} reduced={reduced}>
              <Keycap pressed={playing} lit={lit.space} wide>
                Space
              </Keycap>
            </Squiggle>
          </button>
        </div>
        <p aria-live="polite" className="mt-3 min-h-[2.5rem] max-w-[22rem] text-center text-[12.5px] leading-snug text-muted-foreground">
          {statusLine(playback, touch, keysShown)}
          {playback.status === "done" && (
            <>
              {" "}
              <button type="button" onClick={start} className="cursor-pointer font-semibold text-link underline-offset-4 hover:underline">
                Play it again
              </button>
            </>
          )}
        </p>

        {/* Desktop: turns float beside the orb, out of the flow. Each turn has its own row in its
            speaker’s column, so every reply sits below the line it answers. */}
        {isDesktop && started && (
          <div
            role="list"
            aria-label="Sample consultation"
            className="pointer-events-none absolute inset-x-0 top-0 grid grid-cols-[1fr_15rem_1fr] gap-x-10 gap-y-3"
          >
            {turns.map(({ turn, translated }, i) => (
              <Bubble
                key={turn.original}
                turn={turn}
                showTranslation={translated}
                reduced={reduced}
                className={cn("pointer-events-auto", turn.speaker === "doctor" ? "col-start-3" : "col-start-1", i > 0 && "-mt-11")}
                style={{ gridRowStart: i + 1 }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        <LinkButton to="/sign-up" variant="clear-primary" className="rounded-[6px]">
          Create an account
        </LinkButton>
        <LinkButton href={REPO_URL} variant="clear" className="group rounded-[6px]">
          <BrandLogo name="github" className="size-4" />
          View on GitHub
          <ArrowIcon className="transition-transform duration-200 group-hover:translate-x-0.5" />
        </LinkButton>
      </div>
      {/* Reserved even before playback, so starting the sample never shifts the centred hero. */}
      <p aria-hidden={!started} className={cn("mt-4 text-center text-[12px] leading-snug text-muted-foreground", !started && "invisible")}>
        Sample conversation, shown as text.
      </p>

      {/* Phones and tablets: the conversation, in order, below the buttons */}
      {!isDesktop && started && (
        <div role="list" aria-label="Sample consultation" className="mt-8 flex w-full max-w-[34rem] flex-col gap-3">
          {turns.map(({ turn, translated }) => (
            <Bubble key={turn.original} turn={turn} showTranslation={translated} reduced={reduced} />
          ))}
        </div>
      )}

    </section>
  )
}
