"""A consultation report as a PDF, laid out like a hospital consultation record.

Built from the stored report on each download (the database is the record; no copy
of the PDF is kept). A report that is not frozen is marked DRAFT or APPROVED, NOT
FINAL on every page.

Bilingual reports (patient language Hindi, Kannada or Tamil) print each section in
English and then in the patient's language, with headings, follow-up and the
disclaimer in both.

Fonts: Noto Sans (Latin, Devanagari, Kannada, Tamil) from app/assets/fonts, built by
scripts/build_report_fonts.py. Text shaping (uharfbuzz) joins Indian-script letters
correctly, and Latin text inside Indian-script text (medicine names, ids) falls back
to the Latin font.
"""

from __future__ import annotations

import datetime as dt
from pathlib import Path

from fpdf import FPDF
from fpdf.enums import XPos, YPos

from app.schemas.reports import SECTIONS, ReportOut

FONTS = Path(__file__).resolve().parents[1] / "assets" / "fonts"
SCRIPTS = ("Latin", "Devanagari", "Kannada", "Tamil")
CLINIC = "Samvad Clinic"
DEPARTMENTS = {
    "generalMedicine": "General Medicine",
    "cardiology": "Cardiology",
    "endocrinology": "Endocrinology",
    "orthopaedics": "Orthopaedics",
    "pulmonology": "Pulmonology",
}
SEX = {"F": "Female", "M": "Male", "O": "Other"}
INK = (28, 33, 41)
MUTED = (100, 108, 120)
NATIVE_INK = (45, 55, 72)
RULE = (205, 210, 218)
ACCENT = (20, 83, 136)
WARN = (170, 40, 40)

# Headings and fixed text in the patient's language.
NATIVE: dict[str, dict[str, str]] = {
    "hi": {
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


class _ReportPdf(FPDF):
    def __init__(self, report: ReportOut):
        super().__init__(format="A4")
        self.report = report
        self.native = NATIVE.get(report.language) if report.translation else None
        self.set_margins(18, 16, 18)
        self.set_auto_page_break(True, margin=22)
        self.set_title(f"Consultation report {report.appointment.id}")
        self.set_author(report.appointment.doctor.name)
        self.set_creator("Samvad")
        for script in SCRIPTS:
            self.add_font(script, "", FONTS / f"NotoSans-{script}-Regular.ttf")
            self.add_font(script, "B", FONTS / f"NotoSans-{script}-Bold.ttf")
        self.set_fallback_fonts(list(SCRIPTS[1:]))
        self.set_text_shaping(True)

    def font(self, style: str = "", size: float = 10) -> None:
        self.set_font("Latin", style, size)

    def header(self) -> None:
        r = self.report
        self.font("B", 15)
        self.set_text_color(*ACCENT)
        self.cell(0, 8, CLINIC, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.font("", 9)
        self.set_text_color(*MUTED)
        department = DEPARTMENTS.get(r.appointment.doctor.department, r.appointment.doctor.department)
        title = "Outpatient consultation record"
        if self.native:
            title += f" / {self.native['title']}"
        self.cell(0, 5, f"Department of {department}  |  {title}", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        if r.status != "frozen":
            self.font("B", 9)
            self.set_text_color(*WARN)
            label = "DRAFT - NOT APPROVED" if r.status == "draft" else "APPROVED - NOT YET FINAL"
            self.cell(0, 5, label, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_draw_color(*ACCENT)
        self.set_line_width(0.6)
        self.line(self.l_margin, self.get_y() + 1.5, self.w - self.r_margin, self.get_y() + 1.5)
        self.ln(5)
        self.set_text_color(*INK)

    def footer(self) -> None:
        self.set_y(-16)
        self.set_draw_color(*RULE)
        self.set_line_width(0.2)
        self.line(self.l_margin, self.get_y(), self.w - self.r_margin, self.get_y())
        self.font("", 7.5)
        self.set_text_color(*MUTED)
        self.cell(0, 5, f"{self.report.appointment.id} | {self.report.patient.code}", new_x=XPos.RIGHT)
        self.set_x(self.l_margin)
        self.cell(0, 5, f"Page {self.page_no()} of {{nb}}", align="R")

    # ---- blocks ----
    def heading(self, title: str, native: str | None = None, keep_with: float = 40) -> None:
        """A section title; starts a new page when less than `keep_with` mm is left."""
        if self.get_y() > self.h - keep_with:
            self.add_page()
        self.ln(2)
        self.font("B", 10.5)
        self.set_text_color(*ACCENT)
        text = title.upper() + (f"  /  {native}" if native else "")
        self.cell(0, 6, text, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_draw_color(*RULE)
        self.set_line_width(0.2)
        self.line(self.l_margin, self.get_y(), self.w - self.r_margin, self.get_y())
        self.ln(1.5)
        self.set_text_color(*INK)

    def paragraph(self, text: str | None, empty: str = "Not recorded.", native: bool = False) -> None:
        self.font("", 10)
        color = NATIVE_INK if native else INK
        if not (text or "").strip():
            color = MUTED
            text = empty
        self.set_text_color(*color)
        if native:
            self.set_x(self.l_margin + 4)
            self.multi_cell(self.w - self.l_margin - self.r_margin - 4, 5.6, text, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        else:
            self.multi_cell(0, 5, text, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_text_color(*INK)
        self.ln(1)

    def native_paragraph(self, field: str) -> None:
        if not self.native or not self.report.translation:
            return
        self.paragraph(getattr(self.report.translation, field), empty=self.native["not_translated"], native=True)

    def grid(self, rows: list[tuple[str, str]]) -> None:
        """Two label/value pairs per line."""
        width = (self.w - self.l_margin - self.r_margin) / 2
        for i in range(0, len(rows), 2):
            for label, value in rows[i : i + 2]:
                self.font("", 8)
                self.set_text_color(*MUTED)
                self.cell(30, 5.5, label)
                self.font("B", 9.5)
                self.set_text_color(*INK)
                self.cell(width - 30, 5.5, value)
            self.ln(5.5)


def render(report: ReportOut, *, generated_at: dt.datetime | None = None) -> bytes:
    pdf = _ReportPdf(report)
    native = pdf.native
    pdf.alias_nb_pages()
    pdf.add_page()
    a, p = report.appointment, report.patient

    pdf.heading("Patient and consultation")
    pdf.grid([
        ("Patient", p.name),
        ("Patient ID", p.code),
        ("Age / Sex", f"{p.age if p.age is not None else '-'} / {SEX.get(p.sex or '', '-')}"),
        ("Appointment", a.id),
        ("Date", a.date.strftime("%d %b %Y")),
        ("Time", f"{a.start} - {a.end}"),
        ("Doctor", f"{a.doctor.name} ({a.doctor.id})"),
        ("Visit", str(a.visit)),
    ])

    for name, (heading, _) in SECTIONS.items():
        pdf.heading(heading, native[name] if native else None)
        pdf.paragraph(getattr(report, name))
        pdf.native_paragraph(name)

    pdf.heading("Follow-up", native["follow_up"] if native else None)
    if report.follow_up_needed:
        when = report.follow_up_date.strftime("%d %b %Y") if report.follow_up_date else "Date to be confirmed"
        pdf.grid([("Required", "Yes"), ("Suggested date", when)])
        pdf.paragraph(report.follow_up_instructions, empty="No instructions recorded.")
        if report.follow_up_instructions:
            pdf.native_paragraph("follow_up_instructions")
    else:
        pdf.grid([("Required", "No"), ("", "")])

    if report.related_appointments:
        pdf.heading("Previous appointments referred to")
        for r in report.related_appointments:
            line = f"{r.id}  |  {r.date.strftime('%d %b %Y')}  |  {r.doctor.name}"
            if r.report_summary:
                line += f"  |  {r.report_summary}"
            pdf.paragraph(line)

    if report.files:
        pdf.heading("Attached documents")
        for f in report.files:
            pdf.paragraph(f"{f.file_name}  ({max(1, round(f.size_bytes / 1024))} KB, added {f.created_at:%d %b %Y})")

    pdf.heading("Sign-off", keep_with=90 if native else 75)  # keep the sign-off and disclaimer together
    rows = [("Treating doctor", a.doctor.name), ("Status", report.status.capitalize())]
    if report.approved_at:
        rows.append(("Approved", f"{report.approved_at:%d %b %Y %H:%M} UTC"))
    if report.frozen_at:
        rows.append(("Frozen", f"{report.frozen_at:%d %b %Y %H:%M} UTC"))
    if report.ai_sources:
        rows.append(("AI sources", report.ai_sources[:60]))
    pdf.grid(rows)
    pdf.ln(2)
    pdf.font("", 8)
    pdf.set_text_color(*MUTED)
    printed = (generated_at or dt.datetime.now(dt.UTC)).strftime("%d %b %Y %H:%M UTC")
    pdf.multi_cell(0, 4, f"Disclaimer: {report.disclaimer}", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    if native:
        pdf.ln(1)
        pdf.multi_cell(0, 4.6, native["disclaimer"], new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(1)
    pdf.multi_cell(0, 4, f"Printed {printed} from Samvad.", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    return bytes(pdf.output())
