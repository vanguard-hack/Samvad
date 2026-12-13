import { Check, FileText, Hand, Mic, TerminalIcon, WifiOff } from "lucide-react"
import { AnimatePresence, motion, useAnimationFrame, useInView, useMotionValue, useReducedMotion } from "motion/react"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { VoiceNote } from "@/components/agents/voice-note"
import { TiltCard } from "@/components/motion/tilt-card"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block"
import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { cn } from "@/lib/utils"

import {
  ASSISTANT_ASKS,
  DEMO_TURNS,
  FAQ,
  ISL_FACTS,
  LANDING_LANGUAGES,
  NEVER,
  OFFLINE_FACTS,
  RUN_LOCALLY,
  SERVICES,
  SPEAKER_LABEL,
  STACK,
  STEPS,
  VOICE_COUNT,
  WISPR_URL,
  WISPR_USES,
} from "./content"
import { BrandLogo } from "./brand-logos"
import { Keycap, LinkButton, SectionTitle } from "./primitives"

const shell = "mx-auto w-full max-w-[76rem] px-5 sm:px-8"

type StatusStep = { label: string; dot: string; rgb: string }

/** The app's queue statuses, in the app's colours (QUEUE_STATUS_DOT in features/patients/columns.tsx). */
/**
 * "Interpret live", tried in place: beUI's Voice Note as a voice-mode button. Sending a note pops
 * up the next line of the sample consultation as a chat message, original above translation.
 * Nothing is recorded: the microphone stays off and the waveform runs on a synthetic voice level.
 */
function VoiceModeSpecimen() {
  const reduced = !!useReducedMotion()
  const [sent, setSent] = useState(0)
  const recording = useRef(false)
  const level = useMotionValue(0)
  useAnimationFrame((t) => {
    if (!recording.current) {
      if (level.get() !== 0) level.set(0)
      return
    }
    // Syllable-like bursts: two slow waves and a fast flutter, never quite silent.
    const s = t / 1000
    const v = 0.18 + 0.5 * Math.abs(Math.sin(s * 2.3)) * (0.6 + 0.4 * Math.sin(s * 7.1)) + 0.12 * Math.sin(s * 17)
    level.set(Math.min(1, Math.max(0, v)))
  })
  const turn = sent > 0 ? DEMO_TURNS[(sent - 1) % DEMO_TURNS.length] : null

  return (
    <div className="flex flex-col gap-3 text-[12.5px]">
      <div className="flex min-h-[5.5rem] items-end" aria-live="polite">
        <AnimatePresence mode="popLayout" initial={false}>
          {turn ? (
            <motion.div
              key={sent}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
              transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 420, damping: 30 }}
              className={cn(
                "max-w-[92%] rounded-[14px] px-3 py-2",
                turn.speaker === "doctor" ? "ms-auto rounded-br-[4px] bg-primary text-primary-foreground" : "rounded-bl-[4px] bg-muted ring-1 ring-border",
              )}
            >
              <span className={cn("block text-[11px] font-semibold", turn.speaker === "doctor" ? "text-primary-foreground/75" : "text-muted-foreground")}>
                {SPEAKER_LABEL[turn.speaker]}
              </span>
              <span lang={turn.speaker === "patient" ? "hi" : "en"} className="mt-0.5 block font-medium">
                {turn.original}
              </span>
              <span lang={turn.speaker === "patient" ? "en" : "hi"} className={cn("mt-0.5 block", turn.speaker === "doctor" ? "text-primary-foreground/80" : "text-muted-foreground")}>
                {turn.translation}
              </span>
            </motion.div>
          ) : (
            <motion.p key="hint" exit={{ opacity: 0 }} className="self-center text-muted-foreground">
              Tap the mic, then send. A sample line pops up; your microphone stays off.
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <VoiceNote
        level={level}
        labels={{ record: "Start voice mode", send: "Send", discard: "Discard", recording: "Listening", sent: "Sent" }}
        onRecordStart={() => {
          recording.current = true
        }}
        onDiscard={() => {
          recording.current = false
        }}
        onSend={() => {
          recording.current = false
          setSent((n) => n + 1)
        }}
      />
    </div>
  )
}

const LOCK_SPLINES = "0 0 1 1;.15 .75 .25 1;.37 0 .63 1;0 0 1 1"
const SHACKLE_CLOSED = "M5.5 7.5V5A2.5 2.5 0 0 1 10.5 5V7.5"

/**
 * A padlock that lifts its shackle, snaps it shut and settles, every 3 seconds (SVG animation,
 * from the owner's supplied icon). Reduced motion shows the plain closed lock.
 */
function AnimatedLock({ className }: { className?: string }) {
  const reduced = !!useReducedMotion()
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.001"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <g>
        {!reduced && (
          <animateTransform
            attributeName="transform"
            type="translate"
            dur="3s"
            repeatCount="indefinite"
            keyTimes="0;0.64;0.68;0.767;1"
            values="0 0;0 0;0 .7;0 0;0 0"
            calcMode="spline"
            keySplines={LOCK_SPLINES}
          />
        )}
        <path d="M8 7.5L11 7.5C11.828 7.5 12.5 8.172 12.5 9L12.5 12C12.5 12.828 11.828 13.5 11 13.5L5 13.5C4.172 13.5 3.5 12.828 3.5 12L3.5 9C3.5 8.172 4.172 7.5 5 7.5L8 7.5Z" />
        <path fill="currentColor" stroke="none" d="M8 9L8 9C8.552 9 9 9.448 9 10L9 11C9 11.552 8.552 12 8 12L8 12C7.448 12 7 11.552 7 11L7 10C7 9.448 7.448 9 8 9L8 9Z">
          {!reduced && (
            <animateTransform
              attributeName="transform"
              type="translate"
              dur="3s"
              repeatCount="indefinite"
              keyTimes="0;0.1;0.14;0.187;1"
              values="0 0;0 0;0 .5;0 0;0 0"
              calcMode="spline"
              keySplines={LOCK_SPLINES}
            />
          )}
        </path>
      </g>
      <path d={SHACKLE_CLOSED}>
        {!reduced && (
          <animate
            attributeName="d"
            dur="3s"
            repeatCount="indefinite"
            keyTimes="0;0.167;0.24;0.3;0.533;0.64;1"
            values={[
              SHACKLE_CLOSED,
              SHACKLE_CLOSED,
              "M5.5 7.5V3.4A2.5 2.5 0 0 1 10.5 3.4V5",
              "M5.5 7.5V4A2.5 2.5 0 0 1 10.5 4V5",
              "M5.5 7.5V4A2.5 2.5 0 0 1 10.5 4V5",
              SHACKLE_CLOSED,
              SHACKLE_CLOSED,
            ].join(";")}
            calcMode="spline"
            keySplines="0 0 1 1;.15 .75 .25 1;.37 0 .63 1;0 0 1 1;.6 0 .9 .4;0 0 1 1"
          />
        )}
      </path>
    </svg>
  )
}

const QUEUE_TABS: StatusStep[] = [
  { label: "Needs action", dot: "bg-red-500", rgb: "239 68 68" },
  { label: "In progress", dot: "bg-sky-500", rgb: "14 165 233" },
  { label: "Waiting", dot: "bg-amber-500", rgb: "245 158 11" },
  { label: "Completed", dot: "bg-emerald-500", rgb: "16 185 129" },
]

/** A report's life, in the app's colours (features/reports/report-status-badge.tsx):
 *  Draft is Caution Amber, Approved is Action Blue, Final (frozen) is the success green. */
const REPORT_STEPS: StatusStep[] = [
  { label: "Draft", dot: "bg-amber-500", rgb: "245 158 11" },
  { label: "Approved", dot: "bg-primary", rgb: "0 113 227" },
  { label: "Final", dot: "bg-emerald-500", rgb: "16 185 129" },
]

const STATUS_STEP_MS = 1000

/**
 * A row of statuses, working: a pill tinted in the status colour moves to the next one every
 * second while the row is on screen, and pauses under the pointer. Reduced motion switches
 * without the slide. `pillId` must be unique per row (it names the shared layout animation).
 */
function StatusCycle({ steps, pillId }: { steps: StatusStep[]; pillId: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { amount: 0.6 })
  const reduced = !!useReducedMotion()
  const [active, setActive] = useState(0)
  const [hovered, setHovered] = useState(false)
  useEffect(() => {
    if (!inView || hovered) return
    const id = window.setInterval(() => setActive((a) => (a + 1) % steps.length), STATUS_STEP_MS)
    return () => window.clearInterval(id)
  }, [inView, hovered, steps.length])
  return (
    <div
      ref={ref}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className="flex flex-wrap gap-1.5 text-[12px] font-semibold"
    >
      {steps.map((tab, i) => (
        <span key={tab.label} className="relative rounded-full bg-background px-2.5 py-1">
          {i === active && (
            <motion.span
              layoutId={pillId}
              initial={false}
              animate={{
                backgroundColor: `rgb(${tab.rgb} / 0.16)`,
                boxShadow: `inset 0 0 0 1px rgb(${tab.rgb} / 0.55)`,
              }}
              transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 36 }}
              className="absolute inset-0 rounded-full"
            />
          )}
          <span
            className={cn(
              "relative inline-flex items-center gap-1.5 transition-colors duration-200",
              i === active ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <span aria-hidden="true" className={cn("size-1.5 rounded-full", tab.dot)} />
            {tab.label}
          </span>
        </span>
      ))}
    </div>
  )
}

/* ─────────────────────────── How it works ─────────────────────────── */

const CORRECTION_EVERY_MS = 3000
const STRIKE_EASE = [0.65, 0, 0.35, 1] as const

/**
 * "Register by voice": the misheard medicine is struck through, the line drawing left to right,
 * then the corrected name settles in. Replays every few seconds while on screen, pausing under
 * the pointer. Reduced motion shows the finished state.
 */
function HeardCorrection() {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { amount: 0.6 })
  const reduced = !!useReducedMotion()
  const [run, setRun] = useState(0)
  const [hovered, setHovered] = useState(false)
  useEffect(() => {
    if (!inView || hovered || reduced) return
    const id = window.setInterval(() => setRun((r) => r + 1), CORRECTION_EVERY_MS)
    return () => window.clearInterval(id)
  }, [inView, hovered, reduced])
  const play = inView && !reduced
  return (
    <div
      ref={ref}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className="flex flex-col gap-2 text-[12.5px]"
    >
      <div className="flex items-center justify-between gap-4 px-3">
        <span className="text-muted-foreground">Heard</span>
        {/* <s> keeps the "struck" meaning; the visible line is the drawn one. */}
        <s className="relative font-medium text-muted-foreground no-underline">
          Doro 650
          <motion.span
            key={`${run}-${play}`}
            aria-hidden="true"
            initial={{ scaleX: play ? 0 : 1 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: play ? 0.5 : 0, delay: play ? 0.3 : 0, ease: STRIKE_EASE }}
            className="absolute inset-x-[-2px] top-1/2 h-[1.5px] origin-left -translate-y-1/2 rounded-full bg-danger/70"
          />
        </s>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-[8px] bg-background px-3 py-2">
        <span className="text-muted-foreground">Medicines</span>
        <motion.span
          key={`${run}-${play}`}
          initial={play ? { opacity: 0, y: 3 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.85, ease: "easeOut" }}
          className="font-semibold"
        >
          Dolo 650
        </motion.span>
      </div>
    </div>
  )
}

/** Small fragments of the real app, rebuilt in HTML, one per step. */
const SPECIMENS: ReactNode[] = [
  <HeardCorrection key="reg" />,
  <VoiceModeSpecimen key="int" />,
  <div key="rep" className="flex flex-col gap-2 text-[12.5px]">
    <div className="flex items-center gap-2 font-semibold">
      <FileText className="size-4 text-primary" aria-hidden="true" />
      Consultation report
    </div>
    <p className="text-muted-foreground">Sources: meeting transcript, patient record, earlier visits</p>
    <StatusCycle steps={REPORT_STEPS} pillId="report-status-pill" />
  </div>,
  <div key="rx" className="flex flex-col gap-2 text-[12.5px]">
    <div className="flex items-baseline justify-between gap-4 rounded-[8px] bg-background px-3 py-2">
      <span className="font-semibold">Paracetamol 650 mg</span>
      <span className="tabular-nums text-muted-foreground">1-0-1 · 3 days</span>
    </div>
    <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-verified-soft px-2.5 py-1 text-[12px] font-semibold text-verified">
      <AnimatedLock className="size-3.5" />
      Name and dose never translated
    </span>
  </div>,
  <StatusCycle key="q" steps={QUEUE_TABS} pillId="queue-tab-pill" />,
]

export function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-20 bg-surface py-24 sm:py-32">
      <div className={shell}>
        <div className="grid gap-6 lg:grid-cols-[1fr_26rem] lg:items-end">
          <SectionTitle id="how-title">One visit, from the front desk to the prescription.</SectionTitle>
          <p className="max-w-[44ch] text-[15px] leading-relaxed text-muted-foreground">
            The interpreter is the centre, but the whole visit runs in the patient’s language. Everything the doctor signs, the doctor checks first.
          </p>
        </div>
        <ol className="mt-16 border-t border-border">
          {STEPS.map((step, i) => (
            <li key={step.title} className="grid gap-4 border-b border-border py-8 md:grid-cols-[14rem_1fr_19rem] md:gap-10 md:py-10">
              <h3 className="text-[17px] leading-tight font-semibold tracking-[-0.02em]">{step.title}</h3>
              <p className="max-w-[60ch] text-[14px] leading-relaxed text-muted-foreground">{step.body}</p>
              <div className="rounded-[14px] bg-background/60 p-4 ring-1 ring-border">{SPECIMENS[i]}</div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/* ───────────────────────────── Languages ───────────────────────────── */

export function Languages() {
  return (
    <section id="languages" aria-labelledby="lang-title" className="scroll-mt-16 bg-navy-via bg-linear-to-br from-navy-from via-navy-via to-navy-to py-24 text-white sm:py-32">
      <div className={shell}>
        <SectionTitle id="lang-title" className="max-w-[16ch]">
          Every pair works, in both directions.
        </SectionTitle>
        <p className="mt-6 max-w-[58ch] text-[15px] leading-relaxed text-white/90">
          Pick any two of the 22 Indian languages, English and Bhojpuri: Tamil and Malayalam, say, or Kannada and Urdu. Samvad speaks {VOICE_COUNT} of them aloud. For the rest it
          shows the translation as text, and never borrows another language’s voice.
        </p>

        <ul className="mt-14 flex flex-wrap gap-2.5 sm:gap-3">
          {LANDING_LANGUAGES.map((l) => (
            <li
              key={l.code}
              className={cn(
                "flex min-w-[7.5rem] flex-col rounded-[14px] px-4 py-3",
                l.voice ? "bg-white text-field-ink" : "text-white ring-[1.5px] ring-white/55 ring-inset",
              )}
            >
              <span
                lang={l.code}
                dir={l.dir}
                className={cn("self-start text-[17px] font-semibold sm:text-[19px]", l.dir === "rtl" ? "pb-1 leading-[1.45]" : "leading-tight")}
              >
                {l.native}
              </span>
              <span className={cn("mt-1 flex items-center gap-1.5 text-[12px] font-medium", l.voice ? "text-field-ink/80" : "text-white/90")}>
                {l.voice && <Mic className="size-3" aria-hidden="true" />}
                {l.english}
                <span className="sr-only">{l.voice ? ", spoken aloud" : ", text only"}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-[12.5px] text-white/95">
          <span className="inline-flex items-center gap-2">
            <span className="inline-block size-4 rounded-[5px] bg-white" aria-hidden="true" />
            Spoken aloud and shown as text
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="inline-block size-4 rounded-[5px] ring-[1.5px] ring-white/70 ring-inset" aria-hidden="true" />
            Shown as text only
          </span>
        </div>
      </div>
    </section>
  )
}

/* ─────────────────────────────── Access ─────────────────────────────── */

function AccessCard({ icon, title, facts, children }: { icon: ReactNode; title: string; facts: readonly string[]; children: ReactNode }) {
  return (
    <article className="flex flex-col rounded-[18px] bg-background/60 p-7 ring-1 ring-border sm:p-9">
      <span className="inline-flex size-11 items-center justify-center rounded-[12px] bg-primary/10 text-link" aria-hidden="true">
        {icon}
      </span>
      <h3 className="mt-6 text-[21px] leading-tight font-semibold tracking-[-0.02em]">{title}</h3>
      <p className="mt-3 max-w-[52ch] text-[14.5px] leading-relaxed text-muted-foreground">{children}</p>
      <ul className="mt-7 flex flex-col gap-2.5 border-t border-border pt-6">
        {facts.map((fact) => (
          <li key={fact} className="flex items-start gap-2.5 text-[13.5px] leading-snug">
            <Check className="mt-0.5 size-4 shrink-0 text-link" aria-hidden="true" />
            {fact}
          </li>
        ))}
      </ul>
    </article>
  )
}

export function Access() {
  return (
    <section id="access" aria-labelledby="access-title" className="scroll-mt-16 bg-surface py-24 sm:py-32">
      <div className={shell}>
        <SectionTitle id="access-title" className="max-w-[20ch]">
          For patients who sign, and clinics that lose the internet.
        </SectionTitle>
        <div className="mt-14 grid gap-5 lg:grid-cols-2">
          <AccessCard icon={<Hand className="size-5" />} title="Indian Sign Language for deaf patients." facts={ISL_FACTS}>
            Turn on Deaf patient mode and a 3D avatar beside the conversation signs what the doctor says in Indian Sign Language, so a deaf patient follows the visit
            without an interpreter in the room.
          </AccessCard>
          <AccessCard icon={<WifiOff className="size-5" />} title="Keeps listening when the internet drops." facts={OFFLINE_FACTS}>
            Run Samvad on the clinic’s network with a speech box beside it. If the internet goes, listening and speaking switch to AI4Bharat’s IndicConformer and
            Indic-TTS, running in the clinic. Translation still needs the internet: offline, Samvad shows what each person said and offers Retry.
          </AccessCard>
        </div>
      </div>
    </section>
  )
}

/* ─────────────────────────────── Safety ─────────────────────────────── */

export function Safety() {
  return (
    <section id="safety" aria-labelledby="safety-title" className="scroll-mt-16 py-24 sm:py-32">
      <div className={shell}>
        <SectionTitle id="safety-title">
          What Samvad will <span className="text-danger">never</span> do.
        </SectionTitle>
        <p className="mt-6 max-w-[56ch] text-[15px] leading-relaxed text-muted-foreground">
          A medical interpreter that is wrong is worse than none. These rules are built into the code, not left to the model.
        </p>
        <dl className="mt-14 grid gap-x-14 border-t border-foreground/80 md:grid-cols-2">
          {NEVER.map((rule) => (
            <div key={rule.title} className="border-b border-border py-7">
              <dt className="text-[18px] leading-tight font-bold tracking-[-0.02em]">
                Never {rule.title.charAt(0).toLowerCase() + rule.title.slice(1)}
              </dt>
              <dd className="mt-2 max-w-[52ch] text-[14px] leading-relaxed text-muted-foreground">{rule.body}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

/* ───────────────────────────── Wispr Flow ───────────────────────────── */

export function WisprFlow() {
  return (
    <section id="wispr-flow" aria-labelledby="wispr-title" className="scroll-mt-16 bg-ink py-24 text-ink-paper sm:py-32">
      <div className={cn(shell, "grid gap-16 lg:grid-cols-[1fr_28rem] lg:gap-20")}>
        <div>
          <SectionTitle id="wispr-title" className="max-w-[17ch]">
            The doctor’s conversations become the record.
          </SectionTitle>
          <p className="mt-6 max-w-[52ch] text-[15px] leading-relaxed text-ink-muted">
            Samvad is powered by{" "}
            <a href={WISPR_URL} target="_blank" rel="noreferrer" className="font-semibold text-ink-link underline decoration-ink-link/40 underline-offset-4 hover:decoration-ink-link">
              Wispr Flow
            </a>
            . Every consultation report and every assistant answer about a meeting starts there.
          </p>
          <dl className="mt-12 flex flex-col gap-8">
            {WISPR_USES.map((use) => (
              <div key={use.title} className="grid gap-2 border-t border-white/12 pt-6 sm:grid-cols-[12rem_1fr] sm:gap-8">
                <dt className="text-[15px] font-semibold">{use.title}</dt>
                <dd className="max-w-[54ch] text-[14px] leading-relaxed text-ink-muted">{use.body}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* A report fragment, the way the app shows one */}
        <figure className="self-start lg:sticky lg:top-24">
          {/* The paper stays light in both themes, so the glare uses the fixed ink, not the theme foreground. */}
          <TiltCard glareColor="var(--color-ink)" className="rounded-[18px] bg-ink-paper bg-linear-to-br from-ink-paper-tint-from to-ink-paper-tint p-6 text-ink shadow-report">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[13px] font-semibold">Consultation report</span>
              <span className="rounded-full bg-ink-paper-caution-soft px-2.5 py-1 text-[12px] font-semibold text-ink-paper-caution ring-1 ring-ink-paper-caution/20 ring-inset">
                Draft, needs approval
              </span>
            </div>
            <dl className="mt-5 flex flex-col gap-3 text-[12.5px]">
              <div>
                <dt className="font-semibold">Presenting symptoms</dt>
                <dd className="mt-0.5 text-ink-paper-text">Fever and headache for three days. Taking Dolo 650 twice a day.</dd>
              </div>
              <div>
                <dt className="font-semibold">Patient’s words</dt>
                <dd lang="hi" className="mt-0.5 text-ink-paper-text">
                  “तीन दिन से बुखार है, और सिर में दर्द भी है।”
                </dd>
              </div>
            </dl>
            <div className="mt-5 border-t border-black/10 pt-4 text-[12px] text-ink-paper-text">
              <span className="font-semibold text-ink">Sources: </span>
              meeting transcript (Wispr Flow), patient record
            </div>
          </TiltCard>
          <figcaption className="mt-4 flex flex-col gap-2 text-[12.5px] text-ink-muted">
            <span>Sample report.</span>
            <span className="inline-flex items-center gap-2">
              <Check className="size-4 text-ink-link" aria-hidden="true" />
              Read-only: Samvad never changes your Wispr Flow data.
            </span>
            <span className="inline-flex items-center gap-2">
              <Check className="size-4 text-ink-link" aria-hidden="true" />
              OAuth sign-in through the Wispr Flow MCP server, no API key.
            </span>
          </figcaption>
        </figure>
      </div>
    </section>
  )
}

/* ────────────────────────────── Assistant ────────────────────────────── */

export function Assistant() {
  return (
    <section aria-labelledby="assistant-title" className="bg-surface py-24 sm:py-32">
      <div className={cn(shell, "grid gap-12 lg:grid-cols-[1fr_1fr] lg:items-center")}>
        <div>
          <div className="mb-8 flex items-center gap-2.5 text-[15px] text-muted-foreground" aria-hidden="true">
            <Keycap>Ctrl</Keycap>
            <span>+</span>
            <Keycap wide>Space</Keycap>
          </div>
          <SectionTitle id="assistant-title" className="max-w-[16ch]">
            On every page, the doctor can just ask.
          </SectionTitle>
          <p className="mt-6 max-w-[48ch] text-[15px] leading-relaxed text-muted-foreground">
            The voice assistant understands any Indian language. It opens records, filters the queue, registers patients and finds appointments, then answers aloud.
          </p>
        </div>
        <ul className="flex flex-col items-end gap-3" aria-label="Things a doctor can say">
          {ASSISTANT_ASKS.map((ask) => (
            <li
              key={ask}
              className={cn(
                "max-w-[26rem] rounded-[20px] rounded-br-md bg-primary px-5 py-3.5 text-[15px] font-medium text-primary-foreground shadow-bubble-blue",
              )}
              lang={/[ऀ-ॿ]/.test(ask) ? "hi" : undefined}
            >
              “{ask}”
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

/* ──────────────────────────────── Tech ──────────────────────────────── */

export function Tech() {
  return (
    <section id="tech" aria-labelledby="tech-title" className="scroll-mt-16 py-24 sm:py-32">
      <div className={shell}>
        <SectionTitle id="tech-title">Under the hood.</SectionTitle>
        <div className="mt-14 grid items-center gap-4 lg:grid-cols-[15rem_auto_17rem_auto_1fr]">
          <div className="flex flex-col justify-center rounded-[18px] bg-surface p-6 ring-1 ring-border">
            <span className="text-[15px] font-semibold">Browser</span>
            <span className="mt-1 text-[12.5px] text-muted-foreground">React PWA. Sends only the doctor’s Supabase session.</span>
          </div>
          <Connector />
          <div className="flex flex-col justify-center rounded-[18px] bg-ink p-6 text-ink-paper">
            <BrandLogo name="fastapi" className="size-5 text-ink-link" />
            <span className="mt-3 text-[15px] font-semibold">FastAPI backend</span>
            <span className="mt-1 text-[12.5px] text-ink-muted">Holds every API key. Checks the doctor’s token on each request.</span>
          </div>
          <Connector />
          <ul className="flex flex-col divide-y divide-border rounded-[18px] bg-surface ring-1 ring-border">
            {SERVICES.map((s) => (
              <li key={s.name} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[12rem_1fr] sm:gap-4">
                <a
                  href={s.href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-start gap-2 self-start text-[13px] font-semibold underline-offset-4 hover:text-primary hover:underline"
                >
                  <BrandLogo name={s.logo} className="mt-px size-4 shrink-0" />
                  {s.name}
                </a>
                <span className="text-[12.5px] text-muted-foreground">{s.role}</span>
              </li>
            ))}
          </ul>
        </div>
        <ul className="mt-16 flex flex-wrap justify-evenly gap-x-6 gap-y-3 text-[12.5px] font-medium text-muted-foreground" aria-label="Stack">
          {STACK.map((s) => (
            <li key={s.name}>
              <a
                href={s.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
              >
                <BrandLogo name={s.logo} className="size-4 shrink-0" />
                {s.name}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Connector() {
  return (
    <div className="flex items-center justify-center text-border" aria-hidden="true">
      <svg viewBox="0 0 40 16" className="hidden h-4 w-10 lg:block" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M2 8h34M30 3l6 5-6 5" className="stroke-muted-foreground/50" />
      </svg>
      <svg viewBox="0 0 16 32" className="h-8 w-4 lg:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M8 2v26M3 22l5 6 5-6" className="stroke-muted-foreground/50" />
      </svg>
    </div>
  )
}

/* ──────────────────────────── FAQ ──────────────────────────── */

export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-title" className="scroll-mt-16 bg-surface py-24 sm:py-32">
      <div className="mx-auto w-full max-w-[46rem] px-5 sm:px-8">
        <SectionTitle id="faq-title" className="mx-auto text-center">
          Frequently asked questions
        </SectionTitle>
        <Accordion className="mt-12 border-t border-border">
          {FAQ.map((item) => (
            <AccordionItem key={item.q} value={item.q} className="border-b border-border">
              <AccordionTrigger className="rounded-none py-5 text-[15px] font-semibold text-foreground hover:no-underline hover:text-primary">
                {item.q}
              </AccordionTrigger>
              <AccordionContent className="pb-5 text-[14px] leading-relaxed text-muted-foreground">
                <p className="max-w-[62ch]">{item.a}</p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  )
}

/* ──────────────────────────── Close ──────────────────────────── */

export function Close() {
  const runLines = useHighlightedCode(RUN_LOCALLY, "bash")

  return (
    <section id="try" aria-labelledby="close-title" className="scroll-mt-16 border-t border-border bg-surface py-24 sm:py-32">
      <div className={cn(shell, "grid gap-16 lg:grid-cols-[1fr_30rem]")}>
        <div className="min-w-0">
          <SectionTitle id="close-title" className="max-w-[14ch]">
            Try it now.
          </SectionTitle>
          <p className="mt-6 max-w-[48ch] text-[15px] leading-relaxed text-muted-foreground">
            Create an account with your email and the code we send you. Patient records are for clinic staff only, so a new account waits for access until the team adds it. Send us
            the email you signed up with.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <LinkButton to="/sign-up" variant="clear-primary" className="rounded-[6px]">
              Create an account
            </LinkButton>
            <LinkButton to="/sign-in" variant="outline" className="rounded-[6px]">
              Sign in
            </LinkButton>
          </div>
        </div>

        <div className="min-w-0 self-start">
          <h3 className="text-[15px] font-semibold">Or run it yourself</h3>
          <CodeBlock className="mt-4 rounded-[18px] text-[12.5px]">
            <CodeBlockHeader>
              <CodeBlockTitle className="text-[13px]">
                <TerminalIcon />
                Terminal
              </CodeBlockTitle>
              <CodeBlockActions>
                <CodeBlockCopyButton value={RUN_LOCALLY} className="rounded-2xl" />
              </CodeBlockActions>
            </CodeBlockHeader>
            <CodeBlockContent wrap className="font-code [&_code]:font-code">
              {runLines.map((line, i) => (
                <CodeBlockLine key={i}>{line}</CodeBlockLine>
              ))}
            </CodeBlockContent>
          </CodeBlock>
          <p className="mt-4 text-[12.5px] leading-relaxed text-muted-foreground">
            Needs Docker Desktop. No <code className="font-mono text-[12px]">.env</code> required: open localhost:3000 and AI requests go to the deployed app, which holds the keys.
          </p>
        </div>
      </div>
    </section>
  )
}
