"""Prescriptions (logic in services/prescription_service.py). Sign-in required.

  GET  /api/appointments/{id}/prescription            the prescription and who it is for
  PUT  /api/appointments/{id}/prescription            save what the doctor wrote (a draft)
  POST /api/appointments/{id}/prescription/generate   prepare it in the patient's language
  POST /api/appointments/{id}/prescription/approve    the doctor approves it; it is then locked
  POST /api/appointments/{id}/prescription/reopen     unlock it to make changes
  GET  /api/appointments/{id}/prescription/pdf        preview or download (a draft is marked)
"""

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status
from fastapi.concurrency import run_in_threadpool

from app.api.dependencies import current_session
from app.core import metrics
from app.schemas.prescriptions import ApproveIn, PrescriptionIn, PrescriptionView, VersionIn
from app.schemas.reports import APPOINTMENT_ID_PATTERN
from app.services import prescription_service
from app.services.prescription_service import PrescriptionStore
from app.services.report_service import Drafter
from app.services.samvad_agent_service import wispr_agent

router = APIRouter(prefix="/appointments/{appointment_id}/prescription", tags=["prescriptions"])

AppointmentId = Path(pattern=APPOINTMENT_ID_PATTERN, description="APT-####")


def prescription_store(session: tuple[str, str] = Depends(current_session)) -> PrescriptionStore:
    return PrescriptionStore.for_token(session[1], session[0])


def prescription_translator() -> Drafter:
    return wispr_agent


@router.get("", response_model=PrescriptionView)
async def get_prescription(appointment_id: str = AppointmentId, store: PrescriptionStore = Depends(prescription_store)) -> PrescriptionView:
    return await prescription_service.view(appointment_id, store)


@router.put("", response_model=PrescriptionView)
async def save_prescription(
    body: PrescriptionIn, appointment_id: str = AppointmentId, store: PrescriptionStore = Depends(prescription_store)
) -> PrescriptionView:
    """Save the whole prescription. 409 if it is approved or was changed since `version`."""
    return await prescription_service.save(appointment_id, body, store)


@router.post("/generate", response_model=PrescriptionView)
async def generate_prescription(
    body: VersionIn,
    appointment_id: str = AppointmentId,
    store: PrescriptionStore = Depends(prescription_store),
    agent: Drafter = Depends(prescription_translator),
) -> PrescriptionView:
    """Translate the doctor's own free text for a patient who registered Hindi, Kannada or Tamil.
    Nothing is written or suggested by AI; 502 if the translation is incomplete or changes a number."""
    return await prescription_service.generate(appointment_id, body, store, agent)


@router.post("/approve", response_model=PrescriptionView)
async def approve_prescription(
    body: ApproveIn, appointment_id: str = AppointmentId, store: PrescriptionStore = Depends(prescription_store)
) -> PrescriptionView:
    return await prescription_service.approve(appointment_id, body, store)


@router.post("/reopen", response_model=PrescriptionView)
async def reopen_prescription(
    body: VersionIn, appointment_id: str = AppointmentId, store: PrescriptionStore = Depends(prescription_store)
) -> PrescriptionView:
    return await prescription_service.reopen(appointment_id, body, store)


@router.get("/pdf", response_class=Response)
async def prescription_pdf(appointment_id: str = AppointmentId, store: PrescriptionStore = Depends(prescription_store)) -> Response:
    current = await prescription_service.printable(appointment_id, store)
    try:
        from app.services import prescription_pdf as pdf  # fpdf2 + uharfbuzz: only needed here
    except ImportError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "PDF download is not installed on the server (pip install -r requirements.txt)"
        ) from exc
    return Response(
        await metrics.measured("pdf_render", run_in_threadpool(pdf.render, current), tags=["pdf", "prescription_pdf"]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{appointment_id}-prescription.pdf"', "Cache-Control": "no-store"},
    )
