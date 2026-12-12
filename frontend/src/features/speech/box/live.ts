// Offline live speech to text in the browser: microphone -> voice detection -> one WAV per
// utterance -> the speech box. Same callbacks as the online stream (speech start/end, a final
// transcript per utterance), without partial transcripts.
//
// The box can't detect the language. A fixed language is used as is; with "auto", of the given
// languages (the doctor's first) those the box can hear are used, alternating per utterance when
// there are two (people take turns). The language comes back as "<code>-IN" like Sarvam's, with no
// confidence, so the interpreter flags the speaker for the doctor to check.
import { getLanguage } from "@/i18n/languages"
import { ApiError } from "@/lib/api"
import { startPcmCapture } from "../pcm-capture"
import { pcmToWav } from "../wav"
import { boxInterpret, boxSttCode, boxTranscribe, markUntranslated } from "./client"

const BYTES_PER_S = 32000 // 16 kHz, 16-bit mono
const MIN_RMS = 0.012
const NOISE_FACTOR = 3
const START_S = 0.2
const END_SILENCE_S = 0.8
const PRE_ROLL_S = 0.3
const MIN_UTTERANCE_S = 0.4
const MAX_UTTERANCE_S = 25

function rms(pcm: ArrayBuffer): number {
  const samples = new Int16Array(pcm)
  if (!samples.length) return 0
  let sum = 0
  for (const s of samples) sum += s * s
  return Math.sqrt(sum / samples.length) / 32768
}

/** Splits 16 kHz PCM into utterances by loudness, adapting to the room's noise. */
export class VoiceDetector {
  private noise = MIN_RMS / 2
  private factor: number
  speaking = false
  private voiced = 0
  private silent = 0
  private pre: ArrayBuffer[] = []
  private preS = 0
  private utterance: ArrayBuffer[] = []
  private utteranceS = 0

  constructor(noisy = false) {
    this.factor = NOISE_FACTOR * (noisy ? 1.5 : 1)
  }

  /** Events this frame caused: "start", then later "end" with the utterance (null if too short). */
  feed(pcm: ArrayBuffer): Array<{ type: "start" } | { type: "end"; pcm: ArrayBuffer[] | null }> {
    const dur = pcm.byteLength / BYTES_PER_S
    if (!dur) return []
    const level = rms(pcm)
    const loud = level >= Math.max(MIN_RMS, this.noise * this.factor)
    if (!this.speaking) {
      if (!loud) this.noise = 0.95 * this.noise + 0.05 * level
      this.pre.push(pcm)
      this.preS += dur
      while (this.pre.length && this.preS - this.pre[0].byteLength / BYTES_PER_S >= PRE_ROLL_S + START_S) {
        this.preS -= this.pre.shift()!.byteLength / BYTES_PER_S
      }
      this.voiced = loud ? this.voiced + dur : 0
      if (this.voiced >= START_S) {
        this.speaking = true
        this.silent = 0
        this.utterance = this.pre
        this.utteranceS = this.preS
        this.pre = []
        this.preS = 0
        return [{ type: "start" }]
      }
      return []
    }
    this.utterance.push(pcm)
    this.utteranceS += dur
    this.silent = loud ? 0 : this.silent + dur
    if (this.silent >= END_SILENCE_S || this.utteranceS >= MAX_UTTERANCE_S) return [{ type: "end", pcm: this.finish() }]
    return []
  }

  /** The utterance in progress (null if none or too short). */
  flush(): ArrayBuffer[] | null {
    return this.speaking ? this.finish() : null
  }

  private finish(): ArrayBuffer[] | null {
    const pcm = this.utterance
    const long = this.utteranceS >= MIN_UTTERANCE_S
    this.speaking = false
    this.voiced = this.silent = 0
    this.utterance = []
    this.utteranceS = 0
    return long ? pcm : null
  }
}

/** How much audio goes to the box at a time. */
export const CHUNK_S = 5

/**
 * Cuts the microphone into fixed 5-second recordings. A recording with no speech in it (every
 * 100 ms frame quieter than speech) is dropped, so silence never reaches the box.
 */
export class ChunkRecorder {
  private frames: ArrayBuffer[] = []
  private seconds = 0
  private voiced = false
  private chunkS: number
  constructor(chunkS = CHUNK_S) {
    this.chunkS = chunkS
  }

  /** Adds a frame. Returns "speech" when this chunk first hears speech, and the chunk when it is full. */
  feed(pcm: ArrayBuffer): { speech: boolean; chunk: ArrayBuffer[] | null; hadSpeech: boolean } {
    this.frames.push(pcm)
    this.seconds += pcm.byteLength / BYTES_PER_S
    let speech = false
    if (!this.voiced && rms(pcm) >= MIN_RMS) this.voiced = speech = true
    if (this.seconds < this.chunkS) return { speech, chunk: null, hadSpeech: this.voiced }
    return { speech, ...this.take() }
  }

  /** The partial chunk (stop), if it has speech and is long enough to transcribe. */
  flush(): { chunk: ArrayBuffer[] | null; hadSpeech: boolean } {
    return this.seconds >= MIN_UTTERANCE_S ? this.take() : { chunk: null, hadSpeech: this.take().hadSpeech }
  }

  private take() {
    const chunk = this.voiced ? this.frames : null
    const hadSpeech = this.voiced
    this.frames = []
    this.seconds = 0
    this.voiced = false
    return { chunk, hadSpeech }
  }
}

const log = (...args: unknown[]) => console.info("[samvad-box]", ...args)

/** Silence longer than this between two recordings with speech may mean the other person speaks. */
const TURN_GAP_S = 1.2

/** The languages to transcribe in, in turn order; throws when the box can hear none of them. */
export function boxLanguages(language: string, hints: string[]): string[] {
  const wanted = language && language !== "auto" ? [language] : hints
  const usable = [...new Set(wanted.filter((code) => boxSttCode(code)))]
  if (!usable.length) {
    const names = wanted.map((c) => getLanguage(c).englishName).join(", ")
    throw new ApiError(400, names ? `Offline speech recognition can't hear ${names}` : "Offline speech recognition needs a language")
  }
  return usable
}

type LiveOptions = {
  stream: MediaStream
  language: string
  hints: string[]
  noisy?: boolean
  muted?: () => boolean
  onSpeech?: (speaking: boolean) => void
  /** One utterance: its text, its language ("hi-IN"), and the WAV that was heard. */
  onFinal?: (text: string, language: string, audio: Blob) => void
  onError?: (error: Error) => void
  /**
   * The language to translate a chunk heard in `language` into. Then each chunk goes to the box's
   * interpreter (/interpreter: text, translation and voice in one call) instead of /transcribe.
   * Default: the other of two `hints`; none with one.
   */
  targetFor?: (language: string) => string | null
}

export type BoxSession = {
  /** Stop listening; resolves once what was already heard is transcribed. */
  stop: () => Promise<void>
  /** Stop at once, dropping anything not yet transcribed. */
  cancel: () => void
}

export async function startBoxLive({ stream, language, hints, muted, onSpeech, onFinal, onError, targetFor }: LiveOptions): Promise<BoxSession> {
  const languages = boxLanguages(language, hints)
  const recorder = new ChunkRecorder()
  const abort = new AbortController()
  let turn = 0
  let failed = false
  // The box has no interpreter (older box, or its port is wrong): transcribe only from then on.
  let noInterpreter = false
  const target = targetFor ?? ((code: string) => (hints.length === 2 ? (hints.find((h) => h !== code) ?? null) : null))
  // Chunks are transcribed one at a time, in order (the box handles one request at a time anyway).
  let queue: Promise<void> = Promise.resolve()
  log("listening, sending", CHUNK_S, "s chunks in", languages.join(" / "))

  // The language changes only when the other person may have started: after a pause. Someone who
  // talks on past 5 seconds keeps their language in the next recording.
  let chunkLanguage = languages[0]
  let clock = 0
  let lastLoud: number | null = null
  const transcribe = (pcm: ArrayBuffer[], code: string = chunkLanguage) => {
    queue = queue.then(async () => {
      if (abort.signal.aborted || failed) return
      const audio = pcmToWav(pcm)
      const started = performance.now()
      const into = noInterpreter ? null : target(code)
      try {
        let text = ""
        if (into) {
          try {
            // Same language (nothing to translate): the box's /interpreter still hears it.
            const out = await boxInterpret(audio, code, into, abort.signal, into === code ? false : undefined)
            text = out.text
            log(
              `chunk ${(audio.size / BYTES_PER_S).toFixed(1)} s (${code} -> ${into}) interpreted in ${Math.round(performance.now() - started)} ms:`,
              text ? `${text.length} chars, translation ${out.translation.length} chars (${out.route}), ${out.audio ? "with" : "no"} voice` : "no words",
              "box timings (s):", JSON.stringify(out.timings),
              ...(out.warnings.length ? ["warnings:", out.warnings.join("; ")] : []),
            )
          } catch (err) {
            if (abort.signal.aborted) throw err
            // This recording: the box's speech recognition alone, and translation as before. A box
            // with no interpreter at all (404) isn't asked again.
            if (err instanceof ApiError && (err.status === 404 || err.status === 405)) noInterpreter = true
            log("interpreter failed, transcribing only:", err instanceof Error ? err.message : err)
            text = await boxTranscribe(audio, code, abort.signal)
            // Shown as "Translation not available", never sent elsewhere to translate.
            if (text) markUntranslated(text, code, into)
          }
        } else {
          text = await boxTranscribe(audio, code, abort.signal)
          log(`chunk ${(audio.size / BYTES_PER_S).toFixed(1)} s (${code}) -> ${Math.round(performance.now() - started)} ms, ${text ? `"${text.length} chars"` : "no words"}`)
        }
        if (text && !abort.signal.aborted) onFinal?.(text, `${boxSttCode(code)}-IN`, audio)
      } catch (err) {
        if (abort.signal.aborted) return
        log("chunk failed:", err instanceof Error ? err.message : err)
        // One unreadable chunk never ends the session; an unreachable box does.
        if (err instanceof ApiError && err.status === 503) {
          failed = true
          onError?.(err)
        }
      }
    })
  }

  const stopCapture = await startPcmCapture(stream, (chunk) => {
    if (abort.signal.aborted) return
    const pcm = muted?.() ? new ArrayBuffer(chunk.byteLength) : chunk
    clock += pcm.byteLength / BYTES_PER_S
    const loud = rms(pcm) >= MIN_RMS
    const { speech, chunk: full } = recorder.feed(pcm)
    if (speech) {
      // First speech of this recording: a new turn after a pause, the same one if they talked on.
      if (lastLoud !== null && clock - lastLoud > TURN_GAP_S) turn += 1
      chunkLanguage = languages[turn % languages.length]
      onSpeech?.(true)
    }
    if (loud) lastLoud = clock
    if (full) {
      onSpeech?.(false)
      transcribe(full)
    }
  })

  return {
    stop: async () => {
      stopCapture()
      const { chunk, hadSpeech } = recorder.flush()
      if (hadSpeech) onSpeech?.(false)
      if (chunk) transcribe(chunk)
      await Promise.race([queue, new Promise((r) => window.setTimeout(r, 15_000))])
      abort.abort()
    },
    cancel: () => {
      stopCapture()
      abort.abort()
    },
  }
}

/** One utterance (listenOnce offline): resolves with its text and audio, or null on silence. */
export async function boxListenOnce({
  stream,
  language,
  timeoutMs,
  signal,
}: {
  stream: MediaStream
  language: string
  timeoutMs: number
  signal?: AbortSignal
}): Promise<{ text: string; audio: Blob; language: string | null } | null> {
  const [code] = boxLanguages(language, [])
  // The first 5-second recording with speech in it.
  const recorder = new ChunkRecorder()
  return new Promise((resolve, reject) => {
    let done = false
    let stop: (() => void) | null = null
    const finish = (value: { text: string; audio: Blob; language: string | null } | null, error?: unknown) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      stop?.()
      if (error) reject(error)
      else resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), timeoutMs)
    signal?.addEventListener("abort", () => finish(null, new DOMException("Aborted", "AbortError")))
    let capturing = true
    const heard = (pcm: ArrayBuffer[]) => {
      capturing = false
      stop?.()
      stop = null
      const audio = pcmToWav(pcm)
      boxTranscribe(audio, code, signal)
        .then((text) => finish(text ? { text, audio, language: `${boxSttCode(code)}-IN` } : null))
        .catch((err) => finish(null, err))
    }
    startPcmCapture(stream, (chunk) => {
      if (done || !capturing) return
      const { chunk: full } = recorder.feed(chunk)
      if (full) heard(full)
    })
      .then((s) => (done || !capturing ? s() : (stop = s)))
      .catch((err) => finish(null, err))
  })
}
