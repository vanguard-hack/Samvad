"""Patients (the rest of a patient's record is read and written by the browser, under RLS).

  DELETE /api/patients/{id}   delete the patient and everything about them (any clinic staff)
"""

import uuid
from collections.abc import Callable

from fastapi import APIRouter, Depends

from app.api.dependencies import current_session
from app.core.google_calendar import GoogleCalendar, google_calendar
from app.schemas.patients import PatientDeleted
from app.services import patient_deletion

router = APIRouter(tags=["patients"])


def calendar_factory() -> Callable[[], GoogleCalendar]:
    return google_calendar


@router.delete("/patients/{patient_id}", response_model=PatientDeleted)
async def delete_patient(
    patient_id: uuid.UUID,
    session: tuple[str, str] = Depends(current_session),
    calendar: Callable[[], GoogleCalendar] = Depends(calendar_factory),
) -> PatientDeleted:
    """The patient, their visits (prescriptions, reports), calls, recordings and calendar events.
    Can't be undone. Whatever outside the database couldn't be removed is counted in the reply."""
    result = await patient_deletion.delete_patient(str(patient_id), token=session[1], calendar_factory=calendar)
    return PatientDeleted(**result)
