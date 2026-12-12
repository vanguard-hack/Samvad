"""Consultation report schemas (camelCase JSON, like the appointment schemas).

A report belongs to one appointment and moves draft -> approved -> frozen.
See supabase/migrations/20261128200000_consultation_reports.sql.
"""

import datetime as dt
import uuid
from typing import Literal

from pydantic import Field

from app.schemas.appointments import AppointmentStatus, CamelModel, DoctorDetails, Severity, Sex

ReportStatus = Literal["draft", "approved", "frozen"]

# The report's text sections in display order: field -> (heading, max length).
SECTIONS: dict[str, tuple[str, int]] = {
    "chief_complaint": ("Chief complaints", 2000),
    "present_illness": ("History of present illness", 4000),
    "medical_history": ("Medical history", 4000),
    "allergies": ("Allergies", 1000),
    "current_medications": ("Current medications", 2000),
    "examination": ("Examination findings", 4000),
    "assessment": ("Clinical assessment", 4000),
    "doctor_notes": ("Doctor's notes", 4000),
}

# Languages a report is also written in, besides English: the patient's registered language
# when it is one of these (the app's interface languages). Others get English only.
REPORT_LANGUAGES: dict[str, str] = {"hi": "Hindi", "kn": "Kannada", "ta": "Tamil"}
# Translations may run longer than the English text (Indian scripts use more characters).
TRANSLATION_FACTOR = 2

MAX_RELATED = 10
APPOINTMENT_ID_PATTERN = r"^APT-\d{4,}$"

DISCLAIMER = (
    "This report was drafted with AI assistance from the consultation record and was reviewed, edited "
    "and approved by the treating doctor, who is responsible for its clinical content. Once frozen it is "
    "final and cannot be edited. It does not replace the doctor's clinical judgement."
)


class ReportFields(CamelModel):
    """The editable content of a report. In an edit, a field left out stays as it is."""

    chief_complaint: str | None = Field(default=None, max_length=2000)
    present_illness: str | None = Field(default=None, max_length=4000)
    medical_history: str | None = Field(default=None, max_length=4000)
    allergies: str | None = Field(default=None, max_length=1000)
    current_medications: str | None = Field(default=None, max_length=2000)
    examination: str | None = Field(default=None, max_length=4000)
    assessment: str | None = Field(default=None, max_length=4000)
    doctor_notes: str | None = Field(default=None, max_length=4000)
    follow_up_needed: bool | None = None
    follow_up_date: dt.date | None = None
    follow_up_instructions: str | None = Field(default=None, max_length=1000)


class ReportTranslationFields(CamelModel):
    """The report's text in the patient's language. In an edit, a field left out stays as it is."""

    chief_complaint: str | None = Field(default=None, max_length=4000)
    present_illness: str | None = Field(default=None, max_length=8000)
    medical_history: str | None = Field(default=None, max_length=8000)
    allergies: str | None = Field(default=None, max_length=2000)
    current_medications: str | None = Field(default=None, max_length=4000)
    examination: str | None = Field(default=None, max_length=8000)
    assessment: str | None = Field(default=None, max_length=8000)
    doctor_notes: str | None = Field(default=None, max_length=8000)
    follow_up_instructions: str | None = Field(default=None, max_length=2000)


class ReportTranslationOut(ReportTranslationFields):
    language: str = Field(description="hi, kn or ta")
    language_name: str
    updated_at: dt.datetime


class ReportEditIn(ReportFields):
    """PATCH body. Editing an approved report returns it to draft."""


    related_appointment_ids: list[str] | None = Field(
        default=None,
        max_length=MAX_RELATED,
        description="Earlier appointments (APT-####) of the same patient to link; replaces the current links",
    )


class GenerateReportIn(CamelModel):
    """POST .../report/generate body. Everything is optional."""

    notes: str | None = Field(
        default=None,
        max_length=20000,
        description="The doctor's notes or a pasted transcript of the consultation, used with the recorded meeting",
    )
    related_appointment_ids: list[str] | None = Field(
        default=None,
        max_length=MAX_RELATED,
        description="Earlier appointments (APT-####) to take into account; default: the patient's last three",
    )


class FreezeIn(CamelModel):
    acknowledge_disclaimer: bool = Field(description="Must be true: the doctor accepted the disclaimer")


class ReportFile(CamelModel):
    id: uuid.UUID
    file_name: str
    content_type: str
    size_bytes: int
    created_at: dt.datetime


class FileUrlOut(CamelModel):
    url: str
    expires_in: int


class ReportPatient(CamelModel):
    """The patient as on the report header (from the patient record)."""

    id: uuid.UUID | None = None
    code: str = Field(description="SMV-####")
    name: str
    age: int | None = None
    sex: Sex | None = None


class PatientAppointment(CamelModel):
    """One appointment in a patient's history (newest first), with its report's state."""

    id: str = Field(description="APT-####")
    date: dt.date
    start: str
    end: str
    doctor: DoctorDetails
    language: str
    visit: int
    status: AppointmentStatus
    severity: Severity | None = None
    report_status: ReportStatus | None = None
    prescription_status: Literal["draft", "approved"] | None = None
    report_summary: str | None = Field(default=None, description="The report's chief complaints, shortened")
    follow_up_date: dt.date | None = None
    mine: bool = Field(default=True, description="Booked by the signed-in doctor; other doctors' visits are view-only")


class PatientHistoryOut(CamelModel):
    patient_id: uuid.UUID
    appointments: list[PatientAppointment]


class ReportOut(ReportFields):
    id: uuid.UUID
    status: ReportStatus
    language: str = Field(description="The report's second language (hi, kn, ta), or en for English only")
    translation: ReportTranslationOut | None = Field(
        default=None,
        description="The text in the patient's language, written by the Samvad agent from the saved English; "
        "null for English-only reports or when translating failed",
    )
    translation_error: str | None = Field(
        default=None, description="Set when this request saved the English but could not translate it"
    )
    appointment: PatientAppointment
    patient: ReportPatient
    follow_up_needed: bool = False
    ai_sources: str | None = None
    generated_at: dt.datetime | None = None
    approved_at: dt.datetime | None = None
    frozen_at: dt.datetime | None = None
    disclaimer_acknowledged: bool = False
    created_at: dt.datetime
    updated_at: dt.datetime
    related_appointments: list[PatientAppointment] = Field(default_factory=list)
    files: list[ReportFile] = Field(default_factory=list)
    disclaimer: str = DISCLAIMER
