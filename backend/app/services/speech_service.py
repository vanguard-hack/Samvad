"""Sarvam speech-to-text, text-to-speech and translation (audio/text pass through, never stored or logged)."""

import base64
import logging

from fastapi import HTTPException, status
from sarvamai.core.api_error import ApiError

from app.core import connectivity, languages, local_speech, metrics, noise_suppression
from app.core.local_speech import LocalOptions
from app.core.sarvam import sarvam, settings, upstream_error

log = logging.getLogger("samvad")

# Translation has no local model yet: offline, the interpreter shows what was heard, untranslated.
OFFLINE_TRANSLATION = "Translation needs the internet, which is down. Retry when it is back."


def _cloud_unreachable(exc: Exception, local: LocalOptions | None) -> bool:
    """Sarvam couldn't be reached and the local services can stand in (offline mode)."""
    if local is None or local.mode == "cloud" or not local.configured or not connectivity.is_network_error(exc):
        return False
    connectivity.report_failure()
    log.warning("Sarvam unreachable (%s): using the local speech services", type(exc).__name__)
    return True


async def _transcribe_local(local: LocalOptions, *, filename: str, data: bytes, content_type: str, language: str) -> dict:
    metrics.add_tags("offline_speech")
    if language in ("", "auto", None):
        # The local model needs to be told the language; it can't detect one.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Offline speech recognition needs a language: pick one first")
    text = await local_speech.transcribe(local, data=data, language=language, filename=filename, content_type=content_type)
    code = local_speech.stt_code(language)
    return {"transcript": text, "language": f"{code}-IN", "languageProbability": None, "engine": "local"}


async def transcribe(
    *, filename: str, data: bytes, content_type: str, mode: str, language: str, local: LocalOptions | None = None
) -> dict:
    metrics.annotate(only_missing=True, source_language=language, request_bytes=len(data), mode=mode, audio_type=content_type)
    if local is not None and await local_speech.use_local(local):
        return await _transcribe_local(local, filename=filename, data=data, content_type=content_type, language=language)
    # Online: noise suppression first (never raises; on any problem the recording as it came).
    # Outside the try below, so its failures can't count as Sarvam being unreachable, and the
    # local fallback there still gets the original recording.
    heard = await noise_suppression.clean_file(filename, data, content_type)
    try:
        r = await sarvam().speech_to_text.transcribe(
            file=heard,
            model=settings.stt_model,
            mode=mode,
            language_code=languages.stt_rest_code(language),
        )
    except ApiError as exc:
        raise upstream_error(exc) from None
    except Exception as exc:
        if not _cloud_unreachable(exc, local):
            raise
        return await _transcribe_local(local, filename=filename, data=data, content_type=content_type, language=language)
    metrics.annotate(only_missing=True, output_chars=len(r.transcript or ""), detected_language=r.language_code)
    return {
        "transcript": r.transcript,
        "language": r.language_code,
        # Confidence of the *language guess* only; Sarvam gives no transcript confidence.
        "languageProbability": r.language_probability,
    }


async def synthesize(
    *, text: str, language_code: str, pace: float, preprocess: bool = False, speaker: str | None = None, loudness: float = 1.0,
    local: LocalOptions | None = None, language: str | None = None,
) -> bytes:
    """Spoken WAV bytes in the chosen voice (default: Samvad's). `preprocess` normalises English words and numbers first.

    With `local` (and `language`, the Samvad code), the clinic's local voice speaks when the internet
    is down (or Settings says always): pace, loudness and the Sarvam voice don't apply there.
    """
    metrics.annotate(only_missing=True, target_language=language_code, input_chars=len(text), preprocess=preprocess, pace=pace)
    if local is not None and language and await local_speech.use_local(local):
        metrics.add_tags("offline_speech")
        return await local_speech.synthesize(local, text=text, language=language)
    try:
        r = await sarvam().text_to_speech.convert(
            text=text,
            language_code=language_code,
            model=settings.tts_model,
            speaker=speaker or settings.tts_speaker,
            pace=pace,
            loudness=loudness,
            speech_sample_rate=22050,
            enable_preprocessing=preprocess,
        )
    except ApiError as exc:
        raise upstream_error(exc) from None
    except Exception as exc:
        if not (language and _cloud_unreachable(exc, local)):
            raise
        metrics.add_tags("offline_speech")
        return await local_speech.synthesize(local, text=text, language=language)
    if not r.audios:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Speech service returned no audio")
    return base64.b64decode(r.audios[0])


async def translate(*, text: str, source: str, target: str) -> str:
    """`source` / `target` are Sarvam language codes (see core/languages.py)."""
    metrics.annotate(only_missing=True, source_language=source, target_language=target, input_chars=len(text))
    try:
        r = await sarvam().text.translate(
            input=text, source_language_code=source, target_language_code=target, model="sarvam-translate:v1"
        )
    except ApiError as exc:
        raise upstream_error(exc) from None
    except Exception as exc:
        if not connectivity.is_network_error(exc):
            raise
        connectivity.report_failure()
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, OFFLINE_TRANSLATION) from None
    return r.translated_text
