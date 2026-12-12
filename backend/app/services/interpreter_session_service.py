"""The AI summary of a saved Interpreter session.

The page saves the session (turns and recording) under the patient, then asks for its summary.
Claude (Bedrock) reads every turn, verbatim with its translation, and fills a fixed form through a
tool call; the form is stored as plain text with one heading per section. It is always shown as an
AI summary no doctor has checked, beside the full conversation. Nothing is logged of what was said.
"""

from __future__ import annotations

import datetime as dt
import logging
from typing import Any

from fastapi import HTTPException, status

from app.core import metrics
from app.core.config import get_settings
from app.core.languages import NAMES
from app.repositories.interpreter_session_repository import InterpreterSessionRepository
from app.services.prompts import UseCase, system_prompt
from app.services.prompts.guardrails import fence

log = logging.getLogger("samvad.interpreter")

SUMMARY_TIMEOUT_S = 90.0
MAX_SUMMARY = 12000  # interpreter_sessions.summary check

# (field, heading); the reason is one sentence, the rest are lists of short points.
SECTIONS: list[tuple[str, str]] = [
    ("reason", "Reason for visit"),
    ("patient_said", "What the patient said"),
    ("doctor_said", "What the doctor said or advised"),
    ("medicines", "Medicines, doses and numbers mentioned"),
    ("follow_up", "Follow-up"),
    ("to_check", "To check"),
]

_LIST = {"type": "array", "items": {"type": "string", "maxLength": 400}, "maxItems": 12}
TOOL = {
    "name": "record_summary",
    "description": "Record the summary of the conversation for the patient's record.",
    "input_schema": {
        "type": "object",
        "properties": {
            "reason": {"type": "string", "maxLength": 400, "description": "Why the patient came, in one sentence, as said."},
            "patient_said": {**_LIST, "description": "Symptoms, history and concerns the patient described."},
            "doctor_said": {**_LIST, "description": "What the doctor asked, explained, advised or decided."},
            "medicines": {**_LIST, "description": "Every medicine, dose, number, duration or test mentioned, exactly as said."},
            "follow_up": {**_LIST, "description": "Next steps and follow-up the doctor gave."},
            "to_check": {**_LIST, "description": "Unclear or contradictory points, or where a translation may be wrong."},
        },
        "required": ["reason", "patient_said", "doctor_said", "medicines", "follow_up", "to_check"],
    },
}


def _language(code: str | None) -> str:
    return NAMES.get(code or "", code or "unknown")


def transcript(session: dict[str, Any]) -> str:
    """The turns as the request shows them: speaker, language, words, translation."""
    lines = []
    for i, turn in enumerate(session.get("turns") or [], start=1):
        who = "Doctor" if turn.get("speaker") == "doctor" else "Patient"
        said = str(turn.get("text") or "").strip()
        if not said:
            continue
        lines.append(f"{i}. {who} ({_language(turn.get('language'))}): {said}")
        translation = str(turn.get("translation") or "").strip()
        if translation and translation != said:
            lines.append(f"   Translation into {_language(turn.get('target'))}: {translation}")
    return "\n".join(lines)


def format_summary(data: dict[str, Any]) -> str:
    """The form as text: a heading line, then the reason or one "- " line per point; empty sections left out."""
    blocks = []
    for field, heading in SECTIONS:
        value = data.get(field)
        if field == "reason":
            text = str(value or "").strip()
            if text:
                blocks.append(f"{heading}\n{text}")
            continue
        points = [str(p).strip() for p in (value or []) if str(p).strip()]
        if points:
            blocks.append(heading + "\n" + "\n".join(f"- {p}" for p in points))
    return "\n\n".join(blocks)[:MAX_SUMMARY]


async def _ask_claude(session: dict[str, Any], text: str) -> str | None:
    from anthropic import APIConnectionError, APIStatusError

    from app.core.bedrock import bedrock

    deaf = bool(session.get("deaf"))
    request = (
        f"Doctor's language: {_language(session.get('doctor_language'))}. "
        + (
            "The patient is deaf: only the doctor spoke; the patient saw each sentence signed by an avatar.\n"
            if deaf
            else f"Patient's language: {_language(session.get('patient_language'))}.\n"
        )
        + fence("conversation", text)
    )
    try:
        r = await bedrock().with_options(timeout=SUMMARY_TIMEOUT_S, max_retries=1).messages.create(
            model=get_settings().bedrock_model,
            max_tokens=3000,
            system=[{"type": "text", "text": system_prompt(UseCase.SESSION_SUMMARY), "cache_control": {"type": "ephemeral"}}],
            tools=[TOOL],
            tool_choice={"type": "tool", "name": "record_summary"},
            messages=[{"role": "user", "content": request}],
        )
    except (APIStatusError, APIConnectionError, HTTPException) as exc:
        log.warning("Session summary: Claude unavailable (%s)", type(exc).__name__)
        return None
    block = next((b for b in r.content if b.type == "tool_use"), None)
    if block is None or r.stop_reason == "max_tokens":
        log.warning("Session summary: no usable answer (%s)", r.stop_reason)
        return None
    return format_summary(dict(block.input)) or None


async def write_summary(session_id: str, token: str) -> dict[str, Any]:
    """Writes and saves the session's summary: {"summary", "summaryStatus"}. Only its recorder can."""
    repo = InterpreterSessionRepository(token)
    session = await repo.get(session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    text = transcript(session)
    metrics.annotate(input_chars=len(text), turns=len(session.get("turns") or []), deaf=bool(session.get("deaf")))
    if not text:
        summary, state = None, "none"  # nothing was said: nothing to summarise
    else:
        with metrics.tagged("session_summary"):
            summary = await _ask_claude(session, text)
        state = "ready" if summary else "failed"
    saved = await repo.save_summary(
        session_id, summary=summary, summary_status=state, at=dt.datetime.now(dt.UTC).isoformat()
    )
    if saved is None:  # RLS: only the person who recorded the session saves its summary
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person who recorded this session can write its summary")
    return {"summary": summary, "summaryStatus": state}
