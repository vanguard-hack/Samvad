"""A consultation report as a PDF, laid out like a hospital consultation record.

Built from the stored report on each download (the database is the record; no copy of the
PDF is kept). The report's state (draft, approved, frozen) is on every page.

The layout (columns, page breaks, fonts) is in services/pdf_layout.py. Bilingual reports (Hindi,
Kannada or Tamil) set English and the patient's language side by side.
"""

from __future__ import annotations

import datetime as dt

from app.schemas.reports import SECTIONS, ReportOut
from app.services.pdf_layout import (
    ACCENT,
    ALERT,
    ALERT_SOFT,
    MUTED,
    NATIVE_INK,
    SEX,
    SOFT,
    WHITE,
    Cell,
    Color,
    DocumentInfo,
    DocumentPdf,
    clinic_timezone,
    date_text,
    department_name,
    join,
)

FILE_TYPES = {"application/pdf": "PDF", "image/png": "PNG image", "image/jpeg": "JPEG image", "image/webp": "WebP image", "text/plain": "Text"}
# Card titles that differ from the field's heading: the section bar already says it.
TITLES = {"chief_complaint": "Complaint"}
# State -> (label, text colour, fill).
STATUS: dict[str, tuple[str, Color, Color]] = {
    "draft": ("DRAFT - NOT APPROVED", (140, 30, 30), (253, 232, 232)),
    "approved": ("APPROVED - NOT YET FINAL", (124, 74, 3), (255, 243, 214)),
    "frozen": ("FINAL RECORD", (18, 92, 56), (222, 245, 232)),
}

# Headings and fixed text in the patient's language.
NATIVE: dict[str, dict[str, str]] = {
    "hi": {
        "language": "हिन्दी (Hindi)",
        "chief_complaint": "मुख्य शिकायतें",
        "present_illness": "वर्तमान बीमारी का इतिहास",
        "medical_history": "चिकित्सा इतिहास",
        "allergies": "एलर्जी",
        "current_medications": "वर्तमान दवाइयाँ",
        "examination": "जाँच के निष्कर्ष",
        "assessment": "क्लिनिकल आकलन",
        "doctor_notes": "डॉक्टर के नोट्स",
        "follow_up": "फ़ॉलो-अप",
        "title": "परामर्श रिपोर्ट",
        "not_translated": "अनुवाद उपलब्ध नहीं।",
        "disclaimer": (
            "यह रिपोर्ट परामर्श रिकॉर्ड से AI की सहायता से तैयार की गई और इलाज करने वाले डॉक्टर ने इसकी जाँच, "
            "सुधार और स्वीकृति की है; इसकी चिकित्सकीय सामग्री की ज़िम्मेदारी डॉक्टर की है। फ़्रीज़ होने के बाद यह अंतिम है "
            "और बदली नहीं जा सकती। अंग्रेज़ी पाठ ही मूल रिकॉर्ड है।"
        ),
    },
    "kn": {
        "language": "ಕನ್ನಡ (Kannada)",
        "chief_complaint": "ಮುಖ್ಯ ದೂರುಗಳು",
        "present_illness": "ಪ್ರಸ್ತುತ ಕಾಯಿಲೆಯ ಇತಿಹಾಸ",
        "medical_history": "ವೈದ್ಯಕೀಯ ಇತಿಹಾಸ",
        "allergies": "ಅಲರ್ಜಿಗಳು",
        "current_medications": "ಪ್ರಸ್ತುತ ಔಷಧಿಗಳು",
        "examination": "ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶಗಳು",
        "assessment": "ಕ್ಲಿನಿಕಲ್ ಮೌಲ್ಯಮಾಪನ",
        "doctor_notes": "ವೈದ್ಯರ ಟಿಪ್ಪಣಿಗಳು",
        "follow_up": "ಫಾಲೋ-ಅಪ್",
        "title": "ಸಮಾಲೋಚನೆ ವರದಿ",
        "not_translated": "ಅನುವಾದ ಲಭ್ಯವಿಲ್ಲ.",
        "disclaimer": (
            "ಈ ವರದಿಯನ್ನು ಸಮಾಲೋಚನೆಯ ದಾಖಲೆಯಿಂದ AI ಸಹಾಯದಿಂದ ಸಿದ್ಧಪಡಿಸಲಾಗಿದೆ ಮತ್ತು ಚಿಕಿತ್ಸೆ ನೀಡುವ ವೈದ್ಯರು ಪರಿಶೀಲಿಸಿ, "
            "ತಿದ್ದಿ ಅನುಮೋದಿಸಿದ್ದಾರೆ; ಇದರ ವೈದ್ಯಕೀಯ ವಿಷಯದ ಜವಾಬ್ದಾರಿ ವೈದ್ಯರದು. ಸ್ಥಿರಗೊಳಿಸಿದ ನಂತರ ಇದು ಅಂತಿಮ ಮತ್ತು "
            "ಬದಲಿಸಲಾಗದು. ಇಂಗ್ಲಿಷ್ ಪಠ್ಯವೇ ಮೂಲ ದಾಖಲೆ."
        ),
    },
    "ta": {
        "language": "தமிழ் (Tamil)",
        "chief_complaint": "முக்கிய புகார்கள்",
        "present_illness": "தற்போதைய நோயின் வரலாறு",
        "medical_history": "மருத்துவ வரலாறு",
        "allergies": "ஒவ்வாமைகள்",
        "current_medications": "தற்போதைய மருந்துகள்",
        "examination": "பரிசோதனை கண்டறிதல்கள்",
        "assessment": "மருத்துவ மதிப்பீடு",
        "doctor_notes": "மருத்துவரின் குறிப்புகள்",
        "follow_up": "தொடர் பரிசோதனை",
        "title": "ஆலோசனை அறிக்கை",
        "not_translated": "மொழிபெயர்ப்பு இல்லை.",
        "disclaimer": (
            "இந்த அறிக்கை ஆலோசனைப் பதிவிலிருந்து AI உதவியுடன் தயாரிக்கப்பட்டு, சிகிச்சை அளிக்கும் மருத்துவரால் சரிபார்க்கப்பட்டு, "
            "திருத்தப்பட்டு ஒப்புதல் அளிக்கப்பட்டது; இதன் மருத்துவ உள்ளடக்கத்திற்கு மருத்துவரே பொறுப்பு. முடக்கப்பட்ட பின் இது "
            "இறுதியானது, மாற்ற முடியாது. ஆங்கில உரையே மூலப் பதிவு."
        ),
    },
}


# ---- the report ----

def render(report: ReportOut, *, generated_at: dt.datetime | None = None) -> bytes:
    native, a, p = NATIVE.get(report.language) if report.translation else None, report.appointment, report.patient
    pdf = DocumentPdf(DocumentInfo(
        title="Consultation record", native_title=native["title"] if native else "", department=department_name(a),
        appointment_id=a.id, date=a.date, patient_code=p.code, patient_name=p.name, author=a.doctor.name, status=STATUS[report.status],
    ))
    tz = clinic_timezone()
    pdf.add_page()

    # Who and when: two cards, so each wraps on its own.
    age = f"{p.age} years" if p.age is not None else None
    panel = {"accent": ACCENT, "fill": SOFT, "title_color": ACCENT}
    pdf.row([
        Cell(f"{join(age, SEX.get(p.sex or ''))}\nPatient ID: {p.code}", "PATIENT", lead=p.name, **panel),
        Cell(f"{date_text(a.date)}, {a.start} - {a.end}\n{department_name(a)} · Visit {a.visit} · {a.id}", "CONSULTATION", lead=f"{a.doctor.name} ({a.doctor.id})", **panel),
    ])

    def field(name: str, **style: object) -> Cell:
        return Cell(getattr(report, name), TITLES.get(name, SECTIONS[name][0]), **style)

    def both(name: str, **style: object) -> None:
        pdf.bilingual(
            field(name, **style),
            Cell(getattr(report.translation, name), native[name], empty=native["not_translated"] if getattr(report, name) else "-", color=NATIVE_INK, **style),
        )

    groups: list[tuple[str, list[list[str]]]] = [
        ("Chief complaint", [["chief_complaint", "present_illness"]]),
        ("Background", [["medical_history", "current_medications", "allergies"]]),
        ("Examination and assessment", [["examination", "assessment"]]),
        ("Notes", [["doctor_notes"]]),
    ]
    alert = {"fill": ALERT_SOFT, "accent": ALERT, "title_color": ALERT}
    if native:
        pdf.row([
            Cell("English", size=8.5, style="B", color=MUTED, fill=WHITE, align="C"),
            Cell(native["language"], size=8.5, style="B", color=MUTED, fill=WHITE, align="C"),
        ], gap=1)
    for title, rows in groups:
        pdf.section(title)
        for names in rows:
            if native:
                for name in names:
                    both(name, **(alert if name == "allergies" else {}))
            else:
                pdf.cards([field(n, **(alert if n == "allergies" else {})) for n in names])

    pdf.section("Follow-up", native["follow_up"] if native else None)
    needed = report.follow_up_needed
    when = date_text(report.follow_up_date) if report.follow_up_date else "To be confirmed"
    pdf.row([
        Cell("Yes" if needed else "No", "Follow-up required", size=10.5, style="B", fill=SOFT),
        Cell(when if needed else "", "Suggested date", size=10.5, style="B", fill=SOFT, empty="-"),
    ])
    if needed:
        instructions = Cell(report.follow_up_instructions, "Instructions until then")
        if native:
            pdf.bilingual(
                instructions,
                Cell(
                    report.translation.follow_up_instructions, native["follow_up"], color=NATIVE_INK,
                    empty=native["not_translated"] if report.follow_up_instructions else "-",
                ),
            )
        else:
            pdf.row([instructions])

    if report.related_appointments:
        pdf.section("Previous appointments referred to")
        pdf.table(
            ["Appointment", "Date", "Doctor", "Summary"], [0.17, 0.17, 0.26, 0.4],
            [[r.id, date_text(r.date), r.doctor.name, r.report_summary or ""] for r in report.related_appointments],
        )
    if report.files:
        pdf.section("Attached documents")
        pdf.table(
            ["Document", "Type", "Size", "Added"], [0.52, 0.16, 0.14, 0.18],
            [[f.file_name, FILE_TYPES.get(f.content_type, f.content_type), _size(f.size_bytes), date_text(f.created_at.astimezone(tz).date())] for f in report.files],
        )

    _sign_off(pdf, report, native, tz, generated_at)
    return bytes(pdf.output())


def _sign_off(pdf: DocumentPdf, report: ReportOut, native: dict[str, str] | None, tz: dt.tzinfo, generated_at: dt.datetime | None) -> None:
    moment = lambda t: f"{t.astimezone(tz):%d %b %Y, %H:%M %Z}" if t else ""  # noqa: E731
    a = report.appointment
    details = "\n".join(
        f"{label}: {value}"
        for label, value in (
            ("Status", STATUS[report.status][0].capitalize()),
            ("Approved", moment(report.approved_at) or "Not yet"),
            ("Frozen", moment(report.frozen_at) or "Not yet"),
        )
    )
    # Kept on one page: the doctor's signature belongs with the approval it signs.
    pdf.section("Sign-off")
    pdf.row([
        Cell(details, "Record", fill=SOFT),
        Cell(f"{a.doctor.name} ({a.doctor.id})", "Signature and stamp", sign=True),
    ])
    if report.ai_sources:
        pdf.row([Cell(report.ai_sources, "Sources used for the AI draft", size=8.5)])
    notice = report.disclaimer
    if native:
        pdf.row([Cell(notice, "Disclaimer", size=7.5, color=MUTED), Cell(native["disclaimer"], size=7.5, color=MUTED, title=native["language"])], gap=1)
    else:
        pdf.row([Cell(notice, "Disclaimer", size=7.5, color=MUTED)], gap=1)
    if pdf.space() > 4:
        pdf.set_text_color(*MUTED)
        pdf.put(pdf.l_margin, pdf.get_y(), pdf.width, 4, f"Printed {moment(generated_at or dt.datetime.now(dt.UTC))} from Samvad", "", 7.5, "R")


def _size(size: int) -> str:
    return f"{size / 1024 / 1024:.1f} MB" if size >= 1024 * 1024 else f"{max(1, round(size / 1024))} KB"
