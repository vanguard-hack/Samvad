"""Live interpreting between a doctor and a patient: one transcribed utterance at a time, any pair
of Samvad's languages.

Claude (Bedrock) translates first: in testing it kept numbers, doses and medicine names that
Sarvam's translator dropped or changed ("1 Paracetamol" lost its "1", "fever" became "high fever").
Sarvam's translator is the fallback when Claude is unavailable (only for the languages it has),
and the answer says which one translated, so the page can ask the doctor to check a fallback.

The translation is both shown and spoken. Numbers stay as English digits (0-9) everywhere: the
model used to write a read-aloud copy with numbers as words of the listener's language, but it
got them wrong (Tamil "150" came out as 1050), so Sarvam's TTS now reads the digits itself, with
its preprocessing on. A listener whose language has no voice (Urdu, Bhojpuri, ...) reads the
translation instead. Text passes through and is never stored or logged.

With `detect`, Claude also decides which of the two people's languages the utterance is in, and
translates into the other one: speech recognition often labels short Hindi as English and writes
it in Latin letters ("Koi hai?"), which made the page attribute it to an English-speaking doctor
and "translate" it into Hindi for the patient. The answer then names the language, so the page
can show the turn under the right person.
"""

import json
import logging
from typing import Literal

from fastapi import HTTPException, status

from app.core import connectivity, languages, metrics
from app.core.config import get_settings
from app.services import speech_service
from app.services.prompts import UseCase, system_prompt
from app.services.prompts.guardrails import fence

log = logging.getLogger("samvad")

Speaker = Literal["doctor", "patient"]

# A voice turn: answer quickly or fall back, never keep both people waiting.
CLAUDE_TIMEOUT_S = 15.0

def _request(text: str, source: str, target: str, speaker: Speaker) -> str:
    listener = "patient" if speaker == "doctor" else "doctor"
    return (
        f"Speaker: the {speaker}, speaking {languages.NAMES[source]}.\n"
        f"Translate into {languages.NAMES[target]}, in {languages.SCRIPTS[target]} script, for the {listener}.\n"
        'Reply with only: {"translation": "..."}\n'
        f"{fence('utterance', text)}"
    )


def _detect_request(text: str, heard: str, other: str, speaker: Speaker) -> str:
    listener = "patient" if speaker == "doctor" else "doctor"
    return (
        f"The {speaker} speaks {languages.NAMES[heard]}; the {listener} speaks {languages.NAMES[other]}.\n"
        f"Speech recognition took this utterance to be {languages.NAMES[heard]}, said by the {speaker}, but it often "
        "mislabels the language and can write any language in Latin letters.\n"
        "First decide which of the two languages the utterance is in, from its words (English words mixed into a "
        "sentence, such as BP, sugar or medicine names, don't change its language). Then translate it into the other "
        f"one, for the other person: {languages.NAMES[heard]} in {languages.SCRIPTS[heard]} script, "
        f"{languages.NAMES[other]} in {languages.SCRIPTS[other]} script.\n"
        f'Reply with only: {{"language": "{heard}" or "{other}", "translation": "..."}} '
        f"({heard} = {languages.NAMES[heard]}, {other} = {languages.NAMES[other]}: the language the utterance is in)\n"
        f"{fence('utterance', text)}"
    )


def _parse(raw: str) -> dict | None:
    """The reply's JSON object: the whole reply, or the first {...} in it (e.g. inside a code fence)."""
    raw = raw.strip()
    for candidate in (raw, raw[raw.find("{") : raw.rfind("}") + 1]):
        try:
            data = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(data, dict):
            return data
    return None


async def _ask(request: str) -> dict | None:
    """Claude's reply as a dict, or None if Claude is unavailable, was cut off or sent no JSON."""
    from anthropic import APIConnectionError, APIStatusError

    from app.core.bedrock import bedrock

    s = get_settings()
    try:
        # INTERPRETER_MODEL_ID / INTERPRETER_AWS_REGION, else the app's default model and region.
        r = await bedrock(s.interpreter_region).with_options(timeout=CLAUDE_TIMEOUT_S, max_retries=1).messages.create(
            model=s.interpreter_model_id,
            max_tokens=3000,  # two Indic-script sentences; the input is at most 2000 characters
            system=system_prompt(UseCase.INTERPRETER),
            messages=[{"role": "user", "content": request}],
        )
    except (APIStatusError, APIConnectionError, HTTPException) as exc:
        log.warning("Interpreter: Claude unavailable (%s)", type(exc).__name__)
        return None
    if r.stop_reason != "end_turn":  # cut off: never speak half a sentence
        log.warning("Interpreter: Claude stopped with %s", r.stop_reason)
        return None
    data = _parse("".join(b.text for b in r.content if b.type == "text"))
    if data is None:
        log.warning("Interpreter: Claude's reply was not JSON")  # never log the reply: it holds patient speech
        metrics.annotate(claude_reply="not_json")
    return data


def _translation(data: dict) -> str | None:
    return str(data.get("translation") or "").strip() or None


async def _claude(text: str, source: str, target: str, speaker: Speaker) -> str | None:
    """The translation from Claude, or None if Claude is unavailable or gave no usable answer."""
    with metrics.tagged("translate"):
        data = await _ask(_request(text, source, target, speaker))
    return None if data is None else _translation(data)


async def _claude_detect(text: str, heard: str, other: str, speaker: Speaker) -> tuple[str, str] | None:
    """(language, translation): Claude decides which of the two languages it is in."""
    with metrics.tagged("detect_language", "translate"):
        data = await _ask(_detect_request(text, heard, other, speaker))
    if data is None:
        return None
    language = data.get("language")
    if language not in (heard, other):
        language = heard  # no usable answer about the language: keep what was heard
    translation = _translation(data)
    return None if translation is None else (language, translation)


async def _sarvam(text: str, source: str, target: str) -> dict:
    if source not in languages.TRANSLATE or target not in languages.TRANSLATE:
        # Sarvam has no model for this language (Bhojpuri): nothing to fall back to.
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Translation is unavailable, try again")
    log.warning("Interpreter: using Sarvam's translator")
    metrics.add_tags("fallback_translator")  # the request row and the Sarvam call
    translated = await speech_service.translate(text=text, source=languages.TRANSLATE[source], target=languages.TRANSLATE[target])
    return {"text": translated, "spoken": translated, "engine": "sarvam"}


async def interpret(*, text: str, source: str, target: str, speaker: Speaker, detect: bool = False) -> dict:
    """Any two Samvad language codes; `target` is the listener's language.

    Returns {"text": shown, "spoken": read aloud (the same text), "engine": "claude" | "sarvam" | "same"}.
    With `detect` (and two different languages) the answer also has "language": the one of the two
    the utterance is in, so the translation is in the other.
    """
    metrics.annotate(source_language=source, target_language=target, input_chars=len(text), detect=detect, speaker=speaker)
    if source == target:
        result = {"text": text, "spoken": text, "engine": "same"}
    elif not await connectivity.cloud_online():
        # Offline: Claude and Sarvam's translator are both on the internet. Fail at once (the page
        # offers Retry) instead of waiting out Claude's timeout on every turn.
        metrics.add_tags("offline")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, speech_service.OFFLINE_TRANSLATION)
    elif detect:
        found = await _claude_detect(text, source, target, speaker)
        if found is not None:
            result = {"text": found[1], "spoken": found[1], "engine": "claude", "language": found[0]}
            metrics.annotate(detected_language=found[0], language_switched=found[0] != source)
        else:
            # Claude unavailable: Sarvam's translator can't tell, so keep the language that was heard.
            result = {**(await _sarvam(text, source, target)), "language": source}
    else:
        out = await _claude(text, source, target, speaker)
        result = {"text": out, "spoken": out, "engine": "claude"} if out is not None else await _sarvam(text, source, target)
    metrics.annotate(
        engine=result["engine"], output_chars=len(result["text"]), outcome="fallback" if result["engine"] == "sarvam" else None
    )
    return result
