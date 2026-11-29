"""The delimited text format the Samvad agent writes reports (and their translations) in.

Report generation (prompt: services/prompts/report.py) answers with marker lines,
each followed by plain text:

    <<<CHIEF_COMPLAINT>>>
    Burning feet for two months; sugar readings above 200 after meals.
    <<<PRESENT_ILLNESS>>>
    ...
    <<<FOLLOW_UP_NEEDED>>>
    yes
    <<<FOLLOW_UP_DATE>>>
    2027-01-19
    <<<END>>>

Translation (prompt: services/prompts/translation.py) gets the English text in the
same markers (built by prompts.translation.request) and answers with the same markers
in the patient's language.

Plain markers survive any model output (no JSON escaping to get wrong), and the
parser is forgiving: text before the first marker or after END is ignored, a
missing section stays empty, unknown markers are skipped, and each section is
cut to the column's limit.
"""

import datetime as dt
import re
from dataclasses import dataclass, field
from typing import Any

from app.schemas.reports import SECTIONS, TRANSLATION_FACTOR

# Marker -> (report field, max length).
TEXT_MARKERS: dict[str, tuple[str, int]] = {
    **{name.upper(): (name, limit) for name, (_, limit) in SECTIONS.items()},
    "FOLLOW_UP_INSTRUCTIONS": ("follow_up_instructions", 1000),
    "SOURCES": ("ai_sources", 1000),
}
ORDER = [*(n.upper() for n in SECTIONS), "FOLLOW_UP_NEEDED", "FOLLOW_UP_DATE", "FOLLOW_UP_INSTRUCTIONS", "SOURCES"]
# The fields that are translated, and their markers (the same names as in the report).
TRANSLATED_FIELDS = [*SECTIONS, "follow_up_instructions"]
MARKER = re.compile(r"^[ \t]*<<<[ \t]*([A-Z][A-Z0-9_]*)[ \t]*>>>[ \t]*$", re.MULTILINE)
NOT_RECORDED = "Not recorded in the consultation."
NONE_WORDS = {"", "none", "no", "n/a", "na", "-", "nil"}


@dataclass
class ParsedReport:
    fields: dict[str, str | None] = field(default_factory=dict)
    follow_up_needed: bool = False
    follow_up_date: dt.date | None = None
    missing: list[str] = field(default_factory=list)  # markers that were not in the text

    @property
    def empty(self) -> bool:
        return not any(v for k, v in self.fields.items() if k != "ai_sources")

    def values(self) -> dict:
        """Columns for consultation_reports."""
        return {
            **self.fields,
            "follow_up_needed": self.follow_up_needed,
            "follow_up_date": self.follow_up_date.isoformat() if self.follow_up_date else None,
        }


def blocks(text: str) -> dict[str, str]:
    """{MARKER: its text} for every marker before END (the first one wins if repeated)."""
    text = text or ""
    found: dict[str, str] = {}
    matches = list(MARKER.finditer(text))
    for i, m in enumerate(matches):
        name = m.group(1)
        if name == "END":
            break
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        found.setdefault(name, text[m.end() : end].strip())
    return found


def parse_report(text: str, *, today: dt.date | None = None) -> ParsedReport:
    """Split the delimited report into fields. Never raises; see the module docstring."""
    found = blocks(text)
    out = ParsedReport(missing=[name for name in ORDER if name not in found])
    for marker, (name, limit) in TEXT_MARKERS.items():
        value = _clean(found.get(marker, ""))
        if name == "follow_up_instructions" and value.lower() in NONE_WORDS:
            value = ""
        out.fields[name] = value[:limit].strip() or None

    out.follow_up_needed = found.get("FOLLOW_UP_NEEDED", "").strip().lower().startswith(("y", "true"))
    out.follow_up_date = _date(found.get("FOLLOW_UP_DATE", ""), today) if out.follow_up_needed else None
    if not out.follow_up_needed:
        out.fields["follow_up_instructions"] = None
    return out


def parse_translation(text: str, english: dict[str, Any]) -> tuple[dict[str, str | None], list[str]]:
    """The translated fields (only those that have English text) and the markers that are missing."""
    found = blocks(text)
    out: dict[str, str | None] = {}
    missing: list[str] = []
    for name in TRANSLATED_FIELDS:
        if not (english.get(name) or "").strip():
            out[name] = None
            continue
        limit = (SECTIONS[name][1] if name in SECTIONS else 1000) * TRANSLATION_FACTOR
        value = _clean(found.get(name.upper(), ""))[:limit].strip()
        out[name] = value or None
        if not value:
            missing.append(name.upper())
    return out, missing


def _clean(value: str) -> str:
    """Plain text: no markdown emphasis or headings, at most one blank line in a row."""
    value = re.sub(r"(\*\*|__|`+)", "", value)
    value = re.sub(r"^#{1,6}\s+", "", value, flags=re.MULTILINE)
    return re.sub(r"\n{3,}", "\n\n", value).strip()


def _date(value: str, today: dt.date | None) -> dt.date | None:
    """A YYYY-MM-DD date in the text, if it is a real date and not in the past."""
    match = re.search(r"\d{4}-\d{2}-\d{2}", value)
    if not match:
        return None
    try:
        day = dt.date.fromisoformat(match.group(0))
    except ValueError:
        return None
    return day if today is None or day >= today else None
