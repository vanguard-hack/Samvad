"""Sarvam speech-to-text, text-to-speech and translation (audio/text pass through, never stored or logged)."""

import base64

from fastapi import HTTPException, status
from sarvamai.core.api_error import ApiError

from app.core import languages, metrics
from app.core.sarvam import sarvam, settings, upstream_error


async def transcribe(*, filename: str, data: bytes, content_type: str, mode: str, language: str) -> dict:
    metrics.annotate(only_missing=True, source_language=language, request_bytes=len(data), mode=mode, audio_type=content_type)
    try:
        r = await sarvam().speech_to_text.transcribe(
            file=(filename, data, content_type),
            model=settings.stt_model,
            mode=mode,
            language_code=languages.stt_rest_code(language),
        )
    except ApiError as exc:
        raise upstream_error(exc) from None
    metrics.annotate(only_missing=True, output_chars=len(r.transcript or ""), detected_language=r.language_code)
    return {
        "transcript": r.transcript,
        "language": r.language_code,
        # Confidence of the *language guess* only; Sarvam gives no transcript confidence.
        "languageProbability": r.language_probability,
    }


async def synthesize(
    *, text: str, language_code: str, pace: float, preprocess: bool = False, speaker: str | None = None, loudness: float = 1.0
) -> bytes:
    """Spoken WAV bytes in the chosen voice (default: Samvad's). `preprocess` normalises English words and numbers first."""
    metrics.annotate(only_missing=True, target_language=language_code, input_chars=len(text), preprocess=preprocess, pace=pace)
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
    return r.translated_text
