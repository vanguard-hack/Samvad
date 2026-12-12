"""The report PDF: any amount of text keeps its structure, stays on the page and is printed in full."""

import re
import uuid
from types import SimpleNamespace

import pytest

from app.schemas.reports import SECTIONS, ReportOut
from app.services import report_pdf
from app.services.pdf_layout import JOINERS, DocumentPdf, _font_of, printable

APPOINTMENT = {
    "id": "APT-2030", "date": "2026-12-15", "start": "09:00", "end": "09:30", "language": "hi", "visit": 7, "status": "closed",
    "doctor": {"id": "DOC-03", "name": "Dr. Farah Siddiqui", "department": "endocrinology"},
}
LONG = {
    "en": "Patient reports intermittent symptoms with gradual progression. ",
    "hi": "मरीज़ को धीरे-धीरे बढ़ने वाले लक्षण, बीच-बीच में होते हैं। ",
    "kn": "ರೋಗಿಗೆ ಎರಡು ತಿಂಗಳಿಂದ, ಕಾಲುಗಳಲ್ಲಿ ಉರಿ. ",
    "ta": "நோயாளிக்கு இரண்டு மாதங்களாக, கால்களில் எரிச்சல். ",
}


def report(**changes) -> ReportOut:
    return ReportOut.model_validate({
        "id": str(uuid.uuid4()), "status": "frozen", "language": "en", "appointment": APPOINTMENT,
        "patient": {"code": "SMV-1001", "name": "Lakshmi Narayan", "age": 58, "sex": "F"},
        "createdAt": "2026-12-15T05:00:00Z", "updatedAt": "2026-12-15T05:00:00Z", **changes,
    })


def sections(text: str, factor: int = 1) -> dict:
    return {name: (text * 400)[: limit * factor] for name, (_, limit) in SECTIONS.items()}


def bilingual(language: str, **fields) -> dict:
    return {"language": language, "translation": {"language": language, "language_name": language, "updated_at": "2026-12-15T05:00:00Z", **fields}}


@pytest.fixture
def printed(monkeypatch):
    """Everything printed, with its place, plus the boxes drawn."""
    seen = SimpleNamespace(text=[], boxes=[], pages=0)
    real_print, real_paint = DocumentPdf._print, DocumentPdf._paint

    def spy_print(self, x, y, h, run, *rest):
        width = real_print(self, x, y, h, run, *rest)
        seen.text.append((self.page_no(), x, y, width, h, run))
        seen.pages = self.page_no()
        return width

    def spy_paint(self, cells, boxes, titles, parts, y, h, *rest):
        seen.boxes += [(self.page_no(), x, y, w, h) for x, w in boxes]
        return real_paint(self, cells, boxes, titles, parts, y, h, *rest)

    monkeypatch.setattr(DocumentPdf, "_print", spy_print)
    monkeypatch.setattr(DocumentPdf, "_paint", spy_paint)
    return seen


def words(text: str) -> str:
    return "".join(text.split())


def body(seen) -> str:
    return words("".join(run for *_, run in seen.text))


CASES = {
    "empty": {"status": "draft"},
    "one line each": sections("Short note. ", 1) | {name: "Short note." for name in SECTIONS},
    "every field full": sections(LONG["en"]),
    "one field full": {"examination": sections(LONG["en"])["examination"]},
    "one endless word": {"assessment": "x" * 4000, "allergies": "y" * 1000},
    "hundreds of list lines": {"current_medications": "\n".join(f"- M{n} 5 mg" for n in range(150)), "doctor_notes": "\n".join(f"{n % 99 + 1}. Step" for n in range(400))},
    "only blank lines": {"doctor_notes": "\n \n-\n* \n", "assessment": "\t"},
    "long names": {"patient": {"code": "SMV-1001", "name": "Srinivasa Venkataraghavan Ramanathan Krishnamurthy Pillai Iyer"[:80], "age": 120, "sex": "O"}},
    "many documents": {"files": [{"id": str(uuid.uuid4()), "file_name": "a_long_name_" * 16, "content_type": "application/pdf", "size_bytes": 9, "created_at": "2026-12-15T05:00:00Z"}] * 20,
                       "related_appointments": [{**APPOINTMENT, "report_summary": "s" * 160}] * 10},
    **{f"bilingual {code}": {**sections(LONG["en"]), **bilingual(code, **sections(LONG[code], 2))} for code in ("hi", "kn", "ta")},
    "half translated": {**sections(LONG["en"]), **bilingual("hi", chief_complaint="खांसी")},
}


@pytest.mark.parametrize("name", CASES)
def test_structure_holds_for_every_size_of_content(name, printed):
    pdf = report_pdf.render(report(**CASES[name]))
    assert pdf.startswith(b"%PDF-")
    for page, x, y, w, h, run in printed.text:
        if "{nb}" not in run:  # the page count: its place is shorter once filled in
            assert x >= 14.9 and x + w <= 195.6, (page, run)  # inside the margins
        assert y >= 0 and y + h <= 297, (page, run)
    for page, x, y, w, h in printed.boxes:
        assert x >= 14.9 and x + w <= 195.1 and h > 0
        assert y + h <= 297 - 18 + 0.01, "a box runs into the footer"
    for n, (page, x, y, w, h) in enumerate(printed.boxes):  # boxes never overlap
        for other, x2, y2, w2, h2 in printed.boxes[n + 1 : n + 12]:
            if page == other:
                assert x + w <= x2 + 0.01 or x2 + w2 <= x + 0.01 or y + h <= y2 + 0.01 or y2 + h2 <= y + 0.01
    heads = {run for *_, run in printed.text}
    for title in ("Chief complaint", "Background", "Examination and assessment", "Notes", "Follow-up", "Sign-off"):
        assert any(run.startswith(title) for run in heads), title


@pytest.mark.parametrize("name", ["every field full", "one endless word", "hundreds of list lines", "bilingual hi", "bilingual kn", "bilingual ta"])
def test_nothing_is_cut(name, printed):
    case = CASES[name]
    report_pdf.render(report(**case))
    text = body(printed)
    for source in (case, (case.get("translation") or {})):
        for field in SECTIONS:
            for line in (source.get(field) or "").split("\n"):
                expected = words(re.sub(r"^(-|\d+\.) ", "", line))
                for start in range(0, len(expected), 400):  # in pieces: a page break may fall between them
                    piece = expected[start : start + 12]
                    assert piece in text, (field, piece)
    if name == "one endless word":
        assert text.count("x") >= 4000 and text.count("y") >= 1000


def test_a_section_bar_always_has_its_first_row_on_the_same_page(printed):
    for lines in range(1, 60):  # push the sections down a page, line by line
        printed.text.clear(), printed.boxes.clear()
        report_pdf.render(report(chief_complaint="\n".join(["line"] * lines)))
        for title in ("Background", "Examination and assessment", "Notes", "Follow-up", "Sign-off"):
            page, _, y, *_ = next(t for t in printed.text if t[5].startswith(title))
            assert any(p == page and 0 < top - y < 12 for p, _, top, _, _ in printed.boxes), (lines, title)


def test_short_fields_share_a_row_and_a_long_one_takes_the_full_width(printed):
    report_pdf.render(report(medical_history="Diabetes", allergies="None", current_medications="Metformin"))
    assert sorted({round(w) for *_, w, _ in printed.boxes}) == [58, 89, 180]
    printed.boxes.clear()
    report_pdf.render(report(allergies="long text " * 90))
    assert 58 not in {round(w) for *_, w, _ in printed.boxes}


def test_tables_repeat_their_header_on_the_next_page(printed):
    report_pdf.render(report(**{**CASES["many documents"], "related_appointments": [{**APPOINTMENT, "report_summary": "s" * 160}] * 30}))
    assert len({page for page, *_, run in printed.text if run == "Appointment"}) >= 2


def test_attached_documents_are_not_printed(printed):
    report_pdf.render(report(**CASES["many documents"]))
    assert "a_long_name_" not in "".join(run for *_, run in printed.text)


def test_the_patient_id_is_on_every_page_and_the_state_on_none(printed):
    long_name = {"code": "SMV-1001", "name": "Very Long Name " * 5, "age": 5, "sex": "M"}
    for status in ("draft", "approved", "frozen"):
        printed.text.clear()
        report_pdf.render(report(status=status, patient=long_name, **sections(LONG["en"])))
        pages = {page for page, *_ in printed.text}
        assert len(pages) > 3
        text = " ".join(run for *_, run in printed.text)
        assert not any(word in text for word in ("DRAFT", "APPROVED", "FINAL RECORD", "Frozen:", "Status:"))
        assert {page for page, _, y, *_, run in printed.text if "SMV-1001" in run and y < 20} == pages - {1}


@pytest.mark.parametrize(("text", "shown"), [
    ("½ tablet, 2½ ml", "½ tablet, 2½ ml"), ("5 µg ±2 37°C m²", "5 µg ±2 37°C m²"), ("2⅓", "2 1/3"), ("10⁹/L", "10^9/L"), ("SpO₂ ≥ 94", "SpO₂ ≥ 94"),
    ("α β Δ", "α β Δ"), ("a→b", "a->b"), ("Zoë Ångström", "Zoë Ångström"), ("ok\x00\x07\u200b", "ok"), ("😀😀 hi", "? hi"), ("a\r\nb", "a\nb"),
])
def test_symbols_keep_their_meaning(text, shown):
    got = printable(text)
    assert got in (shown, shown.replace("₂", "2").replace("≥", ">="))
    assert got == printable(got)
    for bad in ("12 tablet", "109", "10 9", "m2 "):  # ½ must never read 12, nor 10⁹ 109
        assert bad not in got


def test_every_printed_character_has_a_glyph(printed):
    report_pdf.render(report(**bilingual("hi", chief_complaint="खांसी, 2 दिन; ½ गोली"), chief_complaint="తెలుగు ½ µg ≥ 5 العربية 😀 漢字"))
    fonts = _font_of()
    missing = {c for *_, run in printed.text for c in run if c not in fonts and c not in JOINERS}
    assert not missing
    assert "खांसी,2दिन;½गोली" in body(printed)  # the comma and semicolon too
