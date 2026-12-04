"""The doctor's voice Settings (voice, speed, volume) reach Sarvam, and bad values are refused."""

import base64
from collections import OrderedDict
from types import SimpleNamespace as NS

from fastapi.testclient import TestClient

from app.api.dependencies import current_user
from app.main import app
from app.services import intake_service, speech_service

client = TestClient(app)


def signed_in():
    app.dependency_overrides[current_user] = lambda: "doctor-1"


def teardown_function():
    app.dependency_overrides.clear()


def test_tts_passes_voice_settings(monkeypatch):
    signed_in()
    seen = {}

    async def fake(**kw):
        seen.update(kw)
        return b"RIFF"

    monkeypatch.setattr(speech_service, "synthesize", fake)
    body = {"text": "नमस्ते", "language": "hi", "speaker": "anand", "pace": 0.85, "loudness": 1.5}
    assert client.post("/api/tts", json=body).status_code == 200
    assert seen["speaker"] == "anand" and seen["pace"] == 0.85 and seen["loudness"] == 1.5


def test_tts_defaults_to_the_server_voice(monkeypatch):
    signed_in()
    seen = {}

    async def fake(**kw):
        seen.update(kw)
        return b"RIFF"

    monkeypatch.setattr(speech_service, "synthesize", fake)
    assert client.post("/api/tts", json={"text": "hello", "language": "en"}).status_code == 200
    assert seen["speaker"] is None and seen["loudness"] == 1.0


def test_tts_refuses_unknown_voice_and_out_of_range_values():
    signed_in()
    base = {"text": "hello", "language": "en"}
    assert client.post("/api/tts", json={**base, "speaker": "nobody"}).status_code == 422
    assert client.post("/api/tts", json={**base, "loudness": 3}).status_code == 422
    assert client.post("/api/tts", json={**base, "pace": 0.2}).status_code == 422


def test_intake_audio_follows_the_chosen_voice(monkeypatch):
    signed_in()
    calls = []

    async def to_language(text, language):
        return text

    async def convert(**kw):
        calls.append(kw)
        return NS(audios=[base64.b64encode(b"wav").decode()])

    monkeypatch.setattr(intake_service, "to_language", to_language)
    monkeypatch.setattr(intake_service, "_sarvam", lambda: NS(text_to_speech=NS(convert=convert)))
    monkeypatch.setattr(intake_service, "_audio_cache", OrderedDict())
    monkeypatch.setattr(intake_service, "_prompt_cache", {})
    key = next(iter(intake_service.PROMPTS.keys() - {"confirm"}))

    ask = lambda **v: client.post("/api/intake/prompt", json={"key": key, "language": "hi", **v})  # noqa: E731
    assert ask(speaker="anand", pace=1.0, loudness=1.5).status_code == 200
    assert ask(speaker="anand", pace=1.0, loudness=1.5).status_code == 200  # cached: same voice
    assert ask(speaker="ritu").status_code == 200  # another voice is not served from that cache
    assert len(calls) == 2
    assert calls[0]["speaker"] == "anand" and calls[0]["loudness"] == 1.5 and calls[0]["pace"] == 1.1
    # Loudness is rounded, so near-identical values can't each add a cache entry.
    assert ask(speaker="anand", pace=1.0, loudness=1.5000001).status_code == 200
    assert len(calls) == 2
    assert calls[1]["speaker"] == "ritu"
