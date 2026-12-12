/**
 * Records a whole Interpreter session: the room (both people, through the microphone) mixed with
 * Samvad's own spoken translations. The microphone's echo cancellation removes Samvad's voice from
 * the room sound, so each translation clip is added to the mix directly as it plays.
 *
 * Memory only until the session is saved under the patient. A browser that can't record
 * (no MediaRecorder) still interprets; the session is then saved without a recording.
 */

/** What this browser can record, best first: Chrome and Firefox take Opus in WebM, Safari MP4. */
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]

export class SessionRecorder {
  private context: AudioContext | null = null
  private mix: MediaStreamAudioDestinationNode | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private mic: MediaStreamAudioSourceNode | null = null
  private clips = new Set<AudioBufferSourceNode>()

  static supported() {
    return typeof MediaRecorder !== "undefined" && typeof AudioContext !== "undefined"
  }

  /** Starts recording the room from `stream` (the interpreter's microphone). */
  start(stream: MediaStream) {
    this.stop()
    if (!SessionRecorder.supported()) return
    try {
      const context = new AudioContext()
      const mix = context.createMediaStreamDestination()
      const mic = context.createMediaStreamSource(stream)
      mic.connect(mix)
      const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
      const recorder = new MediaRecorder(mix.stream, type ? { mimeType: type, audioBitsPerSecond: 32_000 } : undefined)
      this.chunks = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.chunks.push(e.data)
      }
      recorder.start(1000) // a chunk a second: a crash mid-session still leaves what came before
      void context.resume()
      Object.assign(this, { context, mix, mic, recorder })
    } catch {
      this.release() // can't record here: the session still runs, saved without a recording
    }
  }

  get recording() {
    return this.recorder?.state === "recording"
  }

  /** Adds one of Samvad's spoken translations to the recording, as it starts playing. */
  async addClip(blob: Blob) {
    const { context, mix } = this
    if (!context || !mix || !this.recording) return
    try {
      const buffer = await context.decodeAudioData(await blob.arrayBuffer())
      if (this.context !== context) return // stopped meanwhile
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(mix)
      source.onended = () => this.clips.delete(source)
      this.clips.add(source)
      source.start()
    } catch {
      // an undecodable clip: the room recording carries on without it
    }
  }

  /** Samvad's voice was stopped: the clip stops in the recording too, so it holds what was heard. */
  stopClips() {
    this.clips.forEach((s) => {
      try {
        s.stop()
      } catch {
        // not started or already ended
      }
    })
    this.clips.clear()
  }

  /** Ends the recording: the whole session as one audio file, or null if nothing was recorded. */
  async finish(): Promise<Blob | null> {
    const recorder = this.recorder
    if (!recorder) return null
    const type = recorder.mimeType || "audio/webm"
    if (recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        recorder.addEventListener("stop", () => resolve(), { once: true })
        recorder.stop()
      })
    }
    const blob = this.chunks.length ? new Blob(this.chunks, { type: type.split(";")[0] }) : null
    this.release()
    return blob
  }

  /** Drops the recording without saving it. */
  stop() {
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop()
    this.release()
  }

  private release() {
    this.clips.clear()
    this.mic?.disconnect()
    void this.context?.close().catch(() => {})
    this.context = null
    this.mix = null
    this.mic = null
    this.recorder = null
    this.chunks = []
  }
}
