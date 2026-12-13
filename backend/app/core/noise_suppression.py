"""Noise suppression in front of Sarvam's speech to text (online only).

The DeepFilterNet3 service from the noise-suppression branch (docs/noise-suppression/integration.md):
POST /denoise cleans a recording, WS /ws/denoise cleans live 16 kHz PCM. NOISE_SUPPRESSION_URL
switches it on; empty means off.

Nothing here raises to its callers: any problem (down, busy, slow, stalled, a bad answer) means the
raw audio goes to Sarvam, exactly as without noise suppression. Its failures never mark the
internet as down (core.connectivity is not told), because Sarvam itself may be reachable.
"""

import asyncio
import json
import logging
import time
from collections import deque
from collections.abc import AsyncIterator

import httpx
import websockets

from app.core import metrics
from app.core.config import get_settings

log = logging.getLogger("samvad")

SAMPLE_RATE = 16000  # what the browser sends and Sarvam is told (stream_service)
# Audio sent with nothing cleaned coming back for this long: the service has stalled.
STALL_S = 1.0
# At the end of a session: how long the service's last cleaned audio may take to arrive.
END_FLUSH_S = 1.5
# Unanswered noisy audio kept for replay (5 s at 16 kHz, 16-bit).
MAX_UNANSWERED_BYTES = 5 * 32000


def enabled() -> bool:
    return bool(get_settings().noise_suppression_url)


def connect_timeout() -> float:
    return get_settings().noise_connect_timeout_s


def _atten() -> str:
    return f"{get_settings().noise_atten_lim_db:g}"


def _record(operation: str, t0: float, outcome: str = "ok", error_type: str | None = None) -> None:
    metrics.record(
        event_type="stage", operation=operation, provider="noise_suppression",
        duration_ms=(time.perf_counter() - t0) * 1000, outcome=outcome, error_type=error_type,
        tags=["denoise"],
    )


async def clean_file(filename: str, data: bytes, content_type: str) -> tuple[str, bytes, str]:
    """A recording, cleaned, as (filename, data, content type) for Sarvam: a 16 kHz mono WAV.
    Off, or on any problem: the recording as it came."""
    s = get_settings()
    if not s.noise_suppression_url:
        return filename, data, content_type
    t0 = time.perf_counter()
    try:
        timeout = httpx.Timeout(s.noise_file_timeout_s, connect=s.noise_connect_timeout_s)
        async with httpx.AsyncClient(timeout=timeout) as client:
            r = await client.post(
                f"{s.noise_suppression_url}/denoise",
                files={"file": (filename, data, content_type)},
                data={"atten_lim_db": _atten(), "output_sample_rate": str(SAMPLE_RATE)},
            )
        r.raise_for_status()
        clean = r.content
        if len(clean) <= 44 or clean[:4] != b"RIFF" or clean[8:12] != b"WAVE":
            raise ValueError("not a WAV recording")
    except Exception as exc:  # noqa: BLE001 — whatever went wrong, the raw audio still works
        log.warning("Noise suppression skipped (%s): raw audio to speech to text", type(exc).__name__)
        _record("denoise_file", t0, "fallback", type(exc).__name__)
        return filename, data, content_type
    _record("denoise_file", t0)
    return "audio.wav", clean, "audio/wav"


def _abort(ws) -> None:
    """Drop a connection at once (frees the service's stream slot), without waiting."""
    try:
        ws.transport.abort()
    except Exception:  # noqa: BLE001
        pass


class NoiseStream:
    """One live session's audio through WS /ws/denoise: send() noisy PCM, cleaned() yields it back
    (about 30 ms later, not chunk for chunk). `alive` turns False for good on any problem; the
    caller then sends raw audio for the rest of the session."""

    def __init__(self, ws) -> None:
        self._ws = ws
        self.alive = True
        self._waiting_since: float | None = None  # audio sent, nothing cleaned back since then
        # Noisy audio the service hasn't answered yet (its output matches its input byte for
        # byte): if the stream fails, take_unanswered() hands it back to send raw, so a network
        # blip loses no speech.
        self._unanswered: deque[bytes] = deque()
        self._unanswered_bytes = 0

    @classmethod
    async def open(cls) -> "NoiseStream | None":
        """Connect and wait for the service's "ready"; None when off or on any problem.
        The caller bounds the wait (stream_service); cancelling drops the connection."""
        s = get_settings()
        if not s.noise_suppression_url:
            return None
        base = s.noise_suppression_url.replace("https://", "wss://", 1).replace("http://", "ws://", 1)
        url = f"{base}/ws/denoise?sample_rate={SAMPLE_RATE}&atten_lim_db={_atten()}"
        t0, ws = time.perf_counter(), None
        try:
            ws = await websockets.connect(
                url, open_timeout=s.noise_connect_timeout_s, close_timeout=1, max_size=None,
            )
            first = json.loads(await ws.recv())
            if not isinstance(first, dict) or first.get("type") != "ready":
                raise RuntimeError(str(first.get("message") if isinstance(first, dict) else first))
        except asyncio.CancelledError:
            if ws is not None:
                _abort(ws)
            raise
        except Exception as exc:  # noqa: BLE001 — down, busy (1013), bad answer: raw audio
            if ws is not None:
                _abort(ws)
            log.warning("Live noise suppression off for this session (%s)", type(exc).__name__)
            metrics.add_tags("denoise_fallback")
            _record("denoise_connect", t0, "fallback", type(exc).__name__)
            return None
        metrics.add_tags("denoise")
        _record("denoise_connect", t0)
        return cls(ws)

    def _fail(self, reason: str) -> None:
        if not self.alive:
            return
        self.alive = False
        _abort(self._ws)
        log.warning("Live noise suppression stopped (%s): raw audio for the rest of the session", reason)
        metrics.add_tags("denoise_dropped")

    async def send(self, pcm: bytes) -> bool:
        """True when the service took the audio; False: send it raw (the stream is no longer alive)."""
        if not self.alive:
            return False
        if self._waiting_since is not None and time.monotonic() - self._waiting_since > STALL_S:
            self._fail("stalled")
            return False
        try:
            await asyncio.wait_for(self._ws.send(pcm), STALL_S)
        except Exception as exc:  # noqa: BLE001
            self._fail(type(exc).__name__)
            return False
        if self._waiting_since is None:
            self._waiting_since = time.monotonic()
        self._unanswered.append(pcm)
        self._unanswered_bytes += len(pcm)
        while self._unanswered_bytes > MAX_UNANSWERED_BYTES:  # bounded, whatever the service does
            self._unanswered_bytes -= len(self._unanswered.popleft())
        return True

    def _answered(self, n: int) -> None:
        while n > 0 and self._unanswered:
            head = self._unanswered[0]
            if len(head) <= n:
                self._unanswered.popleft()
                self._unanswered_bytes -= len(head)
                n -= len(head)
            else:
                self._unanswered[0] = head[n:]
                self._unanswered_bytes -= n
                n = 0

    def take_unanswered(self) -> bytes:
        """The noisy audio sent but not answered (once): after a failure, send it raw."""
        rest = b"".join(self._unanswered)
        self._unanswered.clear()
        self._unanswered_bytes = 0
        return rest

    async def end(self) -> None:
        """The speaker is done: ask the service for its last cleaned audio, then "done"."""
        if not self.alive:
            return
        try:
            await asyncio.wait_for(self._ws.send("end"), STALL_S)
        except Exception as exc:  # noqa: BLE001
            self._fail(type(exc).__name__)

    async def cleaned(self) -> AsyncIterator[bytes]:
        """Cleaned PCM until the service says "done". Ends early on any problem (alive is then
        False); never raises."""
        try:
            async for msg in self._ws:
                if isinstance(msg, bytes):
                    self._waiting_since = None
                    self._answered(len(msg))
                    yield msg
                    continue
                data = json.loads(msg)
                if data.get("type") == "done":
                    self.alive = False  # finished, not failed: nothing more to send
                    self.take_unanswered()  # all of it came back cleaned
                    return
                if data.get("type") == "error":
                    self._fail(f"service error: {data.get('message')}")
                    return
        except Exception as exc:  # noqa: BLE001
            self._fail(type(exc).__name__)
            return
        self._fail("closed by the service")

    async def close(self) -> None:
        self.alive = False
        try:
            await asyncio.wait_for(self._ws.close(), 1)
        except asyncio.CancelledError:
            _abort(self._ws)
            raise
        except Exception:  # noqa: BLE001 — closing is best effort; never hold up the session
            _abort(self._ws)
