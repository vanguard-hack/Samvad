import { useTransform } from "motion/react"
import { useCallback, useEffect, useRef, useState } from "react"

import { useLiveTranscription } from "@/features/speech/use-live-transcription"
import { usePlayback } from "@/features/speech/use-playback"
import { getLanguage } from "@/i18n/languages"
import { speak } from "@/lib/api"
import { quietMs } from "@/features/settings/speech-settings"
import { useAudioInput, VOICE_CONSTRAINTS } from "@/features/speech/audio-input"
import { interpret, type Engine, translationUnavailable } from "./interpreter-api"
import { numbersToDigits } from "./numbers"
import { attributeSpeaker, otherRole, swappedLanguage, type LanguagePair, type Role } from "./speaker"
import { useMicLevel } from "./use-mic-level"

/**
 * translating → queued (translation shown, voice waiting its turn) → speaking → spoken.
 * silent = translated but not (fully) heard: voice stopped, session ended or voice failed.
 * shown = translated into a language Samvad has no voice for: the listener reads it.
 */
// The demo build kept the conversation in this browser's storage; sessions are now saved under the
// patient instead, so remove what it left behind (it held patient conversation text).
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i)
    if (key?.startsWith("samvad.demo.interpreter")) localStorage.removeItem(key)
  }
} catch {
  // storage blocked
}

export type TurnStatus = "translating" | "queued" | "speaking" | "spoken" | "silent" | "shown" | "failed"

export type Turn = {
  id: number
  speaker: Role
  /** False when the speaker was a guess (see attributeSpeaker): shown for the doctor to check. */
  sure: boolean
  /** Exactly what was heard, code-mixed English kept as spoken (Critical Rule 6). */
  text: string
  /** The language Sarvam detected (Samvad code), or null. */
  detected: string | null
  /** The language it is taken to be in (see attributeSpeaker): translated from, and labelled with. */
  language: string
  /** Both people's languages when this was said. */
  langs: LanguagePair
  /** The listener's language: the translation is in it and spoken in it. */
  target: string
  translation: string | null
  /** The translation as it is read aloud (numbers in words). */
  spoken: string | null
  engine: Engine | null
  status: TurnStatus
  /** Offline and nothing could translate it: "Translation not available" instead of Retry. */
  unavailable?: boolean
  at: number
  /** Said for a deaf patient: the translation is shown to them in large text, never spoken. */
  forDeaf?: boolean
  /** A deaf patient's turn read from their signs by the camera (unverified), never spoken. */
  fromSigns?: boolean
  /** That turn while the patient is still signing: its text grows as signs are read. */
  signing?: boolean
}

export type InterpreterPhase = "idle" | "connecting" | "listening" | "speaking" | "error"

/** After Samvad stops talking, the room may still carry its voice for a moment. */
const ECHO_TAIL_MS = 400
/*
 * Samvad speaks only after the person has been quiet for a while (about 2 s by default), so it
 * never cuts in while they pause mid-thought: Sarvam ends an utterance after 1 s of silence (its
 * default), then Samvad waits quietMs() longer (the "Pause before Samvad speaks" setting). Speech
 * that picks up again within it continues the same turn.
 */
/** The wait never runs longer than this, e.g. when background noise keeps the voice detection busy. */
const MAX_WAIT_MS = 15_000
/** A forgotten session stops listening (and streaming to Sarvam) after this much silence. */
export const IDLE_MINUTES = 3

/** Clear speech for transcription in a noisy clinic (voice-glow turns these off by default). */
const MIC_CONSTRAINTS: MediaTrackConstraints = VOICE_CONSTRAINTS

/** Resolves once `ready()` is true, or after `maxMs` at the latest. */
function waitUntil(ready: () => boolean, maxMs: number) {
  return new Promise<void>((resolve) => {
    const until = Date.now() + maxMs
    const check = () => (ready() || Date.now() > until ? resolve() : window.setTimeout(check, 100))
    check()
  })
}

/**
 * Live two-way interpreting between a doctor and a patient on one device.
 *
 * Both are heard through one microphone. Each utterance is transcribed and its speaker worked
 * out from the language it was spoken in. Everything one person says until they have been quiet
 * for about 2 seconds is one turn: it is translated as a whole into the other person's language
 * and spoken aloud then, in the order things were said. The microphone sends silence while
 * Samvad speaks: its translation is a valid sentence in the listener's language, so hearing it
 * would translate it straight back, in a loop. The doctor can stop the voice at any time to talk.
 *
 * The conversation lives in memory only and is gone when the page closes.
 *
 * With `deafPatient`, the patient can't hear and doesn't speak: everything heard is the doctor,
 * and each translation is shown to the patient (in large text, on the page) instead of spoken.
 * The patient answers in signs: while the doctor has the patient's side on (beginSigning), the
 * microphone sends silence and the camera's reading fills one patient turn (setSignedText); back on
 * the doctor's side (endSigning) that turn is translated for the doctor and shown, never spoken.
 */
export function useInterpreter(
  pair: LanguagePair,
  {
    deafPatient = false,
    onVoice,
    onVoiceStop,
  }: {
    deafPatient?: boolean
    /** Each of Samvad's spoken translations as it starts playing (the session recording adds it). */
    onVoice?: (blob: Blob) => void
    /** Samvad's voice was stopped early. */
    onVoiceStop?: () => void
  } = {},
) {
  // The chosen microphone, or this device's audio (a shared tab/screen); when it ends, so does the session.
  const endRef = useRef<(reason?: "idle" | "failed") => void>(() => {})
  const onInputEnded = useCallback(() => endRef.current(), [])
  const mic = useAudioInput({ constraints: MIC_CONSTRAINTS, allowDeviceAudio: true, onEnded: onInputEnded })
  const playback = usePlayback()
  const [active, setActive] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  // Memory only: a finished session is saved under the patient by the page.
  const [turns, setTurns] = useState<Turn[]>([])
  const voiceHooks = useRef({ onVoice, onVoiceStop })
  useEffect(() => {
    voiceHooks.current = { onVoice, onVoiceStop }
  }, [onVoice, onVoiceStop])
  const [speakingId, setSpeakingId] = useState<number | null>(null)
  const [voiceError, setVoiceError] = useState(false)
  const [pausedIdle, setPausedIdle] = useState(false)

  const activeRef = useRef(false)
  const deafRef = useRef(deafPatient)
  const pairRef = useRef(pair)
  const turnsRef = useRef<Turn[]>([])
  const speakingIdRef = useRef<number | null>(null)
  useEffect(() => {
    pairRef.current = pair
  }, [pair])
  useEffect(() => {
    deafRef.current = deafPatient
  }, [deafPatient])
  useEffect(() => {
    turnsRef.current = turns
  }, [turns])
  useEffect(() => {
    speakingIdRef.current = speakingId
  }, [speakingId])

  const nextId = useRef(1)
  const lastSpeaker = useRef<Role | null>(null)
  /** Which playback owns the microphone mute right now, and when the echo tail ends. */
  const voiceOwner = useRef<symbol | null>(null)
  const mutedUntil = useRef(0)
  /** Someone is speaking (Sarvam's voice activity): Samvad waits before talking over them. */
  const floorBusy = useRef(false)
  /** When someone last stopped speaking, and whether the current utterance picked up within quietMs(). */
  const lastVoiceAt = useRef(0)
  const continuing = useRef(false)
  /** The latest turn while it can still grow: the same person went on before Samvad spoke. */
  const openTurn = useRef<Turn | null>(null)
  /** Bumped to drop every voice still waiting (stop voice, replay, end). */
  const epoch = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  /** Spoken translations by turn, for replay. Memory only. */
  const audio = useRef(new Map<number, Blob>())
  /** Each turn's latest translation request: a newer one (swap, retry) replaces the older. */
  const requests = useRef(new Map<number, AbortController>())
  /** Turns whose speaker the doctor set by hand: Claude never re-attributes them. */
  const manual = useRef(new Set<number>())
  const idleTimer = useRef(0)
  /** Deaf patient, patient's side on: the microphone sends silence, signs are read instead. */
  const listenPaused = useRef(false)
  /** The patient's turn being signed now. */
  const signTurn = useRef<Turn | null>(null)

  const { play, stop: stopPlayback, unlock } = playback

  const update = useCallback((id: number, patch: Partial<Turn>) => {
    setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }, [])
  /** Moves a turn to `to` only from one of `from`, so a late event can't undo a newer state. */
  const setStatusIf = useCallback((id: number, from: TurnStatus[], to: TurnStatus) => {
    setTurns((ts) => ts.map((t) => (t.id === id && from.includes(t.status) ? { ...t, status: to } : t)))
  }, [])

  const muted = useCallback(() => listenPaused.current || voiceOwner.current !== null || Date.now() < mutedUntil.current, [])

  /** Plays one turn's translation with the microphone muted. */
  const playTurn = useCallback(
    async (id: number, blob: Blob, mine: number) => {
      if (mine !== epoch.current) {
        setStatusIf(id, ["queued"], "silent")
        return
      }
      if (openTurn.current?.id === id) openTurn.current = null // being said: more speech is a new turn
      const me = Symbol(id)
      voiceOwner.current = me
      setSpeakingId(id)
      setStatusIf(id, ["queued", "spoken", "silent"], "speaking")
      let heard = true
      voiceHooks.current.onVoice?.(blob)
      try {
        await play(blob) // returns early when the voice is stopped
      } catch {
        heard = false
        setVoiceError(true)
      } finally {
        // A newer playback may own the mute already: only the owner hands it back.
        if (voiceOwner.current === me) {
          voiceOwner.current = null
          mutedUntil.current = Date.now() + ECHO_TAIL_MS
          setSpeakingId(null)
        }
      }
      setStatusIf(id, ["speaking"], heard && mine === epoch.current ? "spoken" : "silent")
    },
    [play, setStatusIf],
  )

  /** Drops every voice still waiting and silences the current one. */
  const dropVoices = useCallback(() => {
    epoch.current += 1
    queue.current = Promise.resolve()
    stopPlayback()
    voiceHooks.current.onVoiceStop?.()
  }, [stopPlayback])

  /**
   * Plays after everything said before it. `voice` resolves to null when there is nothing to
   * play; `valid` says whether this voice is still the turn's latest translation.
   */
  const enqueue = useCallback(
    (id: number, voice: Promise<Blob | null>, { waitFloor, valid }: { waitFloor: boolean; valid?: () => boolean }) => {
      const mine = epoch.current
      queue.current = queue.current
        .then(async () => {
          const blob = await voice
          if (!blob) return
          if (waitFloor) {
            // Until the person has finished: nobody speaking, and quiet for a moment.
            await waitUntil(
              () => !activeRef.current || (!floorBusy.current && Date.now() - lastVoiceAt.current >= quietMs()),
              MAX_WAIT_MS,
            )
          }
          if (valid && !valid()) return // swapped or retried meanwhile: the newer translation plays instead
          await playTurn(id, blob, mine)
        })
        .catch(() => {}) // one failed turn must never stop the voices after it
    },
    [playTurn],
  )

  /**
   * Translates a turn (again) and, when `speakIt`, says it once everything before it was said.
   * With `detect`, Claude also decides which of the two languages it is in: a turn that speech
   * recognition put under the wrong person (Hindi heard as English) moves to the right one and is
   * translated for the other.
   */
  const translateTurn = useCallback(
    (turn: Turn, speakIt: boolean, detect = true) => {
      // A newer translation of this turn (after a swap or retry) replaces the older one,
      // which must never be shown or spoken.
      requests.current.get(turn.id)?.abort()
      const ctrl = new AbortController()
      requests.current.set(turn.id, ctrl)
      const current = () => requests.current.get(turn.id) === ctrl && !ctrl.signal.aborted
      audio.current.delete(turn.id)
      // For a deaf patient the avatar signs from English: a doctor already speaking English needs no translation.
      if (turn.forDeaf && turn.language === turn.target) {
        update(turn.id, { status: "shown", translation: turn.text, spoken: null, engine: null })
        return
      }
      update(turn.id, { status: "translating", translation: null, spoken: null, engine: null, unavailable: false })
      // Only when the turn is taken to be in one of the two people's languages (not a third one heard),
      // and never for a deaf patient's visit: only the doctor speaks then.
      const detecting =
        detect && !turn.forDeaf && !manual.current.has(turn.id) && (turn.language === turn.langs.doctor || turn.language === turn.langs.patient)
      let target = turn.target
      let voiced = false
      const voice = (async (): Promise<Blob | null> => {
        let spoken: string
        try {
          const out = await interpret(turn.text, turn.language, turn.target, turn.speaker, ctrl.signal, detecting)
          if (!current()) return null
          spoken = out.spoken || out.text
          let moved: Partial<Turn> = {}
          if (detecting && out.language && out.language !== turn.language) {
            const speaker: Role | null = turn.langs.doctor === out.language ? "doctor" : turn.langs.patient === out.language ? "patient" : null
            if (speaker) {
              target = turn.langs[otherRole(speaker)]
              // Still flagged: language says who spoke only as far as each person sticks to their own.
              moved = { speaker, language: out.language, target, sure: false }
              if (openTurn.current?.id === turn.id) openTurn.current = { ...openTurn.current, ...moved }
              if (turnsRef.current.at(-1)?.id === turn.id) lastSpeaker.current = speaker
            }
          }
          // Never spoken in a stand-in voice: without a voice for the listener's language, it is read.
          // A deaf patient reads it too.
          voiced = getLanguage(target).voice && !turn.forDeaf
          // Claude writes digits; the backup translator may write an English number as a word.
          const shown = target === "en" ? numbersToDigits(out.text) : out.text
          // The speech box already voiced its own translation: keep its text so that voice is used.
          if (target === "en" && out.engine !== "box") spoken = numbersToDigits(spoken)
          update(turn.id, { ...moved, translation: shown, spoken, engine: out.engine, status: voiced ? "queued" : "shown" })
        } catch (err) {
          if (current()) update(turn.id, { status: "failed", unavailable: translationUnavailable(err) })
          return null
        }
        if (!voiced) return null
        try {
          const blob = await speak(spoken, target, { preprocess: true })
          if (!current()) return null
          audio.current.set(turn.id, blob)
          return blob
        } catch {
          if (current()) {
            setVoiceError(true)
            setStatusIf(turn.id, ["queued"], "silent")
          }
          return null
        }
      })()
      if (speakIt) enqueue(turn.id, voice, { waitFloor: true, valid: current })
      else void voice.then((blob) => blob && setStatusIf(turn.id, ["queued"], "silent"))
    },
    [enqueue, setStatusIf, update],
  )

  const resetIdle = useCallback(() => {
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(() => endRef.current("idle"), IDLE_MINUTES * 60_000)
  }, [])

  const onFinal = useCallback(
    (heard: string, language: string | null, confidence: number | null) => {
      if (!activeRef.current) return
      // Numbers stay numbers: speech recognition writes "take one tablet" for "take 1 tablet".
      const text = numbersToDigits(heard)
      resetIdle()
      floorBusy.current = false
      lastVoiceAt.current = Date.now()
      const langs = pairRef.current
      const deaf = deafRef.current
      // A deaf patient doesn't speak: whatever is heard is the doctor, in the doctor's language.
      const who = deaf
        ? { speaker: "doctor" as const, sure: true, detected: language, language: langs.doctor }
        : attributeSpeaker(language, confidence, langs, lastSpeaker.current)
      lastSpeaker.current = who.speaker
      const resumed = continuing.current
      continuing.current = false
      // The same person went on before Samvad spoke: one turn, translated again as a whole
      // (the newer translation replaces the older one, which is never spoken).
      const open = openTurn.current
      if (open && resumed && open.speaker === who.speaker) {
        const merged: Turn = { ...open, text: `${open.text} ${text}`, sure: open.sure && who.sure }
        openTurn.current = merged
        update(merged.id, { text: merged.text, sure: merged.sure })
        translateTurn(merged, true)
        return
      }
      const turn: Turn = {
        id: nextId.current++,
        speaker: who.speaker,
        sure: who.sure,
        text,
        detected: who.detected,
        language: who.language,
        langs,
        target: langs[otherRole(who.speaker)],
        translation: null,
        spoken: null,
        engine: null,
        status: "translating",
        at: Date.now(),
        forDeaf: deaf,
      }
      openTurn.current = turn
      setTurns((ts) => [...ts, turn])
      translateTurn(turn, true)
    },
    [resetIdle, translateTurn, update],
  )

  const onSpeech = useCallback(
    (speaking: boolean) => {
      if (speaking) {
        continuing.current = Date.now() - lastVoiceAt.current < quietMs()
        if (activeRef.current) resetIdle()
      } else {
        lastVoiceAt.current = Date.now()
      }
      floorBusy.current = speaking
    },
    [resetIdle],
  )

  // The connection is gone for good (reconnecting failed): end the session, keep the error shown.
  const onError = useCallback(() => endRef.current("failed"), [])
  // Offline, speech recognition can't detect the language: it gets both people's (the doctor's first).
  const offlineTarget = useCallback((code: string) => {
    const { doctor, patient } = pairRef.current
    if (deafRef.current) return patient || null
    return code === doctor ? patient || null : code === patient ? doctor || null : null
  }, [])
  const spokenLanguages = useCallback(
    () => (deafRef.current ? [pairRef.current.doctor] : [pairRef.current.doctor, pairRef.current.patient]),
    [],
  )
  const transcription = useLiveTranscription({
    language: "auto",
    mode: "codemix",
    reconnect: true,
    onFinal,
    onSpeech,
    muted,
    onError,
    languages: spokenLanguages,
    // Offline: each recording goes to the box's /interpreter with the listener's language, as in
    // Settings → Try it (doctor -> patient, patient -> doctor; a deaf patient's avatar reads English).
    targetFor: offlineTarget,
  })
  const { start: startTranscription, stop: stopTranscription, state: transcriptionState } = transcription

  /** Deaf patient: the patient's side. Opens their turn; the microphone sends silence meanwhile. False when no session runs. */
  const beginSigning = useCallback(() => {
    if (!activeRef.current) return false
    if (signTurn.current) return true
    listenPaused.current = true
    openTurn.current = null // the doctor's next words are a new turn
    floorBusy.current = false
    const langs = pairRef.current
    const turn: Turn = {
      id: nextId.current++,
      speaker: "patient",
      sure: true,
      text: "",
      detected: null,
      language: langs.patient, // the sign service writes English
      langs,
      target: langs.doctor,
      translation: null,
      spoken: null,
      engine: null,
      status: "shown",
      at: Date.now(),
      forDeaf: true,
      fromSigns: true,
      signing: true,
    }
    signTurn.current = turn
    lastSpeaker.current = "patient"
    setTurns((ts) => [...ts, turn])
    resetIdle()
    return true
  }, [resetIdle])

  /** The patient's sentence so far, as the camera reads it. */
  const setSignedText = useCallback(
    (text: string) => {
      const turn = signTurn.current
      if (!turn || text === turn.text) return
      signTurn.current = { ...turn, text }
      update(turn.id, { text })
      if (activeRef.current) resetIdle()
    },
    [resetIdle, update],
  )

  /** Back to the doctor: the patient's turn is finished, translated for the doctor and shown. */
  const endSigning = useCallback(() => {
    listenPaused.current = false
    const turn = signTurn.current
    signTurn.current = null
    if (!turn) return
    if (!turn.text.trim()) {
      setTurns((ts) => ts.filter((t) => t.id !== turn.id)) // nothing was read: no empty bubble
      return
    }
    update(turn.id, { signing: false })
    translateTurn({ ...turn, signing: false }, false, false)
  }, [translateTurn, update])

  /** Signs are being read: the session isn't idle. */
  const keepAlive = useCallback(() => {
    if (activeRef.current) resetIdle()
  }, [resetIdle])

  const start = useCallback(async () => {
    unlock() // inside the click, so the translations are allowed to play
    setVoiceError(false)
    setPausedIdle(false)
    const stream = await mic.start()
    if (!stream) return
    activeRef.current = true
    setActive(true)
    setStartedAt(Date.now())
    floorBusy.current = false
    mutedUntil.current = 0
    lastVoiceAt.current = 0
    continuing.current = false
    openTurn.current = null
    startTranscription(stream)
    resetIdle()
  }, [mic, resetIdle, startTranscription, unlock])

  const end = useCallback(
    (reason?: "idle" | "failed") => {
      endSigning() // a patient's turn being signed is kept
      activeRef.current = false
      setActive(false)
      setStartedAt(null)
      window.clearTimeout(idleTimer.current)
      dropVoices()
      if (reason !== "failed") stopTranscription() // a failed transcription has stopped already
      mic.stop()
      floorBusy.current = false
      openTurn.current = null
      if (reason === "idle") setPausedIdle(true)
    },
    [dropVoices, endSigning, mic, stopTranscription],
  )
  useEffect(() => {
    endRef.current = end
  }, [end])

  /** Stops Samvad's voice now (and anything waiting to be said), so someone can talk. */
  const stopVoice = useCallback(() => dropVoices(), [dropVoices])

  /** Plays a turn's translation again, or stops it if it is playing. */
  const replay = useCallback(
    (id: number) => {
      const turn = turnsRef.current.find((t) => t.id === id)
      if (!turn?.translation || turn.forDeaf || !getLanguage(turn.target).voice) return
      if (speakingIdRef.current === id) {
        dropVoices()
        return
      }
      dropVoices()
      setVoiceError(false)
      unlock()
      const cached = audio.current.get(id)
      const voice = cached
        ? Promise.resolve(cached)
        : speak(turn.spoken ?? turn.translation, turn.target, { preprocess: true }).then(
            (blob) => {
              audio.current.set(id, blob)
              return blob
            },
            () => {
              setVoiceError(true)
              return null
            },
          )
      enqueue(id, voice, { waitFloor: false })
    },
    [dropVoices, enqueue, unlock],
  )

  /** The doctor says the other person said this: translate it the other way and say it. */
  const swap = useCallback(
    (id: number) => {
      const turn = turnsRef.current.find((t) => t.id === id)
      if (!turn) return
      if (speakingIdRef.current === id) stopPlayback() // only this turn: the rest still play
      if (openTurn.current?.id === id) openTurn.current = null // swapped: no longer collecting words
      const speaker = otherRole(turn.speaker)
      const swapped: Turn = { ...turn, speaker, sure: true, language: swappedLanguage(turn, speaker), target: turn.langs[turn.speaker] }
      if (turnsRef.current.at(-1)?.id === id) lastSpeaker.current = speaker
      manual.current.add(id) // the doctor's word: never re-attributed by Claude
      update(id, { speaker, sure: true, language: swapped.language, target: swapped.target })
      translateTurn(swapped, activeRef.current, false)
    },
    [stopPlayback, translateTurn, update],
  )

  const retry = useCallback(
    (id: number) => {
      const turn = turnsRef.current.find((t) => t.id === id)
      if (turn) translateTurn(turn, activeRef.current)
    },
    [translateTurn],
  )

  /** Clears the conversation from memory (only between sessions). */
  const clear = useCallback(() => {
    if (activeRef.current) return
    dropVoices()
    requests.current.forEach((c) => c.abort())
    requests.current.clear()
    setTurns([])
    audio.current.clear()
    manual.current.clear()
    lastSpeaker.current = null
    openTurn.current = null
    signTurn.current = null
    listenPaused.current = false
    setPausedIdle(false)
  }, [dropVoices])

  useEffect(() => {
    const pending = requests.current
    return () => {
      activeRef.current = false
      epoch.current += 1 // a translation that arrives after leaving the page is never spoken
      window.clearTimeout(idleTimer.current)
      pending.forEach((c) => c.abort())
    }
  }, [])

  const micLevel = useMicLevel(active ? mic.stream : null)
  // The orb follows whoever is talking: the room, or Samvad's own voice.
  const level = useTransform([micLevel, playback.level], ([a, b]: number[]) => Math.max(a, b))

  const micFailed = mic.state === "denied" || mic.state === "unsupported" || mic.state === "error" || mic.state === "noAudio"
  const phase: InterpreterPhase =
    micFailed || transcriptionState === "error"
      ? "error"
      : mic.state === "requesting"
        ? "connecting"
        : !active
          ? "idle"
          : speakingId !== null
            ? "speaking"
            : transcriptionState === "listening"
              ? "listening"
              : "connecting"

  return {
    phase,
    active,
    turns,
    translating: turns.some((t) => t.status === "translating"),
    speakingId,
    startedAt,
    voiceError,
    pausedIdle,
    micState: mic.state,
    micSupported: mic.supported,
    stream: active ? mic.stream : null,
    level,
    start,
    end: () => end(),
    stopVoice,
    replay,
    swap,
    retry,
    clear,
    beginSigning,
    setSignedText,
    endSigning,
    keepAlive,
  }
}
