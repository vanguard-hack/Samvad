"""Offline speech: the clinic's own speech hardware on the local network.

Two services (AI4Bharat models, no internet needed):
  - STT, IndicConformer 600M: POST {stt}/transcribe, form-data file (WAV/FLAC/OGG) + lang + decoder
    (ctc | rnnt) -> {"text", "lang"}. 22 Indian languages, no English. One request at a time.
  - TTS, Indic-TTS FastPitch + HiFi-GAN: POST {tts}/tts, JSON {"text", "lang", "speaker": female|male}
    -> 16-bit mono WAV at 22 050 Hz. The languages loaded (GET /health) out of en hi mr kn ta te ml gu bn.
Both have GET /health.

Where they are: LOCAL_STT_URL / LOCAL_TTS_URL on the server, or the address a doctor typed in
Settings → Offline mode (sent with each speech request). A typed address must be on the local
network (private, loopback or link-local) unless LOCAL_SPEECH_ALLOW_PUBLIC is on, so the setting
can't make the server fetch arbitrary URLs. Audio and text pass through and are never stored or logged.
"""

import asyncio
import ipaddress
import logging
import socket
import time
from dataclasses import dataclass

import httpx
from fastapi import HTTPException, status

from app.core import connectivity, languages
from app.core.config import get_settings
from app.core.metrics import timed_client

log = logging.getLogger("samvad")

# IndicConformer's language codes (Samvad's are the same, except Konkani "gom" -> "kok").
STT_LANGUAGES = frozenset(
    "as bn brx doi gu hi kn kok ks mai ml mni mr ne or pa sa sat sd ta te ur".split()
)
# Indic-TTS languages loaded on the hardware; GET /health refines this per server.
TTS_LANGUAGES = ("en", "hi", "mr", "kn", "ta", "te", "ml", "gu", "bn")
# Samvad code -> the code the local STT knows. Bhojpuri has no model anywhere: it is heard as Hindi,
# as with Sarvam (see frontend speaker.ts HEARD_AS).
_STT_ALIASES = {"gom": "kok", "bho": "hi"}

VOICES = ("female", "male")
DECODERS = ("ctc", "rnnt")
MODES = ("auto", "cloud", "local")

_http = timed_client("local_speech", timeout=30)


def stt_code(code: str | None) -> str | None:
    """The local STT's code for a Samvad language, or None when it can't hear that language (English)."""
    code = _STT_ALIASES.get(code or "", code or "")
    return code if code in STT_LANGUAGES else None


def tts_code(code: str | None, loaded: tuple[str, ...] | frozenset[str] = TTS_LANGUAGES) -> str | None:
    return code if code in loaded else None


@dataclass(frozen=True)
class LocalOptions:
    """Where and how to use the local speech services for one request."""

    mode: str  # auto | cloud | local (after the server's SPEECH_MODE is applied)
    stt_url: str
    tts_url: str
    voice: str
    decoder: str

    @property
    def configured(self) -> bool:
        return bool(self.stt_url or self.tts_url)


def _valid_port(value: object, default: int) -> int:
    return value if isinstance(value, int) and 0 < value < 65536 else default


def _host_is_local(host: str) -> bool:
    """Every address the host resolves to is private, loopback or link-local."""
    try:
        addresses = {ipaddress.ip_address(host)}
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        except OSError:
            return False
        addresses = {ipaddress.ip_address(info[4][0].split("%")[0]) for info in infos}
    return bool(addresses) and all(a.is_private or a.is_loopback or a.is_link_local for a in addresses)


def _clean_host(host: str) -> str | None:
    host = host.strip().lower()
    for prefix in ("http://", "https://"):
        host = host.removeprefix(prefix)
    host = host.split("/")[0]
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    elif host.count(":") == 1:  # "192.168.1.39:8001": the ports come from their own fields
        host = host.split(":")[0]
    if not host or len(host) > 253 or any(c in host for c in " @?#\\"):
        return None
    return host


async def resolve(prefs: dict | None) -> LocalOptions:
    """The local options for a request: the doctor's Settings over the server's defaults.

    400 when the typed address is not on the local network.
    """
    s = get_settings()
    prefs = prefs or {}
    mode = s.speech_mode if s.speech_mode != "auto" else (prefs.get("mode") if prefs.get("mode") in MODES else "auto")
    stt_url, tts_url = s.local_stt_url, s.local_tts_url
    raw_host = prefs.get("host")
    if isinstance(raw_host, str) and raw_host.strip():
        host = _clean_host(raw_host)
        if host is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "The offline speech address is not valid")
        if not s.local_speech_allow_public and not await asyncio.to_thread(_host_is_local, host):
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "The offline speech address must be on the clinic's local network"
            )
        shown = f"[{host}]" if ":" in host else host
        stt_url = f"http://{shown}:{_valid_port(prefs.get('sttPort'), 8001)}"
        tts_url = f"http://{shown}:{_valid_port(prefs.get('ttsPort'), 8006)}"
    return LocalOptions(
        mode=mode,
        stt_url=stt_url,
        tts_url=tts_url,
        voice=prefs.get("voice") if prefs.get("voice") in VOICES else s.local_tts_voice,
        decoder=prefs.get("decoder") if prefs.get("decoder") in DECODERS else s.local_stt_decoder,
    )


async def use_local(opts: LocalOptions) -> bool:
    """Whether this request should go to the local services rather than Sarvam."""
    if opts.mode == "cloud" or not opts.configured:
        return False
    if opts.mode == "local":
        return True
    return not await connectivity.cloud_online()


def _unreachable(what: str) -> HTTPException:
    return HTTPException(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        f"Offline {what} can't be reached. Check that the speech box is on and connected to this network.",
    )


async def transcribe(opts: LocalOptions, *, data: bytes, language: str, filename: str = "audio.wav",
                     content_type: str = "audio/wav") -> str:
    """The transcript of one recording. `language` is a Samvad code (no "auto": the model needs one)."""
    if not opts.stt_url:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Offline speech recognition is not set up")
    code = stt_code(language)
    if code is None:
        name = languages.NAMES.get(language, "this language")
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Offline speech recognition can't hear {name}")
    try:
        r = await _http.post(
            f"{opts.stt_url}/transcribe",
            files={"file": (filename, data, content_type)},
            data={"lang": code, "decoder": opts.decoder},
            timeout=get_settings().local_speech_timeout_s,
        )
    except httpx.HTTPError as exc:
        log.warning("Offline STT unreachable (%s)", type(exc).__name__)
        raise _unreachable("speech recognition") from None
    if r.status_code == 400:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Offline speech recognition could not process this audio")
    if r.status_code != 200:
        log.warning("Offline STT error %s", r.status_code)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Offline speech recognition error")
    try:
        return str(r.json().get("text") or "").strip()
    except ValueError:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Offline speech recognition error") from None


# TTS languages each server has loaded, from its /health: url -> (expires, languages).
_tts_loaded: dict[str, tuple[float, tuple[str, ...]]] = {}
_LOADED_TTL_S = 60.0


def _parse_languages(body: object) -> tuple[str, ...] | None:
    """The language codes in a /health answer, whatever its shape (a list, or a dict keyed by code)."""
    if isinstance(body, dict):
        # The box answers {"in_memory": ["en", "hi", ...], "languages": {"en": "downloaded", ...}}:
        # what is in memory can speak now.
        for key in ("in_memory", "loaded", "languages_loaded", "loaded_languages", "languages", "langs", "models"):
            if key in body:
                value = body[key]
                if isinstance(value, dict):  # keyed by language code
                    return tuple(k.strip().lower() for k in value if isinstance(k, str))
                return _parse_languages(value)
        return None
    if isinstance(body, list):
        codes = []
        for item in body:
            code = item if isinstance(item, str) else (item.get("lang") or item.get("code")) if isinstance(item, dict) else None
            if isinstance(code, str):
                codes.append(code.strip().lower())
        return tuple(codes)
    return None


async def _get_health(url: str) -> tuple[bool, object]:
    try:
        r = await _http.get(f"{url}/health", timeout=3)
    except httpx.HTTPError:
        return False, None
    if r.status_code != 200:
        return False, None
    try:
        return True, r.json()
    except ValueError:
        return True, None


async def tts_languages(opts: LocalOptions) -> tuple[str, ...]:
    """Languages the TTS server can speak now (its /health, cached; the defaults if it doesn't say)."""
    hit = _tts_loaded.get(opts.tts_url)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    ok, body = await _get_health(opts.tts_url) if opts.tts_url else (False, None)
    loaded = (_parse_languages(body) or TTS_LANGUAGES) if ok else TTS_LANGUAGES
    _tts_loaded[opts.tts_url] = (time.monotonic() + _LOADED_TTL_S, loaded)
    return loaded


async def synthesize(opts: LocalOptions, *, text: str, language: str) -> bytes:
    """Spoken WAV bytes in the chosen local voice. 400 for a language the local TTS has no voice for."""
    if not opts.tts_url:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Offline voice is not set up")
    code = tts_code(language, await tts_languages(opts))
    if code is None:
        name = languages.NAMES.get(language, "this language")
        # Never a stand-in voice: the page shows the text instead.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"No offline voice for {name}")
    try:
        r = await _http.post(
            f"{opts.tts_url}/tts",
            json={"text": text, "lang": code, "speaker": opts.voice},
            timeout=get_settings().local_speech_timeout_s,
        )
    except httpx.HTTPError as exc:
        log.warning("Offline TTS unreachable (%s)", type(exc).__name__)
        raise _unreachable("voice") from None
    if r.status_code == 400:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The offline voice could not speak this text")
    if r.status_code == 503:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The offline voice for this language is still loading, try again")
    if r.status_code != 200 or not r.content:
        log.warning("Offline TTS error %s", r.status_code)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Offline voice error")
    return r.content


async def status_of(opts: LocalOptions) -> dict:
    """What the Settings test button and the interpreter's badge show (never the addresses themselves)."""
    stt_ok, _ = await _get_health(opts.stt_url) if opts.stt_url else (False, None)
    tts_ok, body = await _get_health(opts.tts_url) if opts.tts_url else (False, None)
    tts_langs = list((_parse_languages(body) or TTS_LANGUAGES) if tts_ok else ())
    if tts_ok:
        _tts_loaded[opts.tts_url] = (time.monotonic() + _LOADED_TTL_S, tuple(tts_langs))
    stt_langs = sorted({"gom" if c == "kok" else c for c in STT_LANGUAGES} | {"bho"}) if stt_ok else []
    return {
        "configured": opts.configured,
        "stt": stt_ok,
        "tts": tts_ok,
        "sttLanguages": stt_langs,
        "ttsLanguages": tts_langs,
        "voice": opts.voice,
        "decoder": opts.decoder,
    }
