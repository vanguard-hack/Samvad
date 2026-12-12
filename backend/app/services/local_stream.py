"""Offline live speech to text: the same browser protocol as stream_service, on the local STT.

The local model (IndicConformer) transcribes whole recordings, not a live stream, and can't detect
the language. So this relay:
  1. finds utterances in the browser's 16 kHz PCM itself (an energy-based voice detector that
     adapts to the room's noise), sending speech_start / speech_end as Sarvam does,
  2. sends each utterance as a WAV to the local STT, in order, one at a time (the box queues anyway),
  3. answers with a "final" for each, its "language" as "<code>-IN" like Sarvam, and no confidence,
     so the page flags the speaker for the doctor to check.
There are no partial transcripts.

Language: a fixed language is used as is. With "auto", the page sends the two people's languages
("languages"); of those the local model can hear (it has no English), one is used for everything,
and with two, utterances alternate between them (conversations take turns), starting with the
first (the doctor). The doctor can swap a turn's speaker on the page, as with any unsure turn.
"""

import asyncio
import contextlib
import io
import json
import logging
import math
import struct
import time
import wave
from collections import deque
from datetime import UTC, datetime

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from app.core import languages, local_speech, metrics
from app.core.local_speech import LocalOptions

log = logging.getLogger("samvad")

SAMPLE_RATE = 16000
BYTES_PER_S = SAMPLE_RATE * 2
IDLE_TIMEOUT_S = 60
MAX_SESSION_S = 60 * 60

# Voice detection, per ~100 ms frame.
MIN_RMS = 0.012  # quietest level counted as speech (of full scale), whatever the room
NOISE_FACTOR = 3.0  # speech is this much louder than the room's noise floor
START_S = 0.2  # this much speech in a row starts an utterance
END_SILENCE_S = 0.8  # this much quiet ends it
PRE_ROLL_S = 0.3  # kept from before the start, so the first syllable isn't clipped
MIN_UTTERANCE_S = 0.4  # shorter: a cough or a click, dropped
MAX_UTTERANCE_S = 25.0  # longer: cut and transcribed, then the next part starts


def _rms(pcm: bytes) -> float:
    n = len(pcm) // 2
    if n == 0:
        return 0.0
    samples = struct.unpack(f"<{n}h", pcm[: n * 2])
    return math.sqrt(sum(x * x for x in samples) / n) / 32768.0


def to_wav(pcm: bytes) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm)
    return buf.getvalue()


class VoiceDetector:
    """Splits a PCM stream into utterances. feed() returns the events the frame caused, in order:
    ("start", None), ("end", pcm of the utterance)."""

    def __init__(self, noisy: bool = False) -> None:
        self.noise = MIN_RMS / 2
        self.factor = NOISE_FACTOR * (1.5 if noisy else 1.0)
        self.speaking = False
        self.voiced_s = 0.0
        self.silent_s = 0.0
        self.pre: deque[bytes] = deque()
        self.pre_s = 0.0
        self.utterance = bytearray()

    def _threshold(self) -> float:
        return max(MIN_RMS, self.noise * self.factor)

    def feed(self, pcm: bytes) -> list[tuple[str, bytes | None]]:
        events: list[tuple[str, bytes | None]] = []
        dur = len(pcm) / BYTES_PER_S
        if dur <= 0:
            return events
        level = _rms(pcm)
        loud = level >= self._threshold()
        if not self.speaking:
            if not loud:
                # Track the room's noise (slowly) only while nobody speaks.
                self.noise = 0.95 * self.noise + 0.05 * level
            self.pre.append(pcm)
            self.pre_s += dur
            while self.pre and self.pre_s - len(self.pre[0]) / BYTES_PER_S >= PRE_ROLL_S + START_S:
                self.pre_s -= len(self.pre.popleft()) / BYTES_PER_S
            self.voiced_s = self.voiced_s + dur if loud else 0.0
            if self.voiced_s >= START_S:
                self.speaking = True
                self.silent_s = 0.0
                self.utterance = bytearray(b"".join(self.pre))
                self.pre.clear()
                self.pre_s = 0.0
                events.append(("start", None))
            return events
        self.utterance += pcm
        self.silent_s = 0.0 if loud else self.silent_s + dur
        if self.silent_s >= END_SILENCE_S or len(self.utterance) / BYTES_PER_S >= MAX_UTTERANCE_S:
            events.append(("end", self._finish()))
        return events

    def flush(self) -> bytes | None:
        """The utterance in progress, if any (the client said "end")."""
        return self._finish() if self.speaking else None

    def _finish(self) -> bytes | None:
        pcm = bytes(self.utterance)
        self.speaking = False
        self.voiced_s = self.silent_s = 0.0
        self.utterance = bytearray()
        return pcm if len(pcm) / BYTES_PER_S >= MIN_UTTERANCE_S else None


class LanguagePicker:
    """Which language each utterance is transcribed in (see the module docstring)."""

    def __init__(self, requested: str | None, hints: list[str]) -> None:
        if requested and requested != "auto":
            candidates = [requested]
        else:
            candidates = []
            for code in hints:
                if code in languages.NAMES and local_speech.stt_code(code) and code not in candidates:
                    candidates.append(code)
        self.candidates = [c for c in candidates if local_speech.stt_code(c)]
        self.unsupported = [c for c in ([requested] if requested and requested != "auto" else hints) if not local_speech.stt_code(c)]
        self.turn = 0

    def next(self) -> str:
        code = self.candidates[self.turn % len(self.candidates)]
        self.turn += 1
        return code


def _hints(first: dict) -> list[str]:
    raw = first.get("languages")
    return [c for c in raw if isinstance(c, str)][:4] if isinstance(raw, list) else []


async def relay_local(ws: WebSocket, first: dict, local: LocalOptions) -> None:
    """One authenticated live session on the local STT (protocol: stream_service.run_live_transcription)."""

    async def fail(message: str, code: int = 1011) -> None:
        with contextlib.suppress(Exception):
            await ws.send_json({"type": "error", "message": message})
            await ws.close(code)

    requested = first.get("language") if isinstance(first.get("language"), str) else "auto"
    picker = LanguagePicker(requested, _hints(first))
    if not picker.candidates:
        names = ", ".join(languages.NAMES.get(c, c) for c in picker.unsupported) or "this language"
        what = "a language" if requested == "auto" and not picker.unsupported else names
        # 4400: a reconnect won't help; the page shows the message.
        return await fail(f"Offline speech recognition can't hear {what}", 4400)

    detector = VoiceDetector(noisy=isinstance(first.get("threshold"), (int, float)))
    queue: asyncio.Queue[bytes | None] = asyncio.Queue()
    counts = {"finals": 0, "audio_bytes": 0, "errors": 0}
    started, t_session = datetime.now(UTC), time.perf_counter()
    outcome, error_type = "ok", None

    async def transcriber() -> None:
        while (pcm := await queue.get()) is not None:
            language = picker.next()
            t = time.perf_counter()
            try:
                text = await local_speech.transcribe(local, data=to_wav(pcm), language=language)
            except HTTPException as exc:
                counts["errors"] += 1
                if exc.status_code == 503:  # the box is gone: tell the page (it reconnects, maybe online)
                    await ws.send_json({"type": "error", "message": str(exc.detail)})
                    raise
                continue  # one unreadable utterance never ends the session
            metrics.record(
                event_type="stage", operation="final_after_speech_end", provider="local_speech",
                duration_ms=(time.perf_counter() - t) * 1000, source_language=language, output_chars=len(text),
                request_bytes=len(pcm), tags=["live_stt", "utterance", "offline_speech"],
            )
            if text:
                counts["finals"] += 1
                await ws.send_json(
                    {"type": "final", "text": text, "language": f"{local_speech.stt_code(language)}-IN", "confidence": None}
                )

    async def pump_audio() -> None:
        while True:
            msg = await asyncio.wait_for(ws.receive(), timeout=IDLE_TIMEOUT_S)
            if msg["type"] == "websocket.disconnect":
                raise WebSocketDisconnect
            if msg.get("bytes"):
                chunk = msg["bytes"]
                counts["audio_bytes"] += len(chunk)
                for kind, pcm in detector.feed(chunk):
                    if kind == "start":
                        await ws.send_json({"type": "speech_start"})
                    else:
                        await ws.send_json({"type": "speech_end"})
                        if pcm:
                            queue.put_nowait(pcm)
            elif msg.get("text") and json.loads(msg["text"]).get("type") == "end":
                if detector.speaking:
                    await ws.send_json({"type": "speech_end"})
                    if (pcm := detector.flush()) is not None:
                        queue.put_nowait(pcm)
                return

    await ws.send_json({"type": "ready", "engine": "local"})
    audio_task = asyncio.create_task(pump_audio())
    stt_task = asyncio.create_task(transcriber())
    try:
        done, _ = await asyncio.wait({audio_task, stt_task}, return_when=asyncio.FIRST_COMPLETED, timeout=MAX_SESSION_S)
        if audio_task in done and audio_task.exception() is None:
            # Client said "end": finish what was heard (each utterance takes ~1.5 s per 5 s of speech).
            queue.put_nowait(None)
            with contextlib.suppress(asyncio.TimeoutError, Exception):
                await asyncio.wait_for(stt_task, timeout=15)
            with contextlib.suppress(Exception):
                await ws.send_json({"type": "closed"})
                await ws.close()
        elif audio_task in done and isinstance(audio_task.exception(), WebSocketDisconnect):
            outcome = "cancelled"
        elif stt_task in done and stt_task.exception() is not None:
            outcome, error_type = "error", type(stt_task.exception()).__name__
            with contextlib.suppress(Exception):
                await ws.close(1011)
        else:
            with contextlib.suppress(Exception):
                await ws.close()
    finally:
        for task in (audio_task, stt_task):
            task.cancel()
            with contextlib.suppress(BaseException):
                await task
        metrics.record(
            event_type="stage", operation="session", provider="local_speech", started=started,
            duration_ms=(time.perf_counter() - t_session) * 1000, outcome=outcome, error_type=error_type,
            request_bytes=counts["audio_bytes"], source_language=picker.candidates[0], engine="indicconformer",
            tags=["live_stt", "offline_speech"],
            meta={"finals": counts["finals"], "errors": counts["errors"], "audio_s": round(counts["audio_bytes"] / BYTES_PER_S, 1)},
        )
