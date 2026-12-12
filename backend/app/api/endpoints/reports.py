"""Consultation reports and patient history (logic in services/report_service.py). Sign-in required.

  GET    /api/appointments/{id}/report                     the appointment's report (404 if none yet)
  POST   /api/appointments/{id}/report/generate            AI draft from the consultation (Samvad agent)
  PATCH  /api/appointments/{id}/report                     edit sections, follow-up, linked visits
  POST   /api/appointments/{id}/report/approve             the doctor signs off
  POST   /api/appointments/{id}/report/translate           translate the saved English again (retry)
  POST   /api/appointments/{id}/report/freeze              final and read-only (disclaimer accepted)
  GET    /api/appointments/{id}/report/pdf                 download as PDF
  POST   /api/appointments/{id}/report/files               upload a document (multipart "file")
  GET    /api/appointments/{id}/report/files/{file}/url    short-lived download link
  DELETE /api/appointments/{id}/report/files/{file}        remove a document
  GET    /api/patients/{patientId}/history                 the patient's appointments, newest first
"""

import uuid

from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, File, HTTPException, Path, Response, UploadFile, status

from app.api.dependencies import current_session
from app.core import metrics
from app.schemas.reports import (
    APPOINTMENT_ID_PATTERN,
    FileUrlOut,
    FreezeIn,
    GenerateReportIn,
    PatientHistoryOut,
    ReportEditIn,
    ReportFile,
    ReportOut,
)
from app.services import report_service
from app.services.report_service import ReportStore
from app.services.samvad_agent_service import wispr_agent

router = APIRouter(tags=["reports"])

AppointmentId = Path(pattern=APPOINTMENT_ID_PATTERN, description="APT-####")


def report_store(session: tuple[str, str] = Depends(current_session)) -> ReportStore:
    return ReportStore.for_token(session[1], session[0])


def report_agent() -> report_service.Drafter:
    return wispr_agent



@router.get("/appointments/{appointment_id}/report", response_model=ReportOut)
async def get_report(appointment_id: str = AppointmentId, store: ReportStore = Depends(report_store)) -> ReportOut:
    return await report_service.get_report(appointment_id, store)


@router.post("/appointments/{appointment_id}/report/generate", response_model=ReportOut)
async def generate_report(
    body: GenerateReportIn | None = None,
    appointment_id: str = AppointmentId,
    session: tuple[str, str] = Depends(current_session),
    store: ReportStore = Depends(report_store),
    agent: report_service.Drafter = Depends(report_agent),
) -> ReportOut:
    """Draft (or redraft) the report with the Samvad agent (report prompt); when the patient registered
    Hindi, Kannada or Tamil, the agent then translates it (translation prompt). Replaces the sections
    of a draft or approved report and returns it to draft; a frozen report is refused (409)."""
    return await report_service.generate(
        appointment_id, body or GenerateReportIn(), user_id=session[0], store=store, agent=agent
    )


@router.post("/appointments/{appointment_id}/report/translate", response_model=ReportOut)
async def translate_report(
    appointment_id: str = AppointmentId,
    store: ReportStore = Depends(report_store),
    agent: report_service.Drafter = Depends(report_agent),
) -> ReportOut:
    """Translate the saved English report again with the Samvad agent (e.g. after a failure); 502 if it fails."""
    return await report_service.translate(appointment_id, store=store, agent=agent)


@router.patch("/appointments/{appointment_id}/report", response_model=ReportOut)
async def edit_report(
    body: ReportEditIn,
    appointment_id: str = AppointmentId,
    store: ReportStore = Depends(report_store),
    agent: report_service.Drafter = Depends(report_agent),
) -> ReportOut:
    """Save the doctor's changes. For a bilingual report, changed text is then translated by the Samvad
    agent; if that fails the English is still saved and `translationError` says so."""
    return await report_service.edit(appointment_id, body, store=store, agent=agent)


@router.post("/appointments/{appointment_id}/report/approve", response_model=ReportOut)
async def approve_report(
    appointment_id: str = AppointmentId,
    session: tuple[str, str] = Depends(current_session),
    store: ReportStore = Depends(report_store),
) -> ReportOut:
    return await report_service.approve(appointment_id, user_id=session[0], store=store)


@router.post("/appointments/{appointment_id}/report/freeze", response_model=ReportOut)
async def freeze_report(
    body: FreezeIn,
    appointment_id: str = AppointmentId,
    session: tuple[str, str] = Depends(current_session),
    store: ReportStore = Depends(report_store),
) -> ReportOut:
    return await report_service.freeze(appointment_id, body, user_id=session[0], store=store)


@router.get("/appointments/{appointment_id}/report/pdf", response_class=Response)
async def report_pdf_download(appointment_id: str = AppointmentId, store: ReportStore = Depends(report_store)) -> Response:
    report = await report_service.get_report(appointment_id, store)
    try:
        from app.services import report_pdf  # fpdf2 + uharfbuzz: only needed here
    except ImportError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "PDF download is not installed on the server (pip install -r requirements.txt)",
        ) from exc
    return Response(
        # A long report takes a moment to lay out: timed apart from loading it.
        await metrics.measured("pdf_render", run_in_threadpool(report_pdf.render, report), tags=["pdf", "report_pdf"]),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{appointment_id}-consultation-report.pdf"',
            "Cache-Control": "no-store",
        },
    )


@router.post(
    "/appointments/{appointment_id}/report/files", response_model=ReportFile, status_code=status.HTTP_201_CREATED
)
async def upload_report_file(
    file: UploadFile = File(description="PDF, PNG, JPEG, WebP or text, at most 10 MB"),
    appointment_id: str = AppointmentId,
    session: tuple[str, str] = Depends(current_session),
    store: ReportStore = Depends(report_store),
) -> ReportFile:
    return await report_service.add_file(appointment_id, file, user_id=session[0], store=store)


@router.get("/appointments/{appointment_id}/report/files/{file_id}/url", response_model=FileUrlOut)
async def report_file_url(
    file_id: uuid.UUID, appointment_id: str = AppointmentId, store: ReportStore = Depends(report_store)
) -> FileUrlOut:
    return await report_service.file_url(appointment_id, file_id, store=store)


@router.delete("/appointments/{appointment_id}/report/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_report_file(
    file_id: uuid.UUID, appointment_id: str = AppointmentId, store: ReportStore = Depends(report_store)
) -> Response:
    await report_service.remove_file(appointment_id, file_id, store=store)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/patients/{patient_id}/history", response_model=PatientHistoryOut)
async def patient_history(patient_id: uuid.UUID, store: ReportStore = Depends(report_store)) -> PatientHistoryOut:
    return await report_service.patient_history(patient_id, store)
