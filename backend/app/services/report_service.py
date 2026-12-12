"""Consultation reports: AI draft -> doctor edits -> approve -> freeze; files; patient history.

generate: the appointment, its patient record, the linked earlier visits' reports and the doctor's
          notes go to the Samvad agent, which also reads the recorded consultation (meeting
          transcript) when meetings are connected. It answers in the delimited format of
          services/report_format.py, which is parsed into the report's sections (a draft).
edit:     the doctor changes any section, the follow-up or the linked visits. An approved
          report goes back to draft; a frozen one never changes (the database enforces it too).
translate: for a patient who registered Hindi, Kannada or Tamil, the Samvad agent (translation
          prompt) translates the English report after it is generated and every time the doctor
          saves changes to its text. The doctor edits only the English; the translation follows it.
          If translating fails, the old translation is removed (never left out of date) and the
          doctor can retry; a bilingual report can be approved only with its translation.
approve:  the doctor signs off the content.
freeze:   after the disclaimer is accepted, the approved report becomes final.
files:    lab reports, scans and other documents, in the private "report-files" bucket.

Every call runs as the signed-in doctor (their token), so row-level security limits it to
their own appointments and reports.
"""

from __future__ import annotations

import datetime as dt
import logging
import mimetypes
import re
import uuid
from dataclasses import dataclass
from typing import Any, Protocol

from fastapi import HTTPException, UploadFile, status

from app.repositories.report_repository import (
    AppointmentRecords,
    PatientRecords,
    ReportFileRepository,
    ReportLinkRepository,
    ReportRepository,
    ReportStorage,
    ReportTranslationRepository,
)
from app.repositories.prescription_repository import PrescriptionRepository
from app.schemas.appointments import DoctorDetails
from app.schemas.reports import (
    APPOINTMENT_ID_PATTERN,
    MAX_RELATED,
    REPORT_LANGUAGES,
    SECTIONS,
    FileUrlOut,
    FreezeIn,
    GenerateReportIn,
    PatientAppointment,
    PatientHistoryOut,
    ReportEditIn,
    ReportFile,
    ReportOut,
    ReportPatient,
    ReportTranslationOut,
)
from app.core import metrics
from app.services import report_format
from app.services.appointment_service import ensure_owner
from app.services.prompts import UseCase
from app.services.prompts import translation as translation_prompt
from app.services.prompts.guardrails import fence

log = logging.getLogger("samvad.reports")

DEFAULT_RELATED = 3
MAX_FILES = 20
MAX_FILE_BYTES = 10 * 1024 * 1024
URL_SECONDS = 300
MAX_PROMPT_NOTES = 20000
CONTENT_COLUMNS = ",".join(["appointment_id", "status", *SECTIONS, "follow_up_needed", "follow_up_date", "follow_up_instructions"])

# Allowed uploads: content type -> (file signature check, default extension).
FILE_TYPES: dict[str, tuple[Any, str]] = {
    "application/pdf": (lambda b: b.startswith(b"%PDF-"), ".pdf"),
    "image/png": (lambda b: b.startswith(b"\x89PNG\r\n\x1a\n"), ".png"),
    "image/jpeg": (lambda b: b.startswith(b"\xff\xd8\xff"), ".jpg"),
    "image/webp": (lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP", ".webp"),
    "text/plain": (lambda b: b"\x00" not in b[:4096], ".txt"),
}
_APPOINTMENT_ID = re.compile(APPOINTMENT_ID_PATTERN)


class Drafter(Protocol):
    """The Samvad agent: one request with the system prompt template of a use case."""

    async def draft(self, use_case: UseCase, prompt: str) -> tuple[str, bool]: ...


TRANSLATED_FIELDS = report_format.TRANSLATED_FIELDS


@dataclass
class ReportStore:
    """The repositories a report call uses, all acting as one signed-in doctor."""

    reports: ReportRepository
    links: ReportLinkRepository
    files: ReportFileRepository
    appointments: AppointmentRecords
    patients: PatientRecords
    storage: ReportStorage
    translations: ReportTranslationRepository
    prescriptions: PrescriptionRepository
    # Who is signed in: they read every doctor's appointments, but write only their own.
    user_id: str | None = None

    @classmethod
    def for_token(cls, token: str, user_id: str | None = None) -> "ReportStore":
        return cls(
            user_id=user_id,
            reports=ReportRepository(token),
            links=ReportLinkRepository(token),
            files=ReportFileRepository(token),
            appointments=AppointmentRecords(token),
            patients=PatientRecords(token),
            storage=ReportStorage(token),
            translations=ReportTranslationRepository(token),
            prescriptions=PrescriptionRepository(token),
        )


# ---- reading ----

async def get_report(appointment_id: str, store: ReportStore) -> ReportOut:
    appointment = await _appointment(appointment_id, store)
    report = await store.reports.get_by_appointment(appointment["id"])
    if report is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No report for this appointment yet")
    return await _out(report, appointment, store)


async def patient_history(patient_id: uuid.UUID, store: ReportStore) -> PatientHistoryOut:
    """All the patient's appointments, every doctor's, newest first, each with its report's state
    and whether the signed-in doctor booked it (only they can change it)."""
    if await store.patients.get(str(patient_id)) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    rows = await store.appointments.for_patient(str(patient_id))
    appointments = await _with_reports(rows, store)
    prescriptions = await _prescription_statuses([r["id"] for r in rows], store)
    for row, appointment in zip(rows, appointments):
        appointment.prescription_status = prescriptions.get(row["id"])
        appointment.mine = store.user_id is None or row.get("doctor_id") == store.user_id
    return PatientHistoryOut(patient_id=patient_id, appointments=appointments)


async def _prescription_statuses(appointment_uuids: list[str], store: ReportStore) -> dict[str, str]:
    """The history still loads when prescriptions cannot be read; only their badges are missing."""
    try:
        return await store.prescriptions.statuses(appointment_uuids)
    except HTTPException as exc:
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            raise
        log.warning("Patient history without prescriptions: %s", exc.detail)
        return {}


# ---- writing ----

async def generate(
    appointment_id: str, body: GenerateReportIn, *, user_id: str, store: ReportStore, agent: Drafter
) -> ReportOut:
    appointment = await _appointment(appointment_id, store, write=True)
    if appointment["status"] == "cancelled":
        raise HTTPException(status.HTTP_409_CONFLICT, "This appointment was cancelled, so there is no consultation to report")
    report = await store.reports.get_by_appointment(appointment["id"])
    _ensure_editable(report)

    patient = await _patient_record(appointment, store)
    if body.related_appointment_ids is not None:
        related = await _related(appointment, body.related_appointment_ids, store)
    elif report is not None:
        related = await store.appointments.by_uuids(await store.links.appointment_ids(report["id"]))
    else:
        related = [a for a in await _earlier(appointment, store) if a["status"] != "cancelled"][:DEFAULT_RELATED]
    previous = await store.reports.for_appointments([a["id"] for a in related], CONTENT_COLUMNS)

    prompt = build_prompt(appointment, patient, related, previous, body.notes)
    text, _meetings = await agent.draft(UseCase.REPORT, prompt)
    parsed = report_format.parse_report(text, today=dt.date.fromisoformat(appointment["appointment_date"]))
    if parsed.empty:
        log.warning("Report draft for %s had no sections (missing: %s)", appointment_id, ", ".join(parsed.missing))
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "The assistant did not return a report in the expected format, try again"
        )

    values = {
        **parsed.values(),
        "ai_raw": text[:40000],
        "generated_at": _now(),
        "status": "draft",
        "approved_at": None,
        "approved_by": None,
    }
    report = await _save(report, appointment, values, store)
    await store.links.replace(report["id"], [a["id"] for a in related])
    error = await _sync_translation(report, report_language(patient), agent, store)
    return await _out(report, appointment, store, translation_error=error)


async def translate(appointment_id: str, *, store: ReportStore, agent: Drafter) -> ReportOut:
    """Translate the saved English report again (e.g. after a translation failed)."""
    appointment = await _appointment(appointment_id, store, write=True)
    report = await _existing(appointment, store)
    _ensure_editable(report)
    language = report_language(await _patient_record(appointment, store))
    if language == "en":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, _ENGLISH_ONLY)
    error = await _sync_translation(report, language, agent, store)
    if error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, error)
    return await _out(report, appointment, store)


async def edit(appointment_id: str, body: ReportEditIn, *, store: ReportStore, agent: Drafter) -> ReportOut:
    """Change sections, follow-up or linked visits; creates an empty draft if there is no report yet.
    For a bilingual report, saved text changes are then translated by the Samvad agent."""
    appointment = await _appointment(appointment_id, store, write=True)
    report = await store.reports.get_by_appointment(appointment["id"])
    _ensure_editable(report)

    values = body.model_dump(exclude_unset=True, exclude={"related_appointment_ids"})
    values = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in values.items()}
    if values.get("follow_up_needed", False) is None:
        del values["follow_up_needed"]  # null means "unchanged" for this yes/no field
    _check_follow_up(values, report, appointment)
    if "follow_up_date" in values and values["follow_up_date"] is not None:
        values["follow_up_date"] = values["follow_up_date"].isoformat()
    # Only real changes count (the page sends every field on save).
    if report is not None:
        values = {k: v for k, v in values.items() if _blank(report.get(k)) != _blank(v)}

    related = None
    if body.related_appointment_ids is not None:
        related = await _related(appointment, body.related_appointment_ids, store)

    text_changed = any(k in values for k in TRANSLATED_FIELDS)
    if report is None or values or related is not None:
        if report is not None and report["status"] == "approved" and (values or related is not None):
            values.update(status="draft", approved_at=None, approved_by=None)
        report = await _save(report, appointment, values, store)
    if related is not None:
        await store.links.replace(report["id"], [a["id"] for a in related])

    error = None
    if text_changed:
        language = report_language(await _patient_record(appointment, store))
        error = await _sync_translation(report, language, agent, store)
    return await _out(report, appointment, store, translation_error=error)


async def approve(appointment_id: str, *, user_id: str, store: ReportStore) -> ReportOut:
    appointment = await _appointment(appointment_id, store, write=True)
    report = await _existing(appointment, store)
    _ensure_editable(report)
    if report["status"] != "approved":
        if not any((report.get(name) or "").strip() for name in SECTIONS):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Fill in the report before approving it")
        language = report_language(await _patient_record(appointment, store))
        if language != "en" and await store.translations.get(report["id"], language) is None:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"The {REPORT_LANGUAGES[language]} translation is missing. Translate the report before approving it",
            )
        report = await store.reports.update(
            report["id"], {"status": "approved", "approved_at": _now(), "approved_by": user_id}
        )
    return await _out(report, appointment, store)


async def freeze(appointment_id: str, body: FreezeIn, *, user_id: str, store: ReportStore) -> ReportOut:
    if not body.acknowledge_disclaimer:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Accept the disclaimer to freeze the report")
    appointment = await _appointment(appointment_id, store, write=True)
    report = await _existing(appointment, store)
    _ensure_editable(report)
    if report["status"] != "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "Approve the report before freezing it")
    report = await store.reports.update(
        report["id"],
        {"status": "frozen", "frozen_at": _now(), "frozen_by": user_id, "disclaimer_acknowledged": True},
    )
    return await _out(report, appointment, store)


# ---- files ----

async def add_file(appointment_id: str, upload: UploadFile, *, user_id: str, store: ReportStore) -> ReportFile:
    appointment = await _appointment(appointment_id, store, write=True)
    report = await store.reports.get_by_appointment(appointment["id"])
    _ensure_editable(report)
    if report is None:
        report = await _save(None, appointment, {}, store)
    if len(await store.files.list(report["id"])) >= MAX_FILES:
        raise HTTPException(status.HTTP_409_CONFLICT, f"A report can have at most {MAX_FILES} files")

    data = await upload.read(MAX_FILE_BYTES + 1)
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The file is empty")
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "Files can be at most 10 MB")
    name = clean_file_name(upload.filename)
    content_type = (upload.content_type or "").split(";")[0].strip().lower()
    if content_type in ("", "application/octet-stream"):
        content_type = mimetypes.guess_type(name)[0] or ""
    if content_type not in FILE_TYPES:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Upload a PDF, PNG, JPEG, WebP or text file")
    looks_right, extension = FILE_TYPES[content_type]
    if not looks_right(data):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "The file's contents do not match its type")

    path = f"{user_id}/{report['id']}/{uuid.uuid4().hex}{extension}"
    async with metrics.stage("storage_upload", provider="supabase_storage", request_bytes=len(data),
                             tags=["storage", "report_file"], content_type=content_type):
        await store.storage.upload(path, data, content_type)
    try:
        row = await store.files.insert(
            {"report_id": report["id"], "storage_path": path, "file_name": name, "content_type": content_type, "size_bytes": len(data)}
        )
    except HTTPException:
        await _remove_quietly(store, path)
        raise
    return ReportFile.model_validate(row)


async def remove_file(appointment_id: str, file_id: uuid.UUID, *, store: ReportStore) -> None:
    appointment = await _appointment(appointment_id, store, write=True)
    report = await _existing(appointment, store)
    _ensure_editable(report)
    row = await store.files.get(report["id"], str(file_id))
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    await store.files.delete(row["id"])
    await _remove_quietly(store, row["storage_path"])


async def file_url(appointment_id: str, file_id: uuid.UUID, *, store: ReportStore) -> FileUrlOut:
    appointment = await _appointment(appointment_id, store)
    report = await _existing(appointment, store)
    row = await store.files.get(report["id"], str(file_id))
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return FileUrlOut(url=await store.storage.signed_url(row["storage_path"], URL_SECONDS), expires_in=URL_SECONDS)


def clean_file_name(name: str | None) -> str:
    """A display name without folders or control characters, at most 200 characters."""
    base = re.split(r"[\\/]", name or "")[-1]
    base = re.sub(r"[\x00-\x1f\x7f]", "", base).strip()
    return (base or "file")[:200]


# ---- the prompt ----

def build_prompt(
    appointment: dict[str, Any],
    patient: dict[str, Any] | None,
    related: list[dict[str, Any]],
    previous: list[dict[str, Any]],
    notes: str | None,
) -> str:
    """The report request. Every value from the database or the doctor is fenced as <data>."""
    a = appointment
    appointment_text = "\n".join([
        f"Appointment ID: {a['appointment_id']}",
        f"Date: {a['appointment_date']}, {_hm(a['start_time'])}-{_hm(a['end_time'])}",
        f"Patient: {a['patient_name']} ({a['patient_number']})",
        f"Doctor: {a['doctor_name']} ({a['doctor_code']}), department {a['department']}",
        f"Language of the consultation: {a['language']}; visit number {a['visit']}",
        *([f"Booking notes: {a['notes']}"] if a.get("notes") else []),
    ])

    if patient:
        conditions = ", ".join(patient.get("conditions") or []) or "none recorded"
        record_text = "\n".join([
            f"Age {patient.get('age')}, sex {patient.get('sex')}",
            f"Known conditions: {conditions}",
            f"Allergies: {patient.get('allergies') or 'none recorded'}",
            f"Medicines: {patient.get('medicines') or 'none recorded'}",
            f"Reason for visit: {patient.get('reason') or 'not recorded'}; clinic: {patient.get('clinic') or 'not recorded'}",
        ])
    else:
        record_text = "No registered patient record was found."

    by_appointment = {r["appointment_id"]: r for r in previous}
    visits: list[str] = []
    for r in related:
        visits.append(f"[{r['appointment_id']} on {r['appointment_date']} with {r['doctor_name']}, status {r['status']}]")
        report = by_appointment.get(r["id"])
        if report is None:
            visits.append("No report.")
            continue
        visits += [f"{heading}: {report[name]}" for name, (heading, _) in SECTIONS.items() if report.get(name)]
        if report.get("follow_up_needed"):
            follow = f"Follow-up: {report.get('follow_up_date') or 'date not set'}; {report.get('follow_up_instructions') or ''}"
            visits.append(follow.rstrip("; "))

    return "\n".join([
        "Draft the consultation report for this appointment from the data below.",
        fence("appointment", appointment_text),
        fence("patient_record", record_text),
        fence("previous_visits", "\n".join(visits) or "None linked."),
        fence("doctor_notes", (notes or "").strip()[:MAX_PROMPT_NOTES] or "None given."),
    ])


# ---- languages ----

_ENGLISH_ONLY = "This patient's registered language is not Hindi, Kannada or Tamil, so the report is in English only"


def report_language(patient: dict[str, Any] | None) -> str:
    """The report's second language: the patient's registered one if it is Hindi, Kannada or Tamil, else "en"."""
    code = (patient or {}).get("language") or "en"
    return code if code in REPORT_LANGUAGES else "en"


async def _sync_translation(report: dict[str, Any], language: str, agent: Drafter, store: ReportStore) -> str | None:
    """Translate the saved English report with the Samvad agent (translation prompt) and store it.

    Returns None on success (or for an English-only report), else a message for the doctor. On
    failure the stored translation is removed, so an out-of-date one is never shown or printed.
    """
    if language == "en":
        return None
    name = REPORT_LANGUAGES[language]
    try:
        if not any((report.get(k) or "").strip() for k in TRANSLATED_FIELDS):
            native = {k: None for k in TRANSLATED_FIELDS}
        else:
            text, _ = await agent.draft(UseCase.TRANSLATION, translation_prompt.request(name, language, report))
            native, missing = report_format.parse_translation(text, report)
            if missing:
                log.warning("Translation of report %s missed %s", report["id"], ", ".join(missing))
                raise HTTPException(status.HTTP_502_BAD_GATEWAY, "The assistant's translation was incomplete")
        await store.translations.upsert(report["id"], language, native)
        return None
    except HTTPException as exc:
        log.warning("Could not translate report %s into %s: %s", report["id"], language, exc.detail)
        try:
            await store.translations.delete(report["id"], language)
        except HTTPException as cleanup:
            log.warning("Could not remove the old translation of report %s: %s", report["id"], cleanup.detail)
        return f"The English report was saved, but translating it into {name} failed ({exc.detail}). Try translating again."


# ---- helpers ----

async def _appointment(appointment_id: str, store: ReportStore, *, write: bool = False) -> dict[str, Any]:
    rows = await store.appointments.by_codes([appointment_id])
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    if write:
        ensure_owner(rows[0], store.user_id)  # other doctors read the report; only its own doctor writes it
    return rows[0]


async def _existing(appointment: dict[str, Any], store: ReportStore) -> dict[str, Any]:
    report = await store.reports.get_by_appointment(appointment["id"])
    if report is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No report for this appointment yet")
    return report


def _ensure_editable(report: dict[str, Any] | None) -> None:
    if report is not None and report["status"] == "frozen":
        raise HTTPException(status.HTTP_409_CONFLICT, "This report is frozen and can no longer be changed")


async def _save(
    report: dict[str, Any] | None, appointment: dict[str, Any], values: dict[str, Any], store: ReportStore
) -> dict[str, Any]:
    if report is not None:
        return await store.reports.update(report["id"], values) if values else report
    try:
        return await store.reports.insert({"appointment_id": appointment["id"], **values})
    except HTTPException as exc:
        if exc.status_code != status.HTTP_409_CONFLICT:
            raise
        # Created meanwhile (e.g. a second tab): update that one instead.
        existing = await _existing(appointment, store)
        _ensure_editable(existing)
        return await store.reports.update(existing["id"], values) if values else existing


def _check_follow_up(values: dict[str, Any], report: dict[str, Any] | None, appointment: dict[str, Any]) -> None:
    needed = values.get("follow_up_needed", (report or {}).get("follow_up_needed", False))
    if values.get("follow_up_needed") is False:
        values["follow_up_date"] = None
        values["follow_up_instructions"] = None
        return
    if not needed and (values.get("follow_up_date") or values.get("follow_up_instructions")):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Set follow-up required to Yes to add a date or instructions")
    day = values.get("follow_up_date")
    if day is not None and day < dt.date.fromisoformat(appointment["appointment_date"]):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The follow-up date must be on or after the consultation date")


async def _patient_record(appointment: dict[str, Any], store: ReportStore) -> dict[str, Any] | None:
    if appointment.get("patient_id"):
        return await store.patients.get(appointment["patient_id"])
    number = re.fullmatch(r"SMV-(\d+)", appointment.get("patient_number") or "")
    return await store.patients.by_number(int(number.group(1))) if number else None


def _is_earlier(row: dict[str, Any], appointment: dict[str, Any]) -> bool:
    return (row["appointment_date"], row["start_time"]) < (appointment["appointment_date"], appointment["start_time"])


def _same_patient(row: dict[str, Any], appointment: dict[str, Any]) -> bool:
    if appointment.get("patient_id") and row.get("patient_id"):
        return row["patient_id"] == appointment["patient_id"]
    return row["patient_number"] == appointment["patient_number"]


async def _earlier(appointment: dict[str, Any], store: ReportStore) -> list[dict[str, Any]]:
    """The patient's earlier appointments with this doctor, newest first (other doctors' are readable
    in the history, but a report links only its own doctor's)."""
    if not appointment.get("patient_id"):
        return []
    rows = await store.appointments.for_patient(appointment["patient_id"])
    return [
        r for r in rows
        if r["id"] != appointment["id"] and _is_earlier(r, appointment) and r.get("doctor_id") == appointment.get("doctor_id")
    ]


async def _related(appointment: dict[str, Any], codes: list[str], store: ReportStore) -> list[dict[str, Any]]:
    """Validate the earlier appointments to link: same patient, before this one, the doctor's own."""
    codes = list(dict.fromkeys(c.strip().upper() for c in codes))
    bad = [c for c in codes if not _APPOINTMENT_ID.fullmatch(c)]
    if bad:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Not an appointment id: {', '.join(bad)}")
    if len(codes) > MAX_RELATED:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Link at most {MAX_RELATED} earlier appointments")
    if appointment["appointment_id"] in codes:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "An appointment cannot be linked to itself")
    rows = {r["appointment_id"]: r for r in await store.appointments.by_codes(codes)}
    missing = [c for c in codes if c not in rows]
    if missing:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Appointment not found: {', '.join(missing)}")
    wrong = [
        c for c in codes
        if not _same_patient(rows[c], appointment) or not _is_earlier(rows[c], appointment)
        or rows[c].get("doctor_id") != appointment.get("doctor_id")
    ]
    if wrong:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Only your own earlier appointments of the same patient can be linked: {', '.join(wrong)}",
        )
    return sorted(rows.values(), key=lambda r: (r["appointment_date"], r["start_time"]), reverse=True)


async def _with_reports(rows: list[dict[str, Any]], store: ReportStore) -> list[PatientAppointment]:
    reports = {r["appointment_id"]: r for r in await store.reports.for_appointments([r["id"] for r in rows])}
    return [to_patient_appointment(r, reports.get(r["id"])) for r in rows]


def to_patient_appointment(row: dict[str, Any], report: dict[str, Any] | None = None) -> PatientAppointment:
    summary = (report or {}).get("chief_complaint") or None
    return PatientAppointment(
        id=row["appointment_id"],
        date=row["appointment_date"],
        start=_hm(row["start_time"]),
        end=_hm(row["end_time"]),
        doctor=DoctorDetails(id=row["doctor_code"], name=row["doctor_name"], department=row["department"]),
        language=row["language"],
        visit=row["visit"],
        status=row["status"],
        severity=row.get("severity"),  # absent until the severity migration is applied
        report_status=(report or {}).get("status"),
        report_summary=summary[:160] if summary else None,
        follow_up_date=(report or {}).get("follow_up_date"),
    )


async def _out(
    report: dict[str, Any], appointment: dict[str, Any], store: ReportStore, *, translation_error: str | None = None
) -> ReportOut:
    patient = await _patient_record(appointment, store)
    related = await store.appointments.by_uuids(await store.links.appointment_ids(report["id"]))
    files = await store.files.list(report["id"])
    content = {name: report.get(name) for name in [*SECTIONS, "follow_up_date", "follow_up_instructions"]}
    language = report_language(patient)
    row = await store.translations.get(report["id"], language) if language != "en" else None
    translation = (
        ReportTranslationOut(
            **{k: row.get(k) for k in TRANSLATED_FIELDS},
            language=language,
            language_name=REPORT_LANGUAGES[language],
            updated_at=row["updated_at"],
        )
        if row
        else None
    )
    return ReportOut(
        **content,
        id=report["id"],
        status=report["status"],
        language=language,
        translation=translation,
        translation_error=translation_error,
        appointment=to_patient_appointment(appointment, report),
        patient=ReportPatient(
            id=(patient or {}).get("id") or appointment.get("patient_id"),
            code=appointment["patient_number"],
            name=(patient or {}).get("full_name") or appointment["patient_name"],
            age=(patient or {}).get("age", appointment.get("patient_age")),
            sex=(patient or {}).get("sex", appointment.get("patient_sex")),
        ),
        follow_up_needed=bool(report.get("follow_up_needed")),
        ai_sources=report.get("ai_sources"),
        generated_at=report.get("generated_at"),
        approved_at=report.get("approved_at"),
        frozen_at=report.get("frozen_at"),
        disclaimer_acknowledged=bool(report.get("disclaimer_acknowledged")),
        created_at=report["created_at"],
        updated_at=report["updated_at"],
        related_appointments=await _with_reports(related, store),
        files=[ReportFile.model_validate(f) for f in files],
    )


async def _remove_quietly(store: ReportStore, path: str) -> None:
    try:
        await store.storage.remove([path])
    except HTTPException as exc:
        log.warning("Could not remove stored file %s: %s", path, exc.detail)


def _blank(value: Any) -> Any:
    """'' and None are the same "no value" when comparing an edit with the stored report."""
    return None if value in ("", None) else value


def _hm(value: str) -> str:
    """'09:30:00' -> '09:30'."""
    return str(value)[:5]


def _now() -> str:
    return dt.datetime.now(dt.UTC).isoformat()
