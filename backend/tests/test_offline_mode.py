"""Offline mode: speech falls back to the clinic's local STT/TTS when the internet is down."""

import asyncio
import base64
import io
import json
import math
import struct
import time
import wave

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_user
from app.core import config, connectivity, local_speech, security
from app.main import app
from app.services import interpreter_service, local_stream, speech_service

client = TestClient(app)
LAN = {"host": "192.168.1.39", "sttPort": 8001, "ttsPort": 8006}


def signed_in():
    app.dependency_overrides[current_user] = lambda: "doctor-1"


def teardown_function():
    app.dependency_overrides.clear()


@pytest.fixture
def offline(monkeypatch):
    async def down() -> bool:
        return False

    connectivity.reset()
    monkeypatch.setattr(connectivity, "_probe", down)


@pytest.fixture
def box(monkeypatch):
    """A fake speech box on the LAN; records what it was asked."""
    seen: list[tuple[str, dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.url.path == "/health":
            if ":8006" in url:
                # The real box's answer shape.
                return httpx.Response(200, json={"status": "ok", "in_memory": ["en", "hi", "ta"],
                                                 "languages": {c: "downloaded" for c in ("en", "hi", "ta", "mr")}})
            return httpx.Response(200, json={"status": "ok"})
        if request.url.path == "/tts":
            body = json.loads(request.content)
            seen.append(("tts", {**body, "url": url}))
            return httpx.Response(200, content=b"RIFF-fake-wav", headers={"content-type": "audio/wav"})
        if request.url.path == "/transcribe":
            text = request.content.decode("latin-1")
            lang = text.split('name="lang"')[1].split("\r\n\r\n")[1].split("\r\n")[0]
            decoder = text.split('name="decoder"')[1].split("\r\n\r\n")[1].split("\r\n")[0]
            seen.append(("stt", {"lang": lang, "decoder": decoder, "url": url}))
            return httpx.Response(200, json={"text": f"heard-{lang}", "lang": lang})
        return httpx.Response(404)

    monkeypatch.setattr(local_speech, "_http", httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    local_speech._tts_loaded.clear()
    return seen


# --- languages -----------------------------------------------------------------------------------

def test_language_codes():
    assert local_speech.stt_code("hi") == "hi"
    assert local_speech.stt_code("gom") == "kok"
    assert local_speech.stt_code("bho") == "hi"  # heard as Hindi, as with Sarvam
    assert local_speech.stt_code("en") is None  # IndicConformer has no English
    assert local_speech.tts_code("or") is None  # not loaded on the box


def test_language_picker():
    assert local_stream.LanguagePicker("auto", ["en", "ta"]).candidates == ["ta"]  # English doctor: all Tamil
    p = local_stream.LanguagePicker("auto", ["hi", "ta"])
    assert [p.next() for _ in range(3)] == ["hi", "ta", "hi"]  # turns alternate, doctor first
    assert local_stream.LanguagePicker("auto", ["en"]).candidates == []
    assert local_stream.LanguagePicker("mr", ["hi", "ta"]).candidates == ["mr"]  # a fixed language wins


# --- settings: where the box is ------------------------------------------------------------------

def test_typed_address_must_be_on_the_local_network():
    opts = asyncio.run(local_speech.resolve({**LAN, "voice": "male", "decoder": "rnnt"}))
    assert (opts.stt_url, opts.tts_url, opts.voice, opts.decoder) == (
        "http://192.168.1.39:8001", "http://192.168.1.39:8006", "male", "rnnt")
    assert asyncio.run(local_speech.resolve({"host": "http://10.0.0.5:9000/x"})).stt_url == "http://10.0.0.5:8001"
    for bad in ("8.8.8.8", "user@192.168.1.39", "a b"):
        with pytest.raises(HTTPException) as e:
            asyncio.run(local_speech.resolve({"host": bad}))
        assert e.value.status_code == 400


def test_server_mode_overrides_the_browser(monkeypatch):
    base = config.get_settings()
    from dataclasses import replace

    monkeypatch.setattr(local_speech, "get_settings", lambda: replace(base, speech_mode="cloud"))
    opts = asyncio.run(local_speech.resolve({**LAN, "mode": "local"}))
    assert opts.mode == "cloud" and asyncio.run(local_speech.use_local(opts)) is False


# --- text to speech ------------------------------------------------------------------------------

def test_tts_uses_the_local_voice_when_offline(offline, box):
    signed_in()
    r = client.post("/api/tts", json={"text": "नमस्ते", "language": "hi", "offline": {**LAN, "voice": "male"}})
    assert r.status_code == 200 and r.content == b"RIFF-fake-wav"
    assert box[-1][0] == "tts" and box[-1][1]["lang"] == "hi" and box[-1][1]["speaker"] == "male"


def test_tts_offline_without_a_local_voice_is_a_clear_400(offline, box):
    signed_in()
    # Odia has a Sarvam voice but none on the box (and Marathi isn't loaded on this one): never a stand-in.
    for lang in ("or", "mr"):
        r = client.post("/api/tts", json={"text": "x", "language": lang, "offline": LAN})
        assert r.status_code == 400 and "No offline voice" in r.json()["detail"]


def test_tts_falls_back_when_sarvam_cannot_be_reached(monkeypatch, box):
    signed_in()

    class Unreachable:
        class text_to_speech:
            @staticmethod
            async def convert(**_):
                raise httpx.ConnectError("no route")

    monkeypatch.setattr(speech_service, "sarvam", lambda: Unreachable)
    r = client.post("/api/tts", json={"text": "hello", "language": "en", "offline": LAN})
    assert r.status_code == 200 and box[-1][1]["lang"] == "en"
    assert connectivity.snapshot()["online"] is False  # the next request goes local at once


def test_tts_cloud_mode_never_uses_the_box(offline, box, monkeypatch):
    signed_in()

    class Unreachable:
        class text_to_speech:
            @staticmethod
            async def convert(**_):
                raise httpx.ConnectError("no route")

    monkeypatch.setattr(speech_service, "sarvam", lambda: Unreachable)
    with pytest.raises(httpx.ConnectError):
        client.post("/api/tts", json={"text": "hello", "language": "en", "offline": {**LAN, "mode": "cloud"}})
    assert box == []


# --- speech to text (recordings) -----------------------------------------------------------------

def test_stt_recording_offline(offline, box):
    signed_in()
    files = {"audio": ("a.wav", b"RIFF....", "audio/wav")}
    r = client.post("/api/stt", files=files, data={"language": "ta", "offline": json.dumps(LAN)})
    assert r.status_code == 200 and r.json()["transcript"] == "heard-ta" and r.json()["language"] == "ta-IN"
    r = client.post("/api/stt", files=files, data={"language": "en", "offline": json.dumps(LAN)})
    assert r.status_code == 400 and "English" in r.json()["detail"]
    r = client.post("/api/stt", files=files, data={"language": "auto", "offline": json.dumps(LAN)})
    assert r.status_code == 400


# --- translation ---------------------------------------------------------------------------------

def test_interpreter_fails_fast_offline(offline, monkeypatch):
    signed_in()

    async def never(*_):
        raise AssertionError("Claude must not be called offline")

    monkeypatch.setattr(interpreter_service, "_claude", never)
    t = time.perf_counter()
    r = client.post("/api/interpreter/translate", json={"text": "x", "source": "hi", "target": "ta", "speaker": "doctor"})
    assert r.status_code == 503 and "internet" in r.json()["detail"] and time.perf_counter() - t < 2
    # Same language needs no translation, offline too.
    r = client.post("/api/interpreter/translate", json={"text": "x", "source": "hi", "target": "hi", "speaker": "doctor"})
    assert r.status_code == 200


# --- status --------------------------------------------------------------------------------------

def test_status(offline, box):
    signed_in()
    r = client.post("/api/speech/offline/status", json=LAN).json()
    assert r["internet"] is False and r["speech"] == "local"
    assert r["local"]["stt"] and r["local"]["tts"] and r["local"]["ttsLanguages"] == ["en", "hi", "ta"]
    assert "192.168" not in json.dumps(r)  # never echoes the address


def test_status_needs_sign_in():
    assert client.post("/api/speech/offline/status", json=LAN).status_code == 401


# --- live transcription --------------------------------------------------------------------------

def _frames(seconds: float, loud: bool) -> list[bytes]:
    frames = []
    for _ in range(int(seconds * 10)):  # 100 ms frames
        n = 1600
        if loud:
            samples = [int(8000 * math.sin(2 * math.pi * 220 * i / 16000)) for i in range(n)]
        else:
            samples = [0] * n
        frames.append(struct.pack(f"<{n}h", *samples))
    return frames


def test_voice_detector_finds_utterances():
    d = local_stream.VoiceDetector()
    events = []
    for f in _frames(1, False) + _frames(1.5, True) + _frames(1, False) + _frames(0.1, True) + _frames(1, False):
        events += d.feed(f)
    kinds = [k for k, _ in events]
    assert kinds == ["start", "end"]  # the 100 ms blip never starts an utterance
    pcm = events[1][1]
    assert pcm is not None and 1.5 <= len(pcm) / 32000 <= 2.7
    wav = wave.open(io.BytesIO(local_stream.to_wav(pcm)))
    assert wav.getframerate() == 16000 and wav.getnchannels() == 1


def test_live_stream_runs_on_the_box_offline(offline, box, monkeypatch):
    async def verified(token):
        return "doctor-1"

    from app.services import stream_service

    monkeypatch.setattr(stream_service, "verify_token", verified)
    with client.websocket_connect("/api/stt/stream") as ws:
        ws.send_text(json.dumps({"type": "start", "token": "t", "language": "auto", "languages": ["hi", "ta"], "offline": LAN}))
        assert ws.receive_json() == {"type": "ready", "engine": "local"}
        for f in _frames(0.5, False) + _frames(1, True) + _frames(1, False) + _frames(1, True) + _frames(1, False):
            ws.send_bytes(f)
        ws.send_text(json.dumps({"type": "end"}))
        got = []
        while (m := ws.receive_json())["type"] != "closed":
            got.append(m)
    finals = [m for m in got if m["type"] == "final"]
    assert [m["text"] for m in finals] == ["heard-hi", "heard-ta"]
    assert finals[0]["language"] == "hi-IN" and finals[0]["confidence"] is None
    assert [m["type"] for m in got if m["type"].startswith("speech")] == ["speech_start", "speech_end"] * 2


def test_live_stream_offline_english_only_is_refused(offline, box, monkeypatch):
    async def verified(token):
        return "doctor-1"

    from app.services import stream_service

    monkeypatch.setattr(stream_service, "verify_token", verified)
    with client.websocket_connect("/api/stt/stream") as ws:
        ws.send_text(json.dumps({"type": "start", "token": "t", "language": "en", "offline": LAN}))
        m = ws.receive_json()
    assert m["type"] == "error" and "English" in m["message"]


# --- sign-in while Supabase is unreachable -------------------------------------------------------

def _token(exp: float) -> str:
    claims = base64.urlsafe_b64encode(json.dumps({"exp": exp}).encode()).decode().rstrip("=")
    return f"h.{claims}.s"


def test_confirmed_token_keeps_working_offline_until_it_expires(monkeypatch):
    up = {"on": True}

    def handler(request):
        if not up["on"]:
            raise httpx.ConnectError("offline")
        if request.url.path == "/rest/v1/rpc/is_clinic_staff":
            return httpx.Response(200, json=True)
        return httpx.Response(200, json={"id": "u1"})

    monkeypatch.setattr(security, "_client", httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(security, "_cache", {})
    monkeypatch.setattr(security, "_confirmed", {})
    monkeypatch.setattr(security, "get_settings", lambda: config.Settings(
        sarvam_api_key="", supabase_url="https://db.example.supabase.co", supabase_publishable_key="pk", cors_origins=()
    ))
    good, expired, unknown = _token(time.time() + 600), _token(time.time() - 1), _token(time.time() + 600) + "x"
    assert asyncio.run(security.verify_token(good)) == "u1"
    assert asyncio.run(security.verify_token(expired)) == "u1"
    up["on"] = False
    security._cache.clear()
    assert asyncio.run(security.verify_token(good)) == "u1"
    for token in (expired, unknown):  # expired, or never confirmed: refused
        with pytest.raises(HTTPException) as e:
            asyncio.run(security.verify_token(token))
        assert e.value.status_code == 503
