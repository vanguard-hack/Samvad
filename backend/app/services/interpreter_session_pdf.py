"""A saved Interpreter session as a printable PDF (layout and fonts in services/pdf_layout.py).

The patient, the doctor, both languages and when; the AI summary, marked as not checked by a
doctor; then every turn verbatim in the language it was spoken (Critical Rule 6), with Samvad's
translation under it.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from app.core.languages import NAMES
from app.services.conversation_pdf import ConversationPdf
from app.services.pdf_layout import ACCENT, ACCENT_SOFT, MUTED, SOFT, WHITE, Cell, DocumentInfo, clinic_timezone, join


def _time(value: str | None, tz: dt.tzinfo) -> dt.datetime | None:
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(tz)


def _language(code: str | None) -> str:
    return NAMES.get(code or "", code or "")


def _duration(started: dt.datetime, ended: dt.datetime | None) -> str:
    if not ended:
        return ""
    seconds = max(int((ended - started).total_seconds()), 0)
    return f"{seconds // 60} min {seconds % 60} s" if seconds >= 60 else f"{seconds} s"


def render(session: dict[str, Any], *, generated_at: dt.datetime | None = None) -> bytes:
    tz = clinic_timezone()
    patient = session.get("patient") or {}
    name = (patient.get("full_name") or "").strip() or "Patient"
    code = f"SMV-{patient['patient_number']}" if patient.get("patient_number") is not None else ""
    started = _time(session.get("started_at"), tz) or dt.datetime.now(tz)
    ended = _time(session.get("ended_at"), tz)
    when = f"{started:%d %b %Y, %H:%M}" + (f" - {ended:%H:%M}" if ended else "")
    deaf = bool(session.get("deaf"))
    patient_language = "Indian Sign Language (deaf patient)" if deaf else _language(session.get("patient_language"))
    turns = [t for t in session.get("turns") or [] if str(t.get("text") or "").strip()]

    pdf = ConversationPdf(
        DocumentInfo(
            title=join(name, code), department="", appointment_id="", date=started.date(), patient_code=code,
            patient_name=name, author="Samvad", status=("INTERPRETER", ACCENT, ACCENT_SOFT),
        ),
        when,
    )
    pdf.add_page()
    pdf.row([
        Cell(
            "\n".join([
                f"Patient: {join(name, code)}",
                f"Doctor: {session.get('doctor_name') or ''}",
                f"Languages: doctor {_language(session.get('doctor_language'))}, patient {patient_language}",
                f"When: {when} {started:%Z}" + (f" ({_duration(started, ended)})" if ended else ""),
                f"Turns: {len(turns)}",
            ]),
            "INTERPRETER SESSION", lead=name, accent=ACCENT, fill=SOFT, title_color=ACCENT,
        )
    ])

    pdf.section("AI summary")
    summary = (session.get("summary") or "").strip()
    state = session.get("summary_status")
    if summary:
        pdf.row([Cell("Written by Claude from the conversation below. Not checked by a doctor: check it against the conversation.", color=MUTED, size=8.5)])
        for block in summary.split("\n\n"):
            heading, _, body = block.partition("\n")
            pdf.row([Cell(body.strip() or heading, heading if body else "", size=10, fill=WHITE)])
    else:
        message = {
            "none": "Nothing was said in this session, so there is no summary.",
            "failed": "The AI summary could not be written. The conversation below is complete.",
        }.get(state or "", "The AI summary was still being written when this was exported.")
        pdf.row([Cell(message, color=MUTED)])

    pdf.section("Conversation")
    if not turns:
        pdf.row([Cell("Nothing was said in this session.", color=MUTED)])
    for t in turns:
        doctor = t.get("speaker") == "doctor"
        said_at = dt.datetime.fromtimestamp(t["at"] / 1000, tz) if isinstance(t.get("at"), (int, float)) else None
        heading = join(
            "Doctor" if doctor else "Patient",
            said_at and f"{said_at:%H:%M}",
            _language(t.get("language")),
            None if t.get("sure", True) else "speaker guessed",
        )
        text = str(t.get("text") or "")
        translation = str(t.get("translation") or "").strip()
        target = "Indian Sign Language (via English)" if deaf and doctor else _language(t.get("target"))
        sub = f"{target}: {translation}" if translation and translation != text.strip() else ""
        if t.get("engine") == "sarvam":
            sub = join(sub, "translated by the backup translator, check it")
        pdf.row([Cell(text, heading, sub=sub, size=10, fill=WHITE if doctor else SOFT, accent=ACCENT if doctor else None)])

    if pdf.space() > 4:
        pdf.set_text_color(*MUTED)
        printed = (generated_at or dt.datetime.now(dt.UTC)).astimezone(tz)
        pdf.put(pdf.l_margin, pdf.get_y(), pdf.width, 4, f"Exported {printed:%d %b %Y, %H:%M %Z} from Samvad", "", 7.5, "R")
    return bytes(pdf.output())
