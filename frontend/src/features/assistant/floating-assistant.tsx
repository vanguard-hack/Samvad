import { motion, useMotionValue, useReducedMotion, useTransform } from "motion/react"
import { MessagesSquare, Square, XIcon } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router"

import { LiveOrb, VoiceSessionChips, type VoiceOrbState } from "@/features/interpreter/live-orb"
import { useMicLevel } from "@/features/interpreter/use-mic-level"
import { listenOnce } from "@/features/speech/listen-once"
import { usePlayback } from "@/features/speech/use-playback"
import { getLanguage } from "@/i18n/languages"
import { api, fromSarvamCode, speak } from "@/lib/api"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { calendarDigest, loadMonth } from "@/data/appointments-store"
import { openCalendar } from "@/features/consultations/calendar-focus"
import { openAudioInput } from "@/features/speech/audio-input"
import { getSpeechSettings } from "@/features/settings/speech-settings"
import { isMac, isRecordingShortcut, matchesShortcut, parseShortcut } from "@/features/settings/voice-shortcut"
import { emitPageAction, RECORDS_CHANGED, runClaimedShortcut, type AssistantAction } from "./assistant-bus"
import { ConversationRecorder } from "./conversations-api"
import { registerVoiceToggle, setVoiceActive } from "./voice-mode"

const POS_KEY = "samvad.dictation.pos"
const MAX_HISTORY = 10
/** End the conversation after this much silence. */
const SILENCE_MS = 25000

/**
 * Echo guard for barge-in: if what the microphone "heard" while Samvad was
 * speaking is mostly words of Samvad's own reply, it's the speakers leaking
 * through, not the doctor interrupting.
 */
function looksLikeEcho(partial: string, speaking: string) {
  if (!speaking) return false
  const words = (text: string) => text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1)
  const heard = words(partial)
  if (heard.length === 0) return true
  const said = new Set(words(speaking))
  return heard.filter((w) => said.has(w)).length / heard.length >= 0.6
}

/** Speech in the first moments after Samvad stops talking may still be its own voice. */
const ECHO_TAIL_MS = 800

/** A partial transcript worth showing: real words, not a stray sound. */
function substantive(text: string) {
  return text.replace(/[^\p{L}\p{N}]/gu, "").length >= 3
}

type Phase = "idle" | "listening" | "thinking" | "speaking" | "error"
/**
 * What the bubble shows. Set only by events, never derived from the phase:
 * the doctor's words while they speak, then Samvad's reply, which stays on
 * screen until the doctor starts the next question.
 */
type Bubble = { kind: "question" | "reply" | "error"; text: string }
type Turn = { role: "user" | "assistant"; text: string }
/** pending_call: a call Samvad just described and asked about; sent back with the next question only. */
type Reply = { reply: string; actions: AssistantAction[]; ended: boolean; pending_call?: string | null }

/** The doctor's shortcut (Ctrl+Space unless changed in Settings) toggles the assistant. */
function isShortcut(e: KeyboardEvent) {
  return !isRecordingShortcut() && matchesShortcut(e, getSpeechSettings().voiceShortcut)
}

function savedPosition() {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as { x: number; y: number } | null
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : { x: 0, y: 0 }
  } catch {
    return { x: 0, y: 0 }
  }
}

/**
 * Global voice assistant. Ctrl+Space shows a draggable voice orb; the doctor
 * speaks, Sarvam transcribes, Claude (via the Samvad backend) answers and can
 * open pages, filter the queue, look up and save patients, or start a voice
 * registration. The reply is spoken back, then it listens again, until the
 * doctor stops it (click the orb, Esc, Ctrl+Space) or stays silent.
 *
 * Each opening is one session: every question and reply is saved to Supabase
 * (doctor-only) and can be read back as a chat on the Conversations page.
 * Clicking the orb opens a menu to view conversations or end this one.
 */
export function FloatingAssistant() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const reduced = useReducedMotion()
  const [on, setOn] = useState(false)
  const [phase, setPhase] = useState<Phase>("idle")
  const [bubble, setBubble] = useState<Bubble | null>(null)
  // The reply on screen, and until when Samvad's own voice may reach the microphone.
  const lastReply = useRef("")
  const echoUntil = useRef(0)
  const [stream, setStream] = useState<MediaStream | null>(null)
  // When the conversation began (the microphone went live), for the timer under the orb.
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const history = useRef<Turn[]>([])
  // The server-signed call the doctor was just asked to say yes to; it goes back once, with the next question.
  const pendingCall = useRef<string | null>(null)
  const recorder = useRef<ConversationRecorder | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const pathRef = useRef(pathname)
  useEffect(() => {
    pathRef.current = pathname
  }, [pathname])

  const playback = usePlayback()
  const micLevel = useMicLevel(on ? stream : null)
  const level = useTransform([micLevel, playback.level], ([a, b]: number[]) => Math.max(a, b))

  const [initial] = useState(savedPosition)
  const x = useMotionValue(initial.x)
  const y = useMotionValue(initial.y)
  const bounds = useRef<HTMLDivElement>(null)
  const dragged = useRef(false)

  const { play, stop: stopPlayback, unlock } = playback

  const stop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    recorder.current?.end() // closing the assistant ends the session
    recorder.current = null
    setMenuOpen(false)
    stopPlayback()
    setStream((s) => {
      s?.getTracks().forEach((tr) => tr.stop())
      return null
    })
    setOn(false)
    setPhase("idle")
    setStartedAt(null)
  }, [stopPlayback])

  const perform = useCallback(
    (action: AssistantAction) => {
      if (action.type === "navigate") {
        if (action.page === "patient" && action.patient_id) {
          const query = new URLSearchParams()
          if (action.tab) query.set("tab", action.tab)
          if (action.call) query.set("call", "1")
          navigate(`/patients/${action.patient_id}${query.size ? `?${query}` : ""}`)
        } else navigate(action.page === "patients" ? "/" : `/${action.page}`)
        return
      }
      // Samvad Assistant chats open on that page; the rest on Conversations.
      if (action.type === "open_conversation") {
        navigate(action.kind === "agent" ? `/samvad-assistant?chat=${action.session_id}` : `/conversations?open=${action.session_id}`)
        return
      }
      if (action.type === "refresh") window.dispatchEvent(new Event(RECORDS_CHANGED)) // an open record reloads
      // The calendar at one appointment, with its details open.
      if (action.type === "show_appointment") {
        openCalendar(navigate, { appointmentId: action.appointment_id })
        return
      }
      // Queue actions belong to the patients page (home): open it first if needed.
      if (action.type !== "refresh" && pathRef.current !== "/") navigate("/")
      emitPageAction(action)
    },
    [navigate],
  )

  const start = useCallback(async () => {
    stop()
    unlock() // inside the key press, so the spoken replies are allowed to play
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const { signal } = ctrl
    setOn(true)
    setBubble(null)
    lastReply.current = ""
    echoUntil.current = 0
    setPhase("listening")
    history.current = [] // a new opening is a new session
    pendingCall.current = null
    const log = new ConversationRecorder()
    recorder.current = log
    let mic: MediaStream | null = null
    try {
      // Echo cancellation on, so the spoken reply isn't heard as the next question.
      mic = await openAudioInput() // the microphone chosen in the user menu
      if (signal.aborted) return
      setStream(mic)
      setStartedAt(Date.now())

      // Always listening: the next question is picked up while Samvad is still
      // thinking or speaking, and speaking over it interrupts (barge-in).
      let interruptHandler: ((partial: string) => void) | null = null
      const listen = () => {
        const heard = listenOnce({
          stream: mic!,
          language: "auto",
          signal,
          timeoutMs: SILENCE_MS,
          onPartial: (partial) => {
            // Only the doctor's own words replace what's on screen: a stray sound, or
            // Samvad's voice leaking into the microphone, never does.
            if (!substantive(partial)) return
            if (Date.now() < echoUntil.current && looksLikeEcho(partial, lastReply.current)) return
            setBubble({ kind: "question", text: partial })
            interruptHandler?.(partial)
          },
        })
        heard.catch(() => {}) // awaited below; avoid an unhandled rejection if the session stops first
        return heard
      }

      let nextQuestion = listen()
      for (;;) {
        setPhase("listening")
        const said = await nextQuestion
        if (signal.aborted) return
        if (!said) break // silence ends the conversation
        setBubble({ kind: "question", text: said.text })
        setPhase("thinking")
        const language = fromSarvamCode(said.language) ?? "en"
        log.add("user", said.text, language)

        // One request per question; an interruption cancels it.
        const request = new AbortController()
        const cancel = () => request.abort()
        signal.addEventListener("abort", cancel)
        let interrupted = false
        let speaking = ""
        interruptHandler = (partial) => {
          if (interrupted || looksLikeEcho(partial, speaking)) return
          interrupted = true
          request.abort()
          stopPlayback()
          setPhase("listening")
        }
        nextQuestion = listen() // start listening for the next question right away

        try {
          const page = document.getElementById("main")?.innerText ?? ""
          // The call asked about last turn goes with this question only, answered or not.
          const callAskedAbout = pendingCall.current
          pendingCall.current = null
          let out: Reply
          try {
            await loadMonth(new Date()) // at least this month's calendar, even before Consultations was opened
            const res = await api("/assistant", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                text: said.text,
                language,
                path: pathRef.current,
                page_text: page.replace(/\s+\n/g, "\n").slice(0, 5000),
                history: history.current,
                // The loaded appointments (synced from the backend), so Claude reads the calendar from here.
                calendar: calendarDigest(),
                pending_call: callAskedAbout,
              }),
              signal: request.signal,
              timeoutMs: 90_000, // tool-using voice turns
            })
            out = (await res.json()) as Reply
            pendingCall.current = out.pending_call ?? null
          } catch (err) {
            if (interrupted && (err as Error).name === "AbortError") continue // the new question takes over
            throw err
          }
          if (signal.aborted) return
          history.current = [...history.current, { role: "user" as const, text: said.text }, { role: "assistant" as const, text: out.reply }].slice(
            -MAX_HISTORY,
          )
          out.actions.forEach(perform)
          // The reply stays on screen until the doctor starts the next question.
          if (!interrupted) {
            lastReply.current = out.reply
            setBubble({ kind: "reply", text: out.reply })
          }
          if (out.ended || interrupted) {
            log.add("assistant", out.reply, language, interrupted)
            if (out.ended) break // e.g. a voice registration took over the microphone
            continue
          }

          // Speak the reply in the doctor's language when Samvad has a voice for it.
          const voiceLang = getLanguage(language).voice ? language : "en"
          try {
            const audio = await speak(out.reply, voiceLang)
            if (!interrupted && !signal.aborted) {
              speaking = out.reply
              setPhase("speaking")
              echoUntil.current = Number.POSITIVE_INFINITY
              try {
                await play(audio) // returns early if the doctor interrupts
              } finally {
                echoUntil.current = Date.now() + ECHO_TAIL_MS
              }
            }
          } catch {
            /* the reply is still shown */
          }
          log.add("assistant", out.reply, language, interrupted) // interrupted = cut off while speaking
          if (signal.aborted) return
        } finally {
          signal.removeEventListener("abort", cancel)
        }
      }
      stop()
    } catch (err) {
      if ((err as Error).name === "AbortError") return
      setPhase("error")
      setBubble({ kind: "error", text: t("assistant.voiceError") })
      mic?.getTracks().forEach((tr) => tr.stop())
      setStream(null)
    }
  }, [perform, play, stop, stopPlayback, t, unlock])

  // What Ctrl+Space (and the phone tab bar's voice button) does.
  const toggle = useCallback(() => {
    if (on) {
      stop()
      runClaimedShortcut() // with the New patient form open, hand straight over to its questions
    } else if (runClaimedShortcut()) return // e.g. the New patient form's voice questions
    else void start() // from the key press or tap, so the browser allows the microphone
  }, [on, start, stop])

  useEffect(() => registerVoiceToggle(toggle), [toggle])
  useEffect(() => setVoiceActive(on), [on])

  // Whether this press of the shortcut already toggled on its key-down, so its release doesn't.
  const pressHandled = useRef(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isShortcut(e)) {
        e.preventDefault()
        e.stopPropagation()
        // A held key repeats: once the Mac's (often short) repeat delay passes, the repeats would
        // close what the first press opened. One press, one toggle. (Not pressHandled here: a Mac
        // sends no key-up while Cmd is held, so a Cmd shortcut would never be let go.)
        if (e.repeat) return
        pressHandled.current = true
        toggle()
      } else if (on && e.key === "Escape") {
        stop()
      }
    }
    // macOS can take Control+Space's key-down for its input-source switch and pass on only the
    // key-up. Then the release does what the press would have. On other systems the press always
    // arrives, so only the Mac acts on a release.
    const onKeyUp = (e: KeyboardEvent) => {
      const s = parseShortcut(getSpeechSettings().voiceShortcut)
      if (!s || e.code !== s.code) return
      const missedPress = !pressHandled.current
      pressHandled.current = false
      if (missedPress && isMac && !isRecordingShortcut() && e.ctrlKey === s.ctrl && e.altKey === s.alt && e.shiftKey === s.shift && e.metaKey === s.meta) {
        e.preventDefault()
        toggle()
      }
    }
    // The window lost focus mid-press (e.g. another app took the keys): start the next press fresh.
    const onBlur = () => (pressHandled.current = false)
    // Capture phase: a focused control (e.g. the language Select) can't swallow Ctrl+Space.
    window.addEventListener("keydown", onKey, true)
    window.addEventListener("keyup", onKeyUp, true)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keydown", onKey, true)
      window.removeEventListener("keyup", onKeyUp, true)
      window.removeEventListener("blur", onBlur)
    }
  }, [on, stop, toggle])

  // The interpreter page has its own microphone; don't hold two at once.
  useEffect(() => {
    if (on && pathname === "/interpreter") stop()
    // The Samvad Assistant chat takes over voice: keep talking there, as chat text.
    if (on && pathname === "/samvad-assistant") {
      stop()
      window.setTimeout(() => runClaimedShortcut(), 0) // after the page has claimed Ctrl+Space
    }
  }, [on, pathname, stop])

  useEffect(() => () => abortRef.current?.abort(), [])

  if (!on && phase !== "error") return null

  const status = t(`assistant.phase.${phase}`)
  const orbState: VoiceOrbState = stream ? (phase === "idle" ? "listening" : phase) : "connecting"

  return (
    // On phones the orb stays above the tab bar.
    <div ref={bounds} className="pointer-events-none fixed inset-3 z-50 max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))]">
      <motion.div
        drag
        dragConstraints={bounds}
        dragMomentum={false}
        dragElastic={0}
        style={{ x, y }}
        onPointerDown={() => (dragged.current = false)}
        onDragStart={() => (dragged.current = true)}
        onDragEnd={() => localStorage.setItem(POS_KEY, JSON.stringify({ x: x.get(), y: y.get() }))}
        className="pointer-events-auto absolute end-6 bottom-6 flex touch-none flex-col items-end gap-2"
      >
        {bubble && (
          <div className="relative w-72 rounded-lg border bg-popover p-3 pe-8 text-sm text-popover-foreground shadow-lg">
            <p className="mb-1 text-[11px] font-medium text-muted-foreground">{status}</p>
            <p className={cn("max-h-40 overflow-y-auto break-words select-text", bubble.kind === "question" && "text-primary")}>{bubble.text}</p>
            <button
              type="button"
              onClick={stop}
              aria-label={t("assistant.close")}
              className="absolute top-2 end-2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
        {on && (
          <div className="flex flex-col items-center gap-1.5">
          {/* Clicking the orb (not dragging it) opens: view conversations / end conversation. */}
          <DropdownMenu open={menuOpen} onOpenChange={(open) => setMenuOpen(open && !dragged.current)}>
            <DropdownMenuTrigger
              render={
                <motion.button
                  type="button"
                  initial={reduced ? false : { opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  aria-label={`${status}. ${t("assistant.menu")}`}
                  title={`${status} · ${t("assistant.menu")}`}
                  className="size-20 cursor-grab rounded-full outline-none drop-shadow-lg focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
                />
              }
            >
              <LiveOrb level={level} state={orbState} className="size-full" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end" className="w-52">
              <DropdownMenuItem onClick={() => navigate("/conversations")}>
                <MessagesSquare />
                {t("assistant.viewConversations")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={stop}>
                <Square />
                {t("assistant.end")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <VoiceSessionChips state={orbState} startedAt={startedAt} />
          </div>
        )}
      </motion.div>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
    </div>
  )
}
