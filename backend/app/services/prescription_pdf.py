"""A prescription as a printable PDF (layout in services/pdf_layout.py).

Bilingual prescriptions print each entry in English with the patient's language under it.
A draft is marked on every page. The signature and seal boxes are left empty to sign and stamp.
"""

from __future__ import annotations

import datetime as dt

from app.schemas.prescriptions import MedicineOut, PrescriptionView
from app.services import prescription_wording as wording
from app.services.pdf_layout import ACCENT, MUTED, SEX, SOFT, Cell, Color, DocumentInfo, DocumentPdf, clinic_timezone, date_text, department_name, join

STATUS: dict[str, tuple[str, Color, Color]] = {
    "draft": ("DRAFT - NOT VALID", (140, 30, 30), (253, 232, 232)),
    "approved": ("APPROVED", (18, 92, 56), (222, 245, 232)),
}


def render(view: PrescriptionView, *, generated_at: dt.datetime | None = None) -> bytes:
    p, a, patient, doctor = view.prescription, view.appointment, view.patient, view.doctor
    assert p is not None
    labels = wording.LABELS[view.language] if p.translation else None
    tz = clinic_timezone()
    native = lambda key: labels[key] if labels else ""  # noqa: E731
    pdf = DocumentPdf(DocumentInfo(
        title="Prescription", native_title=native("title"), department=department_name(a), appointment_id=a.id, date=a.date,
        patient_code=patient.code, patient_name=patient.name, author=doctor.name, status=STATUS[p.status],
    ))
    pdf.add_page()

    age = f"{patient.age} years" if patient.age is not None else None
    panel = {"accent": ACCENT, "fill": SOFT, "title_color": ACCENT}
    credentials = join(doctor.qualifications, doctor.registration_number and f"Reg. no. {doctor.registration_number}")
    pdf.row([
        Cell(f"{join(age, SEX.get(patient.sex or ''))}\nPatient ID: {patient.code}", "PATIENT", lead=patient.name, **panel),
        Cell(
            "\n".join(x for x in (credentials or "Qualifications: not on record", f"{department_name(a)} · {doctor.id}", f"Consultation: {date_text(a.date)}, {a.start} - {a.end} · {a.id}") if x),
            "DOCTOR", lead=doctor.name, **panel,
        ),
    ])

    if p.doctor_notes:
        pdf.section("Doctor's notes", native("doctor_notes"))
        pdf.row(_text(p.doctor_notes, p.translation and p.translation.doctor_notes, labels))

    pdf.section("Rx  Medicines", native("medicines"))
    columns = [("Medicine", "medicine"), ("Dosage", "dosage"), ("Frequency", "frequency"), ("Duration", "duration"), ("Route", "route"), ("Instructions", "instructions")]
    pdf.table(
        [Cell("#"), *(Cell(title, sub=native(key)) for title, key in columns)],
        [0.05, 0.19, 0.12, 0.16, 0.13, 0.13, 0.22],
        [_medicine(n, m, view.language if labels else None) for n, m in enumerate(p.medicines, 1)] or [["", "No medicines yet", "", "", "", "", ""]],
    )

    if p.follow_up_date or p.follow_up_instructions:
        pdf.section("Follow-up", native("follow_up"))
        follow: list[Cell] = []
        if p.follow_up_date:
            follow.append(Cell(date_text(p.follow_up_date), "Date", style="B", fill=SOFT))
        if p.follow_up_instructions:
            follow += _text(p.follow_up_instructions, p.translation and p.translation.follow_up_instructions, labels)
        pdf.row(follow, [0.2, *([0.8 / (len(follow) - 1)] * (len(follow) - 1))] if p.follow_up_date and len(follow) > 1 else None)

    pdf.section("Approval")
    approved = f"{p.approved_at.astimezone(tz):%d %b %Y, %H:%M %Z}" if p.approved_at else "Not approved"
    pdf.row([
        Cell(f"Initials: {p.approved_initials or '-'}\nApproved: {approved}\n\n{_authorship(bool(labels))}", "Approved in Samvad", fill=SOFT, size=8.5),
        Cell(doctor.name, "Doctor's signature", sign=True),
        Cell(" ", "Official seal", seal=True),
    ], [0.42, 0.29, 0.29], gap=1)
    if pdf.space() > 4:
        pdf.set_text_color(*MUTED)
        when = (generated_at or dt.datetime.now(dt.UTC)).astimezone(tz)
        pdf.put(pdf.l_margin, pdf.get_y(), pdf.width, 4, f"Printed {when:%d %b %Y, %H:%M %Z} from Samvad", "", 7.5, "R")
    return bytes(pdf.output())


def _authorship(translated: bool) -> str:
    text = "Written and approved by the doctor, not by AI."
    if translated:
        text += " Notes and instructions were machine translated and reviewed by the doctor; the English text is the prescription."
    return text


def _text(english: str, native: str | None, labels: dict[str, str] | None) -> list[Cell]:
    """The doctor's words, with the translation beside them for a bilingual prescription."""
    return [Cell(english, "English"), Cell(native, labels["language"], empty="-")] if labels else [Cell(english)]


def _medicine(n: int, m: MedicineOut, language: str | None) -> list[str | Cell]:
    t = m.translation

    def both(english: str, native: str | None) -> Cell:
        return Cell(english, sub=(native or "") if language else "")

    coded = lambda of, code, own: both(of(m, "en"), (own if code == "other" else of(m, language)) if language else None)  # noqa: E731
    note_label = wording.LABELS[language]["note"] if language else ""
    return [
        str(n),
        Cell(m.name, style="B"),
        Cell(m.dosage, style="B"),
        coded(wording.frequency, m.frequency, t and t.frequency_other),
        both(wording.duration(m, "en"), wording.duration(m, language) if language else None),
        coded(wording.route, m.route, t and t.route_other),
        Cell(
            "\n".join(x for x in (m.instructions, m.notes and f"Note: {m.notes}") if x),
            sub="\n".join(x for x in ((t.instructions, t.notes and f"{note_label}: {t.notes}") if t else ()) if x),
        ),
    ]
