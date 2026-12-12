"""Live speech to text: relays browser PCM audio to Sarvam's realtime socket."""

import asyncio
import base64
import contextlib
import json
import logging
import time
from datetime import UTC, datetime

from fastapi import HTTPException, WebSocket, WebSocketDisconnect
from sarvamai import RealtimeAudioInput, RealtimeConfigUpdate, RealtimeEnd

from app.core import connectivity, languages, local_speech, metrics, noise_suppression
from app.core.local_speech import LocalOptions
from app.core.noise_suppression import NoiseStream
from app.core.sarvam import sarvam, settings
from app.core.security import verify_token
from app.services.local_stream import relay_local

log = logging.getLogger("samvad")

# Pay-as-you-go allows 20 concurrent streaming sockets per account; stay under it.
_streams = asyncio.Semaphore(settings.max_streams)
# One doctor can't take every slot: a few sockets each (interpreter + intake + a reconnect).
MAX_STREAMS_PER_USER = 3
_per_user: dict[str, int] = {}
# The browser sends audio (silence when muted) about every 100 ms, so a quiet socket is dead.
IDLE_TIMEOUT_S = 60
# Long consultations reconnect after this (the client reconnects on close); it also bounds how
# long a stream outlives the sign-in token it started with.
MAX_SESSION_S = 60 * 60


async def run_live_transcription(ws: WebSocket) -> None:
    """Browser protocol:
    1. client → {"type": "start", "token": <supabase access token>, "language": "auto"|"hi"|…}
       (the token goes in a message, never in the URL, so it can't land in logs)
    2. server → {"type": "ready"}
    3. client → binary frames: 16 kHz mono 16-bit little-endian PCM, ~100 ms each
       server → {"type": "partial"|"final", "text", "language"} and {"type": "speech_start"|"speech_end"}
       ("final" also carries "confidence": how sure Sarvam is of the detected language, with "auto")
    4. client → {"type": "end"}; server flushes the last transcript, then {"type": "closed"}
    Errors: {"type": "error", "message"} then close.
    """
    await ws.accept()

    async def fail(message: str, code: int = 1011) -> None:
        with contextlib.suppress(Exception):
            await ws.send_json({"type": "error", "message": message})
            await ws.close(code)

    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
        if first.get("type") != "start":
            raise ValueError
        user_id = await verify_token(str(first.get("token", "")))
    except HTTPException as exc:
        return await fail(str(exc.detail), 4401)
    except (asyncio.TimeoutError, ValueError, WebSocketDisconnect, KeyError, TypeError):
        return await fail("Bad start message", 4400)

    # Offline mode (Settings → Offline mode, or the server's LOCAL_STT_URL): the clinic's local STT
    # when the internet is down. The start message may carry "offline" (schemas.speech.OfflinePrefs)
    # and "languages" (the two people's languages, see local_stream).
    try:
        prefs = first.get("offline") if isinstance(first.get("offline"), dict) else None
        local = await local_speech.resolve(prefs)
        go_local = await local_speech.use_local(local)
    except HTTPException as exc:
        return await fail(str(exc.detail), 4400)
    if not go_local and not settings.sarvam_api_key:
        if not local.configured or local.mode == "cloud":
            return await fail("Speech service is not configured")
        go_local = True  # no Sarvam key at all: the local services are the only speech there is
    if not go_local and _streams.locked():
        return await fail("Too many live sessions, try again shortly", 4429)
    if _per_user.get(user_id, 0) >= MAX_STREAMS_PER_USER:
        return await fail("Too many live sessions open in your account; close one and try again", 4429)
    _per_user[user_id] = _per_user.get(user_id, 0) + 1
    try:
        # A WebSocket bypasses the HTTP middleware: give the session its own performance context.
        with metrics.new_context("stt_stream", "session"):
            metrics.bind_user(user_id, str(first.get("token", "")))
            if go_local:
                await relay_local(ws, first, local)
            else:
                await _relay(ws, first, local)
    finally:
        _per_user[user_id] -= 1
        if _per_user[user_id] <= 0:
            del _per_user[user_id]


async def _noise_ready(opening: asyncio.Task, since: float) -> NoiseStream | None:
    """The session's noise suppression, if it connected within NOISE_CONNECT_TIMEOUT_S of `since`
    (it connects while Sarvam does); otherwise None, and the session sends raw audio."""
    left = noise_suppression.connect_timeout() - (time.perf_counter() - since)
    done, _ = await asyncio.wait({opening}, timeout=max(0.0, left))
    if opening in done and not opening.cancelled():
        return opening.result()  # NoiseStream.open never raises; None when it didn't connect
    opening.cancel()  # too slow: open() drops its connection when cancelled
    return None


async def _close_noise(opening: asyncio.Task | None, noise: NoiseStream | None) -> None:
    """Session over: free the noise service's stream slot (never raises)."""
    if opening is not None:
        if not opening.done():
            opening.cancel()  # still connecting: open() drops its connection when cancelled
        elif not opening.cancelled() and (orphan := opening.result()) is not None and orphan is not noise:
            await orphan.close()  # connected, but the session never took it (Sarvam failed first)
    if noise is not None:
        await noise.close()


async def _relay(ws: WebSocket, first: dict, local: LocalOptions | None = None) -> None:
    """Relays one authenticated live session to Sarvam (see run_live_transcription).

    If Sarvam can't be reached before the session is ready, it continues on the local STT
    (offline mode); if the connection drops later, the page reconnects and gets the local STT then.
    """

    mode = first.get("mode") if first.get("mode") in ("transcribe", "codemix") else "transcribe"
    language_code = languages.stt_stream_code(first.get("language"))
    # "Noisy room" in Settings: Sarvam needs louder, clearer speech before it counts as speech.
    threshold = first.get("threshold")
    threshold = str(threshold) if isinstance(threshold, (int, float)) and 0.3 <= threshold <= 0.9 else None
    # With "auto", Sarvam's detected language is sticky: it re-detects after each utterance only
    # when re-armed. The next speaker may use another language (the interpreter), so re-arm.
    rearm = language_code == "auto"
    # Performance: the session, Sarvam's connect time, and per utterance the wait from the end of
    # speech to its final transcript (the delay before the interpreter can start translating).
    counts = {"partials": 0, "finals": 0, "audio_bytes": 0}
    started, t_session = datetime.now(UTC), time.perf_counter()
    speech_end: float | None = None
    outcome, error_type = "ok", None
    ready = False
    fallback = False
    # Noise suppression (online only, this path): connects while Sarvam does; see pump_audio below.
    noise: NoiseStream | None = None
    noise_opening: asyncio.Task | None = None
    async with _streams:
        t_connect = time.perf_counter()
        if noise_suppression.enabled():
            noise_opening = asyncio.create_task(NoiseStream.open())
        try:
            async with sarvam().speech_to_text_realtime_streaming.connect(
                language_code=language_code,
                model=settings.stt_model,
                mode=mode,
                stream_type="fast",
                encoding="linear16",
                sample_rate="16000",
                threshold=threshold,
            ) as upstream:
                metrics.record(event_type="stage", operation="connect", provider="sarvam",
                               duration_ms=(time.perf_counter() - t_connect) * 1000, source_language=language_code,
                               tags=["live_stt", "cold_start"])
                if noise_opening is not None:
                    noise = await _noise_ready(noise_opening, t_connect)
                await ws.send_json({"type": "ready"})
                ready = True
                ending = asyncio.Event()

                async def to_sarvam(chunk: bytes) -> None:
                    # Sarvam rejects frames over 500 ms (16 000 bytes); split defensively.
                    for i in range(0, len(chunk), 16000):
                        await upstream.send_realtime_audio_input(
                            RealtimeAudioInput(audio=base64.b64encode(chunk[i : i + 16000]).decode())
                        )

                async def forward_clean() -> None:
                    # Noise suppression's cleaned audio on to Sarvam. A noise problem just ends this
                    # (noise.alive turns False, pump_audio sends raw audio); a Sarvam error is raised.
                    async for clean in noise.cleaned():
                        await to_sarvam(clean)

                async def pump_audio() -> None:
                    # With noise suppression: browser audio → the service, forward_clean → Sarvam.
                    # Without it (off, or it failed): browser audio → Sarvam, as before.
                    forward = asyncio.create_task(forward_clean()) if noise is not None else None
                    try:
                        while True:
                            msg = await asyncio.wait_for(ws.receive(), timeout=IDLE_TIMEOUT_S)
                            if msg["type"] == "websocket.disconnect":
                                raise WebSocketDisconnect
                            if forward is not None and forward.done():
                                forward.result()  # Sarvam failed taking cleaned audio: as if sent here
                            if msg.get("bytes"):
                                chunk = msg["bytes"]
                                counts["audio_bytes"] += len(chunk)
                                if noise is None or not await noise.send(chunk):
                                    if noise is not None and (missed := noise.take_unanswered()):
                                        await to_sarvam(missed)  # what the failed service still held
                                    await to_sarvam(chunk)
                            elif msg.get("text") and json.loads(msg["text"]).get("type") == "end":
                                if forward is not None:
                                    # The service's last cleaned audio reaches Sarvam before its end.
                                    await noise.end()
                                    done, _ = await asyncio.wait({forward}, timeout=noise_suppression.END_FLUSH_S)
                                    if forward in done:
                                        forward.result()
                                    else:  # too slow: stop waiting, send what it still held raw
                                        forward.cancel()
                                        with contextlib.suppress(asyncio.CancelledError):
                                            await forward
                                    if missed := noise.take_unanswered():
                                        await to_sarvam(missed)
                                ending.set()
                                await upstream.send_realtime_end(RealtimeEnd())
                                return
                    finally:
                        if forward is not None:
                            forward.cancel()
                            with contextlib.suppress(BaseException):
                                await forward

                async def pump_results() -> None:
                    nonlocal speech_end
                    async for m in upstream:
                        event = getattr(m, "event", None)
                        if event == "transcript.partial":
                            counts["partials"] += 1
                            await ws.send_json({"type": "partial", "text": m.text, "language": getattr(m, "language", None)})
                        elif event == "transcript.final":
                            counts["finals"] += 1
                            if speech_end is not None:
                                metrics.record(
                                    event_type="stage", operation="final_after_speech_end", provider="sarvam",
                                    duration_ms=(time.perf_counter() - speech_end) * 1000,
                                    source_language=getattr(m, "language", None), output_chars=len(m.text or ""),
                                    tags=["live_stt", "utterance"],
                                )
                                speech_end = None
                            await ws.send_json(
                                {
                                    "type": "final",
                                    "text": m.text,
                                    "language": getattr(m, "language", None),
                                    "confidence": getattr(m, "language_confidence", None),
                                }
                            )
                            if rearm and not ending.is_set():
                                with contextlib.suppress(Exception):
                                    await upstream.send_realtime_config_update(RealtimeConfigUpdate(language_code="auto"))
                        elif event == "vad.speech_start":
                            await ws.send_json({"type": "speech_start"})
                        elif event == "vad.speech_end":
                            speech_end = time.perf_counter()
                            await ws.send_json({"type": "speech_end"})
                        elif event == "error":
                            log.warning("Sarvam stream error %s", m.code)
                            if m.is_fatal:
                                await ws.send_json({"type": "error", "message": "Speech service error"})
                                return
                        elif event == "session.end":
                            return

                audio_task = asyncio.create_task(pump_audio())
                results_task = asyncio.create_task(pump_results())
                done, pending = await asyncio.wait(
                    {audio_task, results_task}, return_when=asyncio.FIRST_COMPLETED, timeout=MAX_SESSION_S
                )
                if results_task in done and results_task.exception() is not None:
                    if connectivity.is_network_error(results_task.exception()):
                        connectivity.report_failure()  # the reconnect goes to the local STT
                if audio_task in done and audio_task.exception() is None:
                    # Client said "end": wait (briefly) for Sarvam's final transcript.
                    with contextlib.suppress(asyncio.TimeoutError):
                        await asyncio.wait_for(results_task, timeout=5)
                for task in (audio_task, results_task):
                    task.cancel()
                    with contextlib.suppress(BaseException):
                        await task
            with contextlib.suppress(Exception):
                await ws.send_json({"type": "closed"})
                await ws.close()
        except WebSocketDisconnect:
            outcome = "cancelled"  # the browser went away without "end"
            return
        except Exception as exc:  # noqa: BLE001 — upstream connect failures, bad key, rate limit
            outcome, error_type = "error", type(exc).__name__
            if connectivity.is_network_error(exc):
                connectivity.report_failure()
                if not ready and local is not None and local.configured and local.mode != "cloud":
                    log.warning("Sarvam unreachable (%s): live transcription on the local STT", error_type)
                    outcome, fallback = "fallback", True
            if not fallback:
                log.exception("Live transcription failed")
                with contextlib.suppress(Exception):
                    await ws.send_json({"type": "error", "message": "Speech service unavailable"})
                    await ws.close(1011)
        finally:
            await _close_noise(noise_opening, noise)
            metrics.record(
                event_type="stage", operation="session", provider="sarvam", started=started,
                duration_ms=(time.perf_counter() - t_session) * 1000, outcome=outcome, error_type=error_type,
                request_bytes=counts["audio_bytes"], source_language=language_code, engine=settings.stt_model,
                tags=["live_stt", f"mode_{mode}", "language_auto" if rearm else "language_fixed"],
                meta={"mode": mode, "partials": counts["partials"], "finals": counts["finals"],
                      "audio_s": round(counts["audio_bytes"] / 32000, 1)},
            )
    if fallback and local is not None:
        await relay_local(ws, first, local)
