"""Prescriptions: the doctor writes and saves -> translates the free text -> reviews -> approves.

Nothing here is written by AI. For a patient who registered Hindi, Kannada or Tamil, "generate"
translates only the doctor's own free text (notes, instructions); frequency, duration and route
print from fixed wording and medicine names and doses are never translated. A translation that
changes a number is refused. A bilingual prescription can be approved only once translated.

Every call runs as the signed-in doctor, so row-level security limits it to their appointments;
the database also enforces versions and the lock on approved prescriptions.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from typing import Any

from fastapi import HTTPException, status

from app.repositories.clinic_repository import DoctorRepository
from app.repositories.prescription_repository import PrescriptionRepository
from app.repositories.report_repository import AppointmentRecords, PatientRecords
from app.schemas.prescriptions import (
    ApproveIn,
    MedicineFields,
    MedicineOut,
    MedicineTranslation,
    PrescribingDoctor,
    PrescriptionIn,
    PrescriptionOut,
    PrescriptionTranslation,
    PrescriptionView,
    VersionIn,
)
from app.schemas.reports import REPORT_LANGUAGES, TRANSLATION_FACTOR, ReportPatient
from app.services import report_format
from app.services.appointment_service import ensure_owner
from app.services.prompts import UseCase
from app.services.prompts import translation as translation_prompt
from app.services.report_service import Drafter, report_language, to_patient_appointment

log = logging.getLogger("samvad.prescriptions")

# Free text that is translated, and its limit in the translation tables.
MEDICINE_TEXT = {"frequency_other": 240, "route_other": 160, "instructions": 1000, "notes": 1000}
DOCUMENT_TEXT = {"doctor_notes": 2000 * TRANSLATION_FACTOR, "follow_up_instructions": 1000 * TRANSLATION_FACTOR}
NONE_YET = "No prescription for this appointment yet"
CHANGED = "This prescription was changed elsewhere. Reload it and try again"
_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
# English number words: a translation may write these as digits ("twice" -> "2 ...").
_WORDS = {
    "one": "1", "once": "1", "two": "2", "twice": "2", "three": "3", "thrice": "3", "four": "4", "five": "5", "six": "6",
    "seven": "7", "eight": "8", "nine": "9", "ten": "10", "twelve": "12",
}
_WORD = re.compile(rf"\b({'|'.join(_WORDS)})\b", re.IGNORECASE)


@dataclass
class PrescriptionStore:
    """The repositories a prescription call uses, all acting as one signed-in doctor."""

    prescriptions: PrescriptionRepository
    appointments: AppointmentRecords
    patients: PatientRecords
    doctors: DoctorRepository
    # Who is signed in: they read every doctor's prescriptions, but write only their own.
    user_id: str | None = None

    @classmethod
    def for_token(cls, token: str, user_id: str | None = None) -> PrescriptionStore:
        return cls(
            user_id=user_id,
            prescriptions=PrescriptionRepository(token),
            appointments=AppointmentRecords(token),
            patients=PatientRecords(token),
            doctors=DoctorRepository(token),
        )


async def view(appointment_id: str, store: PrescriptionStore) -> PrescriptionView:
    return await _view(await _appointment(appointment_id, store), store)


async def save(appointment_id: str, body: PrescriptionIn, store: PrescriptionStore) -> PrescriptionView:
    """Replace the prescription with what the doctor wrote (all or nothing); removes its translation."""
    appointment = await _appointment(appointment_id, store, write=True)
    _ensure_not_cancelled(appointment)
    if body.follow_up_date and body.follow_up_date < dt.date.fromisoformat(appointment["appointment_date"]):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The follow-up date must be on or after the consultation date")
    doc = body.model_dump(mode="json", exclude={"version"})
    await store.prescriptions.save(appointment["id"], body.version, doc)
    return await _view(appointment, store)


async def generate(appointment_id: str, body: VersionIn, store: PrescriptionStore, agent: Drafter) -> PrescriptionView:
    """Prepare the final prescription in the patient's language: translate the doctor's free text."""
    appointment = await _appointment(appointment_id, store, write=True)
    _ensure_not_cancelled(appointment)
    current = await _view(appointment, store)
    prescription = _checked(current, body.version, draft=True)
    if not prescription.medicines:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Add at least one medicine first")
    if current.language == "en" or prescription.translation is not None:
        return current  # nothing to translate, or this version already is

    doc = await _translated(prescription, current.language, agent)
    await store.prescriptions.save_translation(appointment["id"], prescription.version, current.language, doc)
    return await _view(appointment, store)


async def approve(appointment_id: str, body: ApproveIn, store: PrescriptionStore) -> PrescriptionView:
    appointment = await _appointment(appointment_id, store, write=True)
    _ensure_not_cancelled(appointment)
    current = await _view(appointment, store)
    prescription = _checked(current, body.version, draft=True)
    if not prescription.medicines:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Add at least one medicine before approving the prescription")
    if current.language != "en" and prescription.translation is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Generate the {REPORT_LANGUAGES[current.language]} prescription and review it before approving",
        )
    # The database fills in who approved and when.
    await store.prescriptions.set_status(str(prescription.id), body.version, {"status": "approved", "approved_initials": body.initials})
    return await _view(appointment, store)


async def reopen(appointment_id: str, body: VersionIn, store: PrescriptionStore) -> PrescriptionView:
    """Unlock an approved prescription; it must be approved again."""
    appointment = await _appointment(appointment_id, store, write=True)
    current = await _view(appointment, store)
    prescription = _checked(current, body.version, draft=False)
    if prescription.status != "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "This prescription is not approved")
    await store.prescriptions.set_status(
        str(prescription.id), body.version, {"status": "draft", "approved_initials": None, "approved_at": None, "approved_by": None}
    )
    return await _view(appointment, store)


async def printable(appointment_id: str, store: PrescriptionStore) -> PrescriptionView:
    """The prescription for its PDF (404 until it is saved)."""
    current = await view(appointment_id, store)
    if current.prescription is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NONE_YET)
    return current


# ---- translation ----

def source_sections(p: PrescriptionOut) -> dict[str, str]:
    """{MARKER: English text} of everything that is translated, medicines numbered from 1."""
    sections = {name.upper(): getattr(p, name) or "" for name in DOCUMENT_TEXT}
    for n, medicine in enumerate(p.medicines, 1):
        sections |= {f"MEDICINE_{n}_{name.upper()}": getattr(medicine, name) or "" for name in MEDICINE_TEXT}
    return {marker: text for marker, text in sections.items() if text}


async def _translated(p: PrescriptionOut, language: str, agent: Drafter) -> dict[str, Any]:
    """The translation to store; 502 when the assistant leaves something out or changes a number."""
    sections = source_sections(p)
    found: dict[str, str] = {}
    if sections:
        name = REPORT_LANGUAGES[language]
        answer, _ = await agent.draft(
            UseCase.TRANSLATION, translation_prompt.request_sections(name, language, sections, "prescription")
        )
        found = report_format.blocks(answer)
        missing = [marker for marker in sections if not found.get(marker, "").strip()]
        if missing:
            log.warning("Prescription %s: translation missed %s", p.id, ", ".join(missing))
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"The {name} translation was incomplete. Nothing was changed, try again")
        changed = [marker for marker, english in sections.items() if not same_numbers(english, found[marker])]
        if changed:
            log.warning("Prescription %s: translation changed numbers in %s", p.id, ", ".join(changed))
            raise HTTPException(
                status.HTTP_502_BAD_GATEWAY,
                f"The {name} translation changed a number, so it was refused. Try again, or write numbers as digits",
            )

    def text(marker: str, limit: int) -> str | None:
        value = report_format._clean(found.get(marker, "")) if marker in sections else ""
        if len(value) > limit:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "The translation was too long. Shorten the text and try again")
        return value or None

    return {
        **{name: text(name.upper(), limit) for name, limit in DOCUMENT_TEXT.items()},
        "medicines": [
            {"medicine_id": str(m.id), **{name: text(f"MEDICINE_{n}_{name.upper()}", limit) for name, limit in MEDICINE_TEXT.items()}}
            for n, m in enumerate(p.medicines, 1)
            if any(getattr(m, name) for name in MEDICINE_TEXT)
        ],
    }


def numbers(text: str) -> list[str]:
    """The numbers in a text, in any script's digits, sorted: a translation may reorder but not change them."""
    plain = "".join(str(unicodedata.digit(c)) if unicodedata.category(c) == "Nd" else c for c in unicodedata.normalize("NFKC", text))
    return sorted(_NUMBER.findall(plain))


def same_numbers(english: str, native: str) -> bool:
    """Every digit number in the English is in the translation, and any other number there is an English number word."""
    extra = Counter(numbers(native))
    extra.subtract(numbers(english))
    words = Counter(_WORDS[w.lower()] for w in _WORD.findall(english))
    return all(0 <= count <= words[number] for number, count in extra.items())


# ---- helpers ----

async def _appointment(appointment_id: str, store: PrescriptionStore, *, write: bool = False) -> dict[str, Any]:
    rows = await store.appointments.by_codes([appointment_id])
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    if write:
        ensure_owner(rows[0], store.user_id)  # other doctors read the prescription; only its own doctor writes it
    return rows[0]


def _ensure_not_cancelled(appointment: dict[str, Any]) -> None:
    if appointment["status"] == "cancelled":
        raise HTTPException(status.HTTP_409_CONFLICT, "This appointment was cancelled, so it cannot have a prescription")


def _checked(current: PrescriptionView, version: int, *, draft: bool) -> PrescriptionOut:
    p = current.prescription
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NONE_YET)
    if draft and p.status == "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "This prescription is approved. Reopen it to make changes")
    if p.version != version:
        raise HTTPException(status.HTTP_409_CONFLICT, CHANGED)
    return p


async def _patient(appointment: dict[str, Any], store: PrescriptionStore) -> dict[str, Any] | None:
    if appointment.get("patient_id"):
        return await store.patients.get(appointment["patient_id"])
    number = re.fullmatch(r"SMV-(\d+)", appointment.get("patient_number") or "")
    return await store.patients.by_number(int(number.group(1))) if number else None


async def _view(appointment: dict[str, Any], store: PrescriptionStore) -> PrescriptionView:
    patient = await _patient(appointment, store) or {}
    doctor = await store.doctors.credentials(appointment["doctor_code"]) or {}
    row = await store.prescriptions.get(appointment["id"])
    language = report_language(patient)
    stored = (row or {}).get("prescription_translations") or []
    if row and row["status"] == "approved":
        # An approved prescription keeps the language it was approved in.
        language = stored[0]["language"] if stored else "en"
    return PrescriptionView(
        appointment=to_patient_appointment(appointment),
        patient=ReportPatient(
            id=patient.get("id") or appointment.get("patient_id"),
            code=appointment["patient_number"],
            name=patient.get("full_name") or appointment["patient_name"],
            age=patient.get("age", appointment.get("patient_age")),
            sex=patient.get("sex", appointment.get("patient_sex")),
        ),
        patient_allergies=patient.get("allergies"),
        doctor=PrescribingDoctor(
            id=appointment["doctor_code"],
            name=appointment["doctor_name"],
            department=appointment["department"],
            qualifications=doctor.get("qualifications"),
            registration_number=doctor.get("registration_number"),
        ),
        language=language,
        prescription=_out(row, language) if row else None,
    )


def _out(row: dict[str, Any], language: str) -> PrescriptionOut:
    translation = next((t for t in row.get("prescription_translations") or [] if t["language"] == language), None)
    medicines = []
    for m in sorted(row.get("prescription_medicines") or [], key=lambda m: m["position"]):
        native = next((t for t in m.get("prescription_medicine_translations") or [] if t["language"] == language), None)
        medicines.append(
            MedicineOut(
                **{name: m[name] for name in MedicineFields.model_fields},
                id=m["id"],
                translation=MedicineTranslation(**{k: native.get(k) for k in MEDICINE_TEXT}) if native and translation else None,
            )
        )
    return PrescriptionOut(
        **{k: row.get(k) for k in ("id", "status", "version", "doctor_notes", "follow_up_date", "follow_up_instructions",
                                   "approved_initials", "approved_at", "updated_at")},
        medicines=medicines,
        translation=PrescriptionTranslation(
            language=language, language_name=REPORT_LANGUAGES[language], **{k: translation.get(k) for k in DOCUMENT_TEXT}
        )
        if translation
        else None,
    )
