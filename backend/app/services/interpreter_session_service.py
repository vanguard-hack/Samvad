"""The AI summary of a saved Interpreter session.

The page saves the session (turns and recording) under the patient, then asks for its summary.
Claude (Bedrock) reads every turn, verbatim with its translation, and fills a fixed form through a
tool call; the form is stored as plain text with one heading per section, shown beside the full
conversation. The same form picks out the medicines the doctor prescribed and the doctor's critical
remarks for the patient's details (`findings`): each names the doctor's turn it came from, and only
items from a turn the doctor certainly spoke (Critical Rule 4) whose every number appears in that turn
are kept. Nothing is logged of what was said.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
import unicodedata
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
MAX_FINDINGS = 12
_FINDINGS = {
    "type": "array",
    "maxItems": MAX_FINDINGS,
    "items": {
        "type": "object",
        "properties": {
            "text": {"type": "string", "maxLength": 300},
            "turn": {"type": "integer", "minimum": 1, "description": "The number of the doctor's turn that says it."},
        },
        "required": ["text", "turn"],
    },
}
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
            "prescribed": {
                **_FINDINGS,
                "description": "Each medicine the doctor prescribed, started, changed or stopped in this visit: name, dose, "
                "how often and for how long, as the doctor said it. Never a medicine only the patient mentioned.",
            },
            "critical_remarks": {
                **_FINDINGS,
                "description": "Critical remarks the doctor made: a serious or urgent finding, a warning sign to watch for, "
                "an urgent test or referral, an allergy or a medicine to avoid. Short, as the doctor said it.",
            },
        },
        "required": ["reason", "patient_said", "doctor_said", "medicines", "follow_up", "to_check", "prescribed", "critical_remarks"],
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
        # Claude sometimes sends a list field as one string: iterating it gave one bullet per letter.
        if isinstance(value, str):
            value = value.splitlines()
        points = [str(p).strip().removeprefix("- ").strip() for p in (value or []) if str(p).strip()]
        if points:
            blocks.append(heading + "\n" + "\n".join(f"- {p}" for p in points))
    return "\n\n".join(blocks)[:MAX_SUMMARY]


def _numbers(text: str) -> set[str]:
    """Every number in the text, Indian digits read as 0-9 and "1,000" as 1000."""
    plain = "".join(str(unicodedata.digit(c)) if c.isdigit() else c for c in text)
    plain = re.sub(r"(?<=\d),(?=\d{3}\b)", "", plain)
    return set(re.findall(r"\d+(?:\.\d+)?", plain))


def pick_findings(form: dict[str, Any], session: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """The prescribed medicines and critical remarks worth showing on the patient's details.

    Kept only when the item names a turn the doctor certainly spoke (never the patient's words, nor a
    turn whose speaker was guessed) and every number in it is in that turn, as said or translated.
    """
    turns = session.get("turns") or []

    def keep(items: Any) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            text = str(item.get("text") or "").strip()[:300]
            n = item.get("turn")
            if not text or not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= len(turns):
                continue
            turn = turns[n - 1]
            if turn.get("speaker") != "doctor" or turn.get("sure") is not True:
                continue
            if not _numbers(text) <= _numbers(f"{turn.get('text') or ''} {turn.get('translation') or ''}"):
                continue
            out.append({"text": text, "turn": n, "at": turn.get("at")})
        return out[:MAX_FINDINGS]

    return {"medicines": keep(form.get("prescribed")), "remarks": keep(form.get("critical_remarks"))}


async def _ask_claude(session: dict[str, Any], text: str) -> dict[str, Any] | None:
    """Claude's filled form, or None when it couldn't be had."""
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
    return dict(block.input)


async def write_summary(session_id: str, token: str) -> dict[str, Any]:
    """Writes and saves the session's summary and findings: {"summary", "summaryStatus", "findings"}. Only its recorder can."""
    repo = InterpreterSessionRepository(token)
    session = await repo.get(session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    text = transcript(session)
    metrics.annotate(input_chars=len(text), turns=len(session.get("turns") or []), deaf=bool(session.get("deaf")))
    summary: str | None = None
    findings: dict[str, Any] | None = None
    if not text:
        state = "none"  # nothing was said: nothing to summarise
    else:
        with metrics.tagged("session_summary"):
            form = await _ask_claude(session, text)
        if form:
            summary = format_summary(form) or None
            findings = pick_findings(form, session) if summary else None
            if findings:
                metrics.annotate(medicines=len(findings["medicines"]), remarks=len(findings["remarks"]))
        state = "ready" if summary else "failed"
    if state == "failed" and session.get("summary"):
        # Saved offline with the clinic box's summary: it stays until Claude can write one.
        return {"summary": session["summary"], "summaryStatus": session.get("summary_status") or "ready", "findings": session.get("findings")}
    saved = await repo.save_summary(
        session_id, summary=summary, summary_status=state, findings=findings, at=dt.datetime.now(dt.UTC).isoformat()
    )
    if saved is None:  # RLS: only the person who recorded the session saves its summary
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person who recorded this session can write its summary")
    return {"summary": summary, "summaryStatus": state, "findings": findings}
