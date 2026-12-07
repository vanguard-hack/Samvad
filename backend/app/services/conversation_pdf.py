"""A voice conversation as a printable PDF (layout and fonts in services/pdf_layout.py).

Every turn is printed verbatim in the language it was spoken (Critical Rule 6), with who spoke,
when, and the language; an intake turn's English translation, when there is one, goes under it.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from app.core.languages import NAMES
from app.services.pdf_layout import ACCENT, ACCENT_SOFT, CLINIC, MUTED, RULE, SOFT, WHITE, Cell, DocumentInfo, DocumentPdf, clinic_timezone, join

KIND_LABEL = {"assistant": "VOICE ASSISTANT", "intake": "PATIENT INTAKE"}


class ConversationPdf(DocumentPdf):
    """The shared document page, with a header and footer for a conversation instead of an appointment."""

    def __init__(self, info: DocumentInfo, when: str):
        super().__init__(info)
        self.when = when

    def header(self) -> None:
        i = self.info
        right, left = self.w - self.r_margin, self.l_margin
        if self.page_no() == 1:
            self.set_fill_color(*ACCENT)
            self.rect(0, 0, self.w, 27, style="F")
            self.set_text_color(*WHITE)
            self.put(left, 7, 90, 8, CLINIC, "B", 17)
            self.put(left, 15.5, 90, 5, "Conversation transcript", "", 9)
            self.put(left + 95, 6, self.width - 95, 6, self.fit(i.title, self.width - 95, "B", 11), "B", 11, "R")
            self.put(left, 12.2, self.width, 5, self.when, "", 9, "R")
            self.status_pill(right, 18.4)
            self.set_y(31)
        else:
            edge = self.status_pill(right, 9)
            self.set_text_color(*ACCENT)
            self.put(left, 9, 30, 5.6, CLINIC, "B", 9)
            self.set_text_color(*MUTED)
            x = left + 32
            self.put(x, 9, edge - x - 3, 5.6, self.fit(join(self.when, i.title), edge - x - 3, "", 8.5), "", 8.5)
            self.set_draw_color(*ACCENT)
            self.set_line_width(0.4)
            self.line(left, 16.4, right, 16.4)
            self.set_y(20)

    def footer(self) -> None:
        y = self.h - 13
        self.set_draw_color(*RULE)
        self.set_line_width(0.2)
        self.line(self.l_margin, y, self.w - self.r_margin, y)
        self.set_text_color(*MUTED)
        self.put(self.l_margin, y + 1.2, 120, 4.5, "Confidential · Samvad conversation transcript", "", 7.5)
        label = f"Page {self.page_no()} of "
        x = self.w - self.r_margin - self.measure(label + "00", "", 7.5)
        self.put(x, y + 1.2, 40, 4.5, label + "{nb}", "", 7.5)


def _time(value: str | None, tz: dt.tzinfo) -> dt.datetime | None:
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(tz)


def render(session: dict[str, Any], messages: list[dict[str, Any]], *, generated_at: dt.datetime | None = None) -> bytes:
    tz = clinic_timezone()
    kind = session.get("kind") or "assistant"
    intake = kind == "intake"
    title = (session.get("title") or "").strip() or "Conversation"
    started = _time(session.get("started_at"), tz) or dt.datetime.now(tz)
    ended = _time(session.get("ended_at"), tz)
    when = f"{started:%d %b %Y, %H:%M}" + (f" - {ended:%H:%M}" if ended else "")

    pdf = ConversationPdf(
        DocumentInfo(
            title=title, department="", appointment_id="", date=started.date(), patient_code="", patient_name="",
            author="Samvad", status=(KIND_LABEL.get(kind, "CONVERSATION"), ACCENT, ACCENT_SOFT),
        ),
        when,
    )
    pdf.add_page()

    pdf.row([
        Cell(
            "\n".join([
                f"Started: {started:%d %b %Y, %H:%M %Z}",
                f"Ended: {ended:%d %b %Y, %H:%M %Z}" if ended else "Ended: still in progress when exported",
                f"Messages: {len(messages)}",
            ]),
            "CONVERSATION", lead=title, accent=ACCENT, fill=SOFT, title_color=ACCENT,
        )
    ])

    pdf.section("Transcript")
    if not messages:
        pdf.row([Cell("No messages in this conversation.", color=MUTED)])
    for m in messages:
        mine = m.get("role") == "user"
        speaker = ("Patient" if intake else "Doctor") if mine else "Samvad"
        language = m.get("language") or ""
        spoken = _time(m.get("created_at"), tz)
        heading = join(
            speaker,
            spoken and f"{spoken:%H:%M}",
            language and language != "en" and NAMES.get(language, language),
            "interrupted" if m.get("interrupted") else None,
        )
        english = (m.get("english") or "").strip()
        text = m.get("text") or ""
        pdf.row([
            Cell(
                text, heading,
                sub=f"English: {english}" if english and english != text.strip() else "",
                size=10, fill=WHITE if mine else SOFT, accent=ACCENT if mine else None,
            )
        ])

    if pdf.space() > 4:
        pdf.set_text_color(*MUTED)
        printed = (generated_at or dt.datetime.now(dt.UTC)).astimezone(tz)
        pdf.put(pdf.l_margin, pdf.get_y(), pdf.width, 4, f"Exported {printed:%d %b %Y, %H:%M %Z} from Samvad", "", 7.5, "R")
    return bytes(pdf.output())
