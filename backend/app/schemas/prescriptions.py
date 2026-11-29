"""Prescription schemas (camelCase JSON, like the appointment schemas).

A prescription belongs to one appointment, is written by the doctor and moves
draft -> approved (locked; reopening returns it to draft). See
supabase/migrations/20261129080000_prescriptions.sql.
"""

import datetime as dt
import re
import unicodedata
import uuid
from typing import Annotated, Literal

from pydantic import AfterValidator, Field, model_validator

from app.schemas.appointments import CamelModel
from app.schemas.reports import PatientAppointment, ReportPatient

PrescriptionStatus = Literal["draft", "approved"]
Frequency = Literal[
    "once", "onceDaily", "twiceDaily", "threeTimesDaily", "fourTimesDaily", "every4Hours", "every6Hours", "every8Hours",
    "every12Hours", "morning", "bedtime", "alternateDays", "weekly", "asNeeded", "other",
]
DurationUnit = Literal["days", "weeks", "months", "singleDose", "untilReview", "longTerm"]
Route = Literal[
    "oral", "sublingual", "topical", "inhalation", "nasal", "eye", "ear", "intravenous", "intramuscular", "subcutaneous",
    "rectal", "vaginal", "other",
]
COUNTED_UNITS = ("days", "weeks", "months")
MAX_MEDICINES = 30


def _no_control_characters(value: str | None) -> str | None:
    """Plain text: line breaks allowed, other control characters removed; blank means not given."""
    if value is None:
        return None
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    value = "".join(c for c in value if c == "\n" or unicodedata.category(c) != "Cc").strip()
    return value or None


def _one_line(value: str | None) -> str | None:
    value = _no_control_characters(value)
    return re.sub(r"\s+", " ", value) if value else None


def _required(value: str) -> str:
    value = _one_line(value)
    if not value:
        raise ValueError("must not be blank")
    return value


Required = Annotated[str, AfterValidator(_required)]
Line = Annotated[str | None, AfterValidator(_one_line)]
Text = Annotated[str | None, AfterValidator(_no_control_characters)]


class MedicineFields(CamelModel):
    name: Required = Field(min_length=1, max_length=120)
    dosage: Required = Field(min_length=1, max_length=80, description="As printed, e.g. 500 mg or 1 tablet")
    frequency: Frequency
    frequency_other: Line = Field(default=None, max_length=120, description="Required with frequency 'other'")
    duration_value: int | None = Field(default=None, ge=1, le=365, description="Required with days, weeks and months")
    duration_unit: DurationUnit
    route: Route
    route_other: Line = Field(default=None, max_length=80, description="Required with route 'other'")
    instructions: Text = Field(default=None, max_length=500)
    notes: Text = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def consistent(self) -> "MedicineFields":
        for label, code, other in (("frequency", self.frequency, self.frequency_other), ("route", self.route, self.route_other)):
            if code == "other" and not other:
                raise ValueError(f"describe the {label} when it is 'other'")
            if code != "other" and other:
                raise ValueError(f"{label} details are only for {label} 'other'")
        if self.duration_unit in COUNTED_UNITS and self.duration_value is None:
            raise ValueError("give the number of days, weeks or months")
        if self.duration_unit not in COUNTED_UNITS and self.duration_value is not None:
            raise ValueError("this duration has no number")
        return self


class PrescriptionIn(CamelModel):
    """PUT body: the whole prescription, as the doctor wrote it."""

    version: int | None = Field(default=None, ge=1, description="The version being edited; omit for a new prescription")
    medicines: list[MedicineFields] = Field(default_factory=list, max_length=MAX_MEDICINES)
    doctor_notes: Text = Field(default=None, max_length=2000)
    follow_up_date: dt.date | None = None
    follow_up_instructions: Text = Field(default=None, max_length=1000)


class VersionIn(CamelModel):
    version: int = Field(ge=1, description="The version on screen; 409 if it has changed since")


class ApproveIn(VersionIn):
    initials: Required = Field(min_length=1, max_length=8, description="The approving doctor's initials")
    reviewed: Literal[True] = Field(description="The doctor has reviewed the final prescription")


class MedicineTranslation(CamelModel):
    frequency_other: str | None = None
    route_other: str | None = None
    instructions: str | None = None
    notes: str | None = None


class MedicineOut(MedicineFields):
    id: uuid.UUID
    translation: MedicineTranslation | None = None


class PrescriptionTranslation(CamelModel):
    language: str
    language_name: str
    doctor_notes: str | None = None
    follow_up_instructions: str | None = None


class PrescribingDoctor(CamelModel):
    id: str
    name: str
    department: str
    qualifications: str | None = None
    registration_number: str | None = None


class PrescriptionOut(CamelModel):
    id: uuid.UUID
    status: PrescriptionStatus
    version: int
    medicines: list[MedicineOut]
    doctor_notes: str | None = None
    follow_up_date: dt.date | None = None
    follow_up_instructions: str | None = None
    translation: PrescriptionTranslation | None = Field(default=None, description="Null until translated, or for English only")
    approved_initials: str | None = None
    approved_at: dt.datetime | None = None
    updated_at: dt.datetime


class PrescriptionView(CamelModel):
    """The prescription and what it is written for. `prescription` is null until the first save."""

    appointment: PatientAppointment
    patient: ReportPatient
    patient_allergies: str | None = Field(default=None, description="From the patient record, shown while prescribing")
    doctor: PrescribingDoctor
    language: str = Field(description="The second language of the prescription (hi, kn, ta), or en for English only")
    prescription: PrescriptionOut | None = None
