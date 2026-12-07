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

import copy

import logging
from typing import Literal

from fastapi import HTTPException, status

from app.core import languages
from app.core.config import get_settings
from app.services import speech_service
from app.services.prompts import UseCase, system_prompt
from app.services.prompts.guardrails import fence

log = logging.getLogger("samvad")

Speaker = Literal["doctor", "patient"]

# A voice turn: answer quickly or fall back, never keep both people waiting.
CLAUDE_TIMEOUT_S = 15.0

SAY_TOOL = {
    "name": "say",
    "description": "Give the translation, which is shown on screen and read aloud.",
    "input_schema": {
        "type": "object",
        "properties": {
            "translation": {"type": "string", "description": "The translation, every number as English digits 0-9."},
        },
        "required": ["translation"],
        "additionalProperties": False,
    },
}


def _request(text: str, source: str, target: str, speaker: Speaker) -> str:
    listener = "patient" if speaker == "doctor" else "doctor"
    return (
        f"Speaker: the {speaker}, speaking {languages.NAMES[source]}.\n"
        f"Translate into {languages.NAMES[target]}, in {languages.SCRIPTS[target]} script, for the {listener}.\n"
        f"{fence('utterance', text)}"
    )


def _detect_tool(heard: str, other: str) -> dict:
    """The say tool with the utterance's language, one of the two people's, decided first."""
    tool = copy.deepcopy(SAY_TOOL)
    tool["input_schema"]["properties"] = {
        "language": {
            "type": "string",
            "enum": [heard, other],
            "description": (
                f"The language the utterance is in: {heard} = {languages.NAMES[heard]}, {other} = {languages.NAMES[other]}. "
                "Judge it by its words, not its letters: speech recognition often writes Hindi and other Indian "
                "languages in Latin letters ('Koi hai?', 'mujhe bukhar hai' are Hindi). English words mixed into a "
                "sentence (BP, sugar, scan, medicine names) don't change its language."
            ),
        },
        **SAY_TOOL["input_schema"]["properties"],
    }
    tool["input_schema"]["required"] = ["language", "translation"]
    return tool


def _detect_request(text: str, heard: str, other: str, speaker: Speaker) -> str:
    listener = "patient" if speaker == "doctor" else "doctor"
    return (
        f"The {speaker} speaks {languages.NAMES[heard]}; the {listener} speaks {languages.NAMES[other]}.\n"
        f"Speech recognition took this utterance to be {languages.NAMES[heard]}, said by the {speaker}, but it often "
        "mislabels the language and can write any language in Latin letters.\n"
        "First decide which of the two languages the utterance is in, from its words. Then translate it into the other "
        f"one, for the other person: {languages.NAMES[heard]} in {languages.SCRIPTS[heard]} script, "
        f"{languages.NAMES[other]} in {languages.SCRIPTS[other]} script.\n"
        f"{fence('utterance', text)}"
    )


async def _say(request: str, tool: dict) -> dict | None:
    """The forced say call's input, or None if Claude is unavailable or was cut off."""
    from anthropic import APIConnectionError, APIStatusError

    from app.core.bedrock import bedrock

    try:
        r = await bedrock().with_options(timeout=CLAUDE_TIMEOUT_S, max_retries=1).messages.create(
            model=get_settings().bedrock_model,
            max_tokens=3000,  # two Indic-script sentences; the input is at most 2000 characters
            system=system_prompt(UseCase.INTERPRETER),
            tools=[tool],
            tool_choice={"type": "tool", "name": "say"},
            messages=[{"role": "user", "content": request}],
        )
    except (APIStatusError, APIConnectionError, HTTPException) as exc:
        log.warning("Interpreter: Claude unavailable (%s)", type(exc).__name__)
        return None
    call = next((b for b in r.content if b.type == "tool_use"), None)
    if r.stop_reason != "tool_use" or call is None:  # cut off: never speak half a sentence
        log.warning("Interpreter: Claude stopped with %s", r.stop_reason)
        return None
    return call.input


def _translation(data: dict) -> str | None:
    return str(data.get("translation") or "").strip() or None


async def _claude(text: str, source: str, target: str, speaker: Speaker) -> str | None:
    """The translation from Claude, or None if Claude is unavailable or gave no usable answer."""
    data = await _say(_request(text, source, target, speaker), SAY_TOOL)
    return None if data is None else _translation(data)


async def _claude_detect(text: str, heard: str, other: str, speaker: Speaker) -> tuple[str, str] | None:
    """(language, translation): Claude decides which of the two languages it is in."""
    data = await _say(_detect_request(text, heard, other, speaker), _detect_tool(heard, other))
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
    translated = await speech_service.translate(text=text, source=languages.TRANSLATE[source], target=languages.TRANSLATE[target])
    return {"text": translated, "spoken": translated, "engine": "sarvam"}


async def interpret(*, text: str, source: str, target: str, speaker: Speaker, detect: bool = False) -> dict:
    """Any two Samvad language codes; `target` is the listener's language.

    Returns {"text": shown, "spoken": read aloud (the same text), "engine": "claude" | "sarvam" | "same"}.
    With `detect` (and two different languages) the answer also has "language": the one of the two
    the utterance is in, so the translation is in the other.
    """
    if source == target:
        return {"text": text, "spoken": text, "engine": "same"}
    if detect:
        found = await _claude_detect(text, source, target, speaker)
        if found is not None:
            return {"text": found[1], "spoken": found[1], "engine": "claude", "language": found[0]}
        # Claude unavailable: Sarvam's translator can't tell, so keep the language that was heard.
        return {**(await _sarvam(text, source, target)), "language": source}
    out = await _claude(text, source, target, speaker)
    if out is not None:
        return {"text": out, "spoken": out, "engine": "claude"}
    return await _sarvam(text, source, target)
