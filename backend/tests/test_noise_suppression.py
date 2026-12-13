"""Noise suppression before Sarvam's speech to text: online only, and never at the cost of speech.

Fakes stand in for Sarvam (recordings and the realtime socket) and the noise service (POST
/denoise, WS /ws/denoise). What must hold: cleaned audio reaches Sarvam when the service works;
any problem with it means the raw audio, exactly as without it; it never marks the app offline;
the offline path never touches it; and the local STT always gets the original audio.
"""

import asyncio
import base64
import dataclasses
import json
import time
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core import config, connectivity, local_speech, noise_suppression
from app.main import app
from app.services import speech_service, stream_service

client = TestClient(app)
LAN = {"host": "192.168.1.39", "sttPort": 8001, "ttsPort": 8006}
NOISE_URL = "http://noise.test:8000"
WAV = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 40  # a (tiny) cleaned WAV
END = b"<END>"


def teardown_function():
    app.dependency_overrides.clear()


@pytest.fixture
def noise_on(monkeypatch):
    """Noise suppression switched on (NOISE_SUPPRESSION_URL set); returns a settings changer."""

    def set_(**changes):
        s = dataclasses.replace(config.get_settings(), noise_suppression_url=NOISE_URL, **changes)
        monkeypatch.setattr(noise_suppression, "get_settings", lambda: s)

    set_()
    return set_


@pytest.fixture
def failures(monkeypatch):
    """Counts connectivity.report_failure calls (the app marking itself offline)."""
    calls = []
    real = connectivity.report_failure
    monkeypatch.setattr(connectivity, "report_failure", lambda: (calls.append(1), real())[1])
    return calls


# --- fakes: the noise service's file route and Sarvam's recording STT ----------------------------

@pytest.fixture
def denoise_http(monkeypatch):
    """Fake POST /denoise. Set state["answer"] to a Response, or to an exception to raise."""
    state = {"answer": httpx.Response(200, content=WAV, headers={"content-type": "audio/wav"}), "calls": []}

    def handler(request: httpx.Request) -> httpx.Response:
        state["calls"].append(request)
        if isinstance(state["answer"], Exception):
            raise state["answer"]
        return state["answer"]

    real = httpx.AsyncClient
    monkeypatch.setattr(noise_suppression.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    return state


@pytest.fixture
def sarvam_stt(monkeypatch):
    """Fake Sarvam recording STT: records the file it was given. Set state["raise"] to fail."""
    state = {"files": [], "raise": None}

    async def transcribe(*, file, **_):
        if state["raise"] is not None:
            raise state["raise"]
        state["files"].append(file)
        return SimpleNamespace(transcript="heard", language_code="hi-IN", language_probability=0.9)

    monkeypatch.setattr(speech_service, "sarvam", lambda: SimpleNamespace(speech_to_text=SimpleNamespace(transcribe=transcribe)))
    return state


def _transcribe(local=None):
    return asyncio.run(speech_service.transcribe(
        filename="a.webm", data=b"noisy-webm", content_type="audio/webm", mode="transcribe", language="hi", local=local,
    ))


# --- recordings (POST /api/stt) ------------------------------------------------------------------

def test_file_off_sends_the_original(denoise_http, sarvam_stt):
    assert _transcribe()["transcript"] == "heard"
    assert sarvam_stt["files"] == [("a.webm", b"noisy-webm", "audio/webm")]
    assert denoise_http["calls"] == []


def test_file_on_sends_the_cleaned_wav(noise_on, denoise_http, sarvam_stt):
    assert _transcribe()["transcript"] == "heard"
    assert sarvam_stt["files"] == [("audio.wav", WAV, "audio/wav")]
    form = denoise_http["calls"][0].content.decode("latin-1")
    assert str(denoise_http["calls"][0].url) == f"{NOISE_URL}/denoise"
    assert 'name="atten_lim_db"\r\n\r\n100\r\n' in form and 'name="output_sample_rate"\r\n\r\n16000\r\n' in form


@pytest.mark.parametrize("answer", [
    httpx.ConnectError("down"),
    httpx.ReadTimeout("slow"),
    httpx.Response(503, text="busy"),
    httpx.Response(200, content=b"not a wav"),
])
def test_file_any_noise_problem_sends_the_original(noise_on, denoise_http, sarvam_stt, failures, answer):
    denoise_http["answer"] = answer
    assert _transcribe()["transcript"] == "heard"
    assert sarvam_stt["files"] == [("a.webm", b"noisy-webm", "audio/webm")]
    assert failures == []  # the noise service being down is not the internet being down


@pytest.fixture
def offline(monkeypatch):
    async def down() -> bool:
        return False

    connectivity.reset()
    monkeypatch.setattr(connectivity, "_probe", down)


@pytest.fixture
def local_stt(monkeypatch):
    """The clinic's local STT: records the audio it was given."""
    heard = []

    async def transcribe(opts, *, data, language, filename="audio.wav", content_type="audio/wav"):
        heard.append((filename, data, content_type))
        return "local-heard"

    monkeypatch.setattr(local_speech, "transcribe", transcribe)
    return heard


def _local():
    return local_speech.LocalOptions(mode="auto", stt_url="http://192.168.1.39:8001", tts_url="", voice="female", decoder="ctc")


def test_file_offline_never_uses_noise_suppression(offline, noise_on, denoise_http, sarvam_stt, local_stt):
    assert _transcribe(_local())["transcript"] == "local-heard"
    assert denoise_http["calls"] == [] and sarvam_stt["files"] == []
    assert local_stt == [("a.webm", b"noisy-webm", "audio/webm")]


def test_file_local_fallback_gets_the_original(noise_on, denoise_http, sarvam_stt, local_stt):
    # Cleaned for Sarvam, then Sarvam can't be reached: the local STT hears the original recording.
    sarvam_stt["raise"] = httpx.ConnectError("no internet")
    assert _transcribe(_local())["transcript"] == "local-heard"
    assert len(denoise_http["calls"]) == 1
    assert local_stt == [("a.webm", b"noisy-webm", "audio/webm")]


# --- fakes: the noise service's live route and Sarvam's realtime socket --------------------------

class FakeNoiseWS:
    """Fake WS /ws/denoise. Cleaned audio is b"clean:" + the noisy chunk; "end" adds b"clean:tail".
    mode: ok | busy | stall (never answers) | drop (the send after `drop_after` chunks fails) |
    mute (after `drop_after` chunks it stops answering, "end" included)."""

    def __init__(self, mode="ok", drop_after=2):
        self.mode, self.drop_after = mode, drop_after
        self.sent: list = []
        self.closed = False
        self._out: asyncio.Queue = asyncio.Queue()
        self.transport = SimpleNamespace(abort=self._abort)

    def _abort(self):
        self.closed = True
        self._out.put_nowait(None)

    async def recv(self):
        if self.mode == "busy":
            return json.dumps({"type": "error", "message": "server busy: too many live streams"})
        return json.dumps({"type": "ready", "sample_rate": 16000, "format": "pcm_s16le", "channels": 1})

    async def send(self, m):
        if self.closed:
            raise ConnectionError("closed")
        if isinstance(m, bytes):
            if self.mode == "drop" and len(self.sent) >= self.drop_after:
                raise ConnectionError("connection lost")
            self.sent.append(m)
            if self.mode != "stall" and not (self.mode == "mute" and len(self.sent) > self.drop_after):
                await self._out.put(b"clean:" + m)
        elif m == "end" and self.mode != "mute":
            await self._out.put(b"clean:tail")
            await self._out.put(json.dumps({"type": "done"}))

    def __aiter__(self):
        return self._messages()

    async def _messages(self):
        while (m := await self._out.get()) is not None:
            yield m

    async def close(self):
        self._abort()


@pytest.fixture
def noise_ws(monkeypatch):
    """Fake websockets.connect for the noise service. Set state["mode"], state["connect"]."""
    state = {"mode": "ok", "connect": None, "made": [], "urls": [], "cancelled": False}

    async def connect(url, **_):
        state["urls"].append(url)
        if state["connect"] == "fail":
            raise OSError("connection refused")
        if state["connect"] == "slow":
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                state["cancelled"] = True
                raise
        ws = FakeNoiseWS(state["mode"])
        state["made"].append(ws)
        return ws

    monkeypatch.setattr(noise_suppression.websockets, "connect", connect)
    return state


class FakeUpstream:
    """Sarvam's realtime socket: records the audio it receives, ends the session on RealtimeEnd."""

    def __init__(self):
        self.audio: list[bytes] = []
        self._ended = asyncio.Event()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def send_realtime_audio_input(self, msg):
        self.audio.append(base64.b64decode(msg.audio))

    async def send_realtime_end(self, msg):
        self.audio.append(END)
        self._ended.set()

    async def send_realtime_config_update(self, msg):
        pass

    def __aiter__(self):
        return self._events()

    async def _events(self):
        await self._ended.wait()
        yield SimpleNamespace(event="session.end")


class Unreachable:
    async def __aenter__(self):
        raise httpx.ConnectError("no internet")

    async def __aexit__(self, *exc):
        return False


@pytest.fixture
def sarvam_live(monkeypatch):
    """Fake Sarvam realtime STT; state["up"] is the session's FakeUpstream. Set state["down"]."""
    state = {"up": None, "down": False}

    def connect(**_):
        if state["down"]:
            return Unreachable()
        state["up"] = FakeUpstream()
        return state["up"]

    async def verified(token):
        return "doctor-1"

    monkeypatch.setattr(stream_service, "sarvam", lambda: SimpleNamespace(speech_to_text_realtime_streaming=SimpleNamespace(connect=connect)))
    monkeypatch.setattr(stream_service, "settings", dataclasses.replace(stream_service.settings, sarvam_api_key="key"))
    monkeypatch.setattr(stream_service, "verify_token", verified)
    return state


CHUNKS = [bytes([65 + i]) * 3200 for i in range(4)]  # four 100 ms browser chunks: AAAA.., BBBB.., ...


def _session(chunks=CHUNKS, pause_after=None, pause_s=0.0, start=None):
    """One live session: start, the chunks, end. Returns (messages, seconds until "ready")."""
    with client.websocket_connect("/api/stt/stream") as ws:
        t0 = time.perf_counter()
        ws.send_text(json.dumps(start or {"type": "start", "token": "t", "language": "hi"}))
        ready = ws.receive_json()
        took = time.perf_counter() - t0
        for i, c in enumerate(chunks):
            ws.send_bytes(c)
            if pause_after is not None and i == pause_after:
                time.sleep(pause_s)
        ws.send_text(json.dumps({"type": "end"}))
        got = [ready]
        while (m := ws.receive_json())["type"] != "closed":
            got.append(m)
    return got, took


def _eventually(check, timeout=2.0):
    end = time.monotonic() + timeout
    while not check() and time.monotonic() < end:
        time.sleep(0.02)
    return check()


# --- live (WS /api/stt/stream) -------------------------------------------------------------------

def test_live_off_sends_raw_audio_as_before(sarvam_live, noise_ws):
    got, _ = _session()
    assert got[0] == {"type": "ready"}
    assert sarvam_live["up"].audio == [*CHUNKS, END]
    assert noise_ws["urls"] == []


def test_live_on_sends_cleaned_audio_and_the_tail_before_the_end(noise_on, sarvam_live, noise_ws, failures):
    got, _ = _session()
    assert got[0] == {"type": "ready"} and not [m for m in got if m["type"] == "error"]
    assert sarvam_live["up"].audio == [*(b"clean:" + c for c in CHUNKS), b"clean:tail", END]
    assert noise_ws["urls"] == [NOISE_URL.replace("http://", "ws://") + "/ws/denoise?sample_rate=16000&atten_lim_db=100"]
    assert _eventually(lambda: noise_ws["made"][0].closed)  # the service's stream slot is freed
    assert failures == []


@pytest.mark.parametrize("how", ["fail", "busy"])
def test_live_noise_unavailable_sends_raw_audio(noise_on, sarvam_live, noise_ws, failures, how):
    if how == "fail":
        noise_ws["connect"] = "fail"
    else:
        noise_ws["mode"] = "busy"
    got, _ = _session()
    assert got[0] == {"type": "ready"}
    assert sarvam_live["up"].audio == [*CHUNKS, END]
    assert all(ws.closed for ws in noise_ws["made"])
    assert failures == []


def test_live_slow_noise_service_does_not_hold_the_session(noise_on, sarvam_live, noise_ws):
    noise_on(noise_connect_timeout_s=0.3)
    noise_ws["connect"] = "slow"
    got, took = _session()
    assert got[0] == {"type": "ready"} and took < 2  # waited ~0.3 s, not the 10 s connect
    assert sarvam_live["up"].audio == [*CHUNKS, END]
    assert _eventually(lambda: noise_ws["cancelled"])


def test_live_noise_dropping_midway_continues_raw(noise_on, sarvam_live, noise_ws, failures):
    noise_ws["mode"] = "drop"  # the third chunk's send fails
    got, _ = _session()
    assert not [m for m in got if m["type"] == "error"]
    audio = sarvam_live["up"].audio
    assert audio[-1] == END
    assert sorted(audio[:-1]) == sorted([b"clean:" + CHUNKS[0], b"clean:" + CHUNKS[1], CHUNKS[2], CHUNKS[3]])
    assert noise_ws["made"][0].closed
    assert failures == []


def test_live_stalled_noise_service_continues_raw(noise_on, sarvam_live, noise_ws, monkeypatch, failures):
    monkeypatch.setattr(noise_suppression, "STALL_S", 0.1)
    noise_ws["mode"] = "stall"  # takes audio, never returns any
    got, _ = _session(pause_after=0, pause_s=0.3)
    # The first chunk went into the stalled service: it is sent raw once the stall is noticed,
    # so no speech is lost; from then on, raw audio.
    assert sarvam_live["up"].audio == [*CHUNKS, END]
    assert noise_ws["made"][0].closed
    assert failures == []


def test_live_service_silent_at_the_end_sends_what_it_held_raw(noise_on, sarvam_live, noise_ws, monkeypatch, failures):
    monkeypatch.setattr(noise_suppression, "END_FLUSH_S", 0.2)
    noise_ws["mode"] = "mute"  # answers the first 2 chunks, then nothing (no tail, no "done")
    got, _ = _session()
    assert not [m for m in got if m["type"] == "error"]
    # The two chunks it never answered go raw, in order, before the end: nothing is lost.
    assert sarvam_live["up"].audio == [*(b"clean:" + c for c in CHUNKS[:2]), CHUNKS[2] + CHUNKS[3], END]
    assert noise_ws["made"][0].closed
    assert failures == []


def test_unanswered_audio_is_bounded_and_matched_byte_for_byte():
    stream = noise_suppression.NoiseStream(FakeNoiseWS())
    for c in (b"a" * 10, b"b" * 10, b"c" * 10):
        stream._unanswered.append(c)
        stream._unanswered_bytes += len(c)
    stream._answered(15)  # all of "a", half of "b" came back cleaned
    assert stream.take_unanswered() == b"b" * 5 + b"c" * 10 and stream.take_unanswered() == b""


def test_live_sarvam_unreachable_falls_back_to_the_local_stt_as_before(offline_box, noise_on, sarvam_live, noise_ws):
    sarvam_live["down"] = True
    start = {"type": "start", "token": "t", "language": "hi", "languages": ["hi"], "offline": LAN}
    got, _ = _session(chunks=[], start=start)
    assert got[0] == {"type": "ready", "engine": "local"}
    assert _eventually(lambda: all(ws.closed for ws in noise_ws["made"]))


def test_live_offline_never_uses_noise_suppression(offline, offline_box, noise_on, sarvam_live, noise_ws):
    start = {"type": "start", "token": "t", "language": "hi", "languages": ["hi"], "offline": LAN}
    got, _ = _session(chunks=[], start=start)
    assert got[0] == {"type": "ready", "engine": "local"}
    assert noise_ws["urls"] == [] and sarvam_live["up"] is None


@pytest.fixture
def offline_box(monkeypatch):
    """A fake clinic speech box (health only; these sessions send no speech)."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "ok"})

    monkeypatch.setattr(local_speech, "_http", httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    local_speech._tts_loaded.clear()
