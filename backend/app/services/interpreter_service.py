"""Live interpreting between a doctor and a patient: one transcribed utterance at a time, any pair
of Samvad's languages.

Claude (Bedrock) translates first: in testing it kept numbers, doses and medicine names that
Sarvam's translator dropped or changed ("1 Paracetamol" lost its "1", "fever" became "high fever").
Sarvam's translator is the fallback when Claude is unavailable (only for the languages it has),
and the answer says which one translated, so the page can ask the doctor to check a fallback.

Each answer has the translation to show and the text to speak. They differ only when there are
numbers: Sarvam's voice misreads some digits (it said "Dolo 6" for "Dolo 650" in Kannada), so
the spoken text has them written out as words. A listener whose language has no voice (Urdu,
Bhojpuri, ...) reads the translation instead. Text passes through and is never stored or logged.
"""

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
    "description": "Give the translation to show on screen and, when it has numbers, the same sentence as it is read aloud.",
    "input_schema": {
        "type": "object",
        "properties": {
            "translation": {"type": "string", "description": "The translation as shown on screen, numbers as digits."},
            "spoken": {
                "type": "string",
                "description": (
                    "Only when the translation contains digits: the same translation with every number (and any unit "
                    "or symbol next to it, such as mg, /, %) written out in words of the listener's language, exactly "
                    "as a native speaker reads it aloud. Change nothing else; medicine names stay as they are. "
                    "Leave out when there are no digits."
                ),
            },
        },
        "required": ["translation"],
        "additionalProperties": False,
    },
}


def _request(text: str, source: str, target: str, speaker: Speaker, voiced: bool = True) -> str:
    listener = "patient" if speaker == "doctor" else "doctor"
    shown_only = (
        ""
        if voiced
        else f"There is no voice for {languages.NAMES[target]}: the translation is only shown on screen, so leave out spoken.\n"
    )
    return (
        f"Speaker: the {speaker}, speaking {languages.NAMES[source]}.\n"
        f"Translate into {languages.NAMES[target]}, in {languages.SCRIPTS[target]} script, for the {listener}.\n"
        f"{shown_only}"
        f"{fence('utterance', text)}"
    )


async def _claude(text: str, source: str, target: str, speaker: Speaker, voiced: bool = True) -> tuple[str, str] | None:
    """(translation, spoken form) from Claude, or None if Claude is unavailable or gave no usable answer."""
    from anthropic import APIConnectionError, APIStatusError

    from app.core.bedrock import bedrock

    try:
        r = await bedrock().with_options(timeout=CLAUDE_TIMEOUT_S, max_retries=1).messages.create(
            model=get_settings().bedrock_model,
            max_tokens=3000,  # two Indic-script sentences; the input is at most 2000 characters
            system=system_prompt(UseCase.INTERPRETER),
            tools=[SAY_TOOL],
            tool_choice={"type": "tool", "name": "say"},
            messages=[{"role": "user", "content": _request(text, source, target, speaker, voiced)}],
        )
    except (APIStatusError, APIConnectionError, HTTPException) as exc:
        log.warning("Interpreter: Claude unavailable (%s)", type(exc).__name__)
        return None
    call = next((b for b in r.content if b.type == "tool_use"), None)
    if r.stop_reason != "tool_use" or call is None:  # cut off: never speak half a sentence
        log.warning("Interpreter: Claude stopped with %s", r.stop_reason)
        return None
    translation = str(call.input.get("translation") or "").strip()
    if not translation:
        return None
    spoken = str(call.input.get("spoken") or "").strip() if voiced else ""
    return translation, spoken or translation


async def interpret(*, text: str, source: str, target: str, speaker: Speaker) -> dict:
    """Any two Samvad language codes; `target` is the listener's language.

    Returns {"text": shown, "spoken": read aloud, "engine": "claude" | "sarvam" | "same"}. A target
    without a voice is only shown, so it has no separate spoken form.
    """
    if source == target:
        return {"text": text, "spoken": text, "engine": "same"}
    out = await _claude(text, source, target, speaker, voiced=target in languages.TTS)
    if out is not None:
        return {"text": out[0], "spoken": out[1], "engine": "claude"}
    if source not in languages.TRANSLATE or target not in languages.TRANSLATE:
        # Sarvam has no model for this language (Bhojpuri): nothing to fall back to.
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Translation is unavailable, try again")
    log.warning("Interpreter: using Sarvam's translator")
    translated = await speech_service.translate(text=text, source=languages.TRANSLATE[source], target=languages.TRANSLATE[target])
    return {"text": translated, "spoken": translated, "engine": "sarvam"}
