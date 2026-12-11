"""Phone calls through Vyora.ai (logic in services/voice_call_service.py; plan in docs/voice-agent/PLAN.md).

No user sign-in (checked by a shared secret instead):
  POST /api/voice/vyora/webhook      Vyora's call_completed deliveries (HMAC signature)
  POST /api/voice/tick               the scheduler, from pg_cron every 5 minutes (X-Voice-Tick-Secret)
Clinic staff:
  GET  /api/voice/status             switches, caps, agents and today's numbers
  GET  /api/voice/calls              the call log, newest first
  GET  /api/voice/calls/{id}         one call in full: transcript, recording link, Vyora's analysis
  GET  /api/voice/patients/{id}/call-preferences   a patient's phone-call opt-in
  PUT  /api/voice/patients/{id}/call-preferences   record it, change it, or stop all calls
  GET  /api/voice/agents             language -> Vyora agent mappings
  PUT  /api/voice/agents             map a language to a Vyora agent (checked against Vyora)
  PATCH /api/voice/agents/{id}       turn a language's agent on or off
Operators (ADMIN_EMAILS):
  POST /api/voice/test-call          a test call to a number on VYORA_TEST_NUMBERS
  GET  /api/voice/vyora/agents       the workspace's agents and their variables (setup)
  GET  /api/voice/vyora/numbers      the from-number ids (setup: VYORA_FROM_NUMBER_ID)
"""

import datetime as dt
import hmac
import json
import logging
import uuid
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Path, Query, Request, status

from app.api.dependencies import current_admin, current_email, current_session
from app.api.endpoints.appointments import appointment_repository, doctor_repository, patient_repository
from app.core.google_calendar import GoogleCalendar, google_calendar
from app.repositories.appointment_repository import AppointmentRepository
from app.repositories.clinic_repository import DoctorRepository, PatientRepository
from app.core.config import get_settings
from app.core.vyora import VyoraClient, shared_client
from app.repositories.voice_repository import StaffVoiceRepository, VoiceServiceStore
from app.schemas.voice import (
    BookingCallIn,
    BookingCallOut,
    BookingOffer,
    BookingPlanOut,
    BookingSlot,
    CallPreferences,
    CallPreferencesIn,
    CallPreferencesView,
    CallReviewIn,
    CallTestIn,
    OfferConfirmIn,
    OfferConfirmOut,
    PatientQuestion,
    ReadbackCallIn,
    ReadbackPlanOut,
    VoiceAgentIn,
    VoiceAgentInfo,
    VoiceAgentSwitch,
    VoiceCall,
    VoiceCallDetail,
    VoiceStatus,
)
from app.services import booking_calls, prescription_readback, voice_call_service, voice_guards
from app.services.call_answers import transcript_lines
from app.services.voice_call_service import CallRequest
from app.services.voice_wording import OPT_IN_TEXT_VERSION, VYORA_LOCALES, args_for_test_call

log = logging.getLogger("samvad.voice")

router = APIRouter(prefix="/voice", tags=["voice"])

PatientId = Path(pattern=r"^[0-9a-fA-F-]{36}$", description="patients.id (uuid)")


# ---- dependencies (overridden in tests) ----


def service_store_factory() -> Callable[[], VoiceServiceStore]:
    """Not called until the request has passed its secret check."""
    return VoiceServiceStore.from_settings


def vyora_client_factory() -> Callable[[], VyoraClient]:
    return shared_client


def staff_repository(session: tuple[str, str] = Depends(current_session)) -> StaffVoiceRepository:
    return StaffVoiceRepository(session[1])


# ---- webhook and scheduler ----


@router.post("/vyora/webhook")
async def vyora_webhook(
    request: Request,
    background: BackgroundTasks,
    x_vyora_signature: str = Header(default=""),
    x_vyora_event: str = Header(default=""),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
) -> dict:
    """Verify, store, answer 200 at once (Vyora allows 5 s), then process in the background."""
    secret = get_settings().vyora_webhook_secret
    if not secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The Vyora webhook is not configured")
    raw = await request.body()
    if not voice_call_service.signature_ok(raw, x_vyora_signature, secret):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid signature")
    try:
        payload = json.loads(raw)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Body is not JSON") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Body is not a JSON object")

    store = store_factory()
    event = str(payload.get("event") or x_vyora_event or "unknown")[:60]
    call_id = payload.get("call_id")
    row = await store.inbox_add(str(call_id)[:100] if call_id else None, event, payload)
    if row is not None:
        background.add_task(_process_quietly, row, store)
    return {"ok": True, "duplicate": row is None}


async def _process_quietly(row: dict[str, Any], store: VoiceServiceStore) -> None:
    try:
        if await voice_call_service.process_event(row, store) == "applied":
            # Read the answer now rather than at the next tick (Claude on Bedrock; unverified).
            await voice_call_service.read_answers(store)
    except Exception:  # noqa: BLE001 - the next tick retries it
        log.exception("Webhook event %s not fully processed yet; the next tick retries it", row.get("id"))


def _require_tick_secret(x_voice_tick_secret: str = Header(default="")) -> None:
    secret = get_settings().voice_tick_secret
    if not secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The scheduler is not configured (VOICE_TICK_SECRET)")
    if not hmac.compare_digest(secret.encode(), x_voice_tick_secret.encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid scheduler secret")


@router.post("/tick", status_code=status.HTTP_202_ACCEPTED)
async def run_tick(
    background: BackgroundTasks,
    _auth: None = Depends(_require_tick_secret),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
    client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory),
) -> dict:
    """Accepted at once (pg_net waits 10 s at most); the tick itself runs in the background."""
    background.add_task(_tick_quietly, store_factory(), client_factory)
    return {"accepted": True}


async def _tick_quietly(store: VoiceServiceStore, client_factory: Callable[[], VyoraClient]) -> None:
    try:
        summary = await voice_call_service.tick(store, client_factory=client_factory)
        log.info("Voice tick: %s", summary)
    except Exception:  # noqa: BLE001
        log.exception("Voice tick failed")


# ---- clinic staff ----


@router.get("/status", response_model=VoiceStatus)
async def voice_status(repo: StaffVoiceRepository = Depends(staff_repository)) -> VoiceStatus:
    s = get_settings()
    today = await repo.calls_since(voice_guards.ist_day_start(dt.datetime.now(dt.UTC)))
    live = [c for c in today if c["mode"] == "live" and c["status"] not in ("planned", "blocked")]
    return VoiceStatus(
        enabled=s.voice_enabled,
        dry_run=s.voice_dry_run,
        allowlist_count=len(s.voice_test_allowlist),
        daily_call_cap=s.voice_daily_call_cap,
        daily_credit_cap=s.voice_daily_credit_cap,
        window=f"{s.voice_window_start}-{s.voice_window_end} IST",
        configured={
            "vyoraApiKey": bool(s.vyora_api_key),
            "webhookSecret": bool(s.vyora_webhook_secret),
            "fromNumber": bool(s.vyora_from_number_id),
            "supabaseSecretKey": bool(s.supabase_secret_key),
            "tickSecret": bool(s.voice_tick_secret),
            "clinicName": bool(s.clinic_name),
        },
        agents=[VoiceAgentInfo.model_validate(a) for a in await repo.agents()],
        today_live_calls=len(live),
        today_credits_estimate=sum(c.get("billed_credits_estimate") or 0 for c in live),
        today_dry_runs=sum(1 for c in today if c["status"] == "dry_run"),
        today_blocked=sum(1 for c in today if c["status"] == "blocked"),
    )


@router.get("/calls", response_model=list[VoiceCall])
async def list_calls(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    patient_id: str | None = Query(default=None, alias="patientId", pattern=r"^[0-9a-fA-F-]{36}$"),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> list[VoiceCall]:
    rows = await repo.calls(limit=limit, offset=offset, patient_id=patient_id)
    return [_call_view(r) for r in rows]


@router.get("/calls/{call_id}", response_model=VoiceCallDetail)
async def get_call(
    call_id: str = Path(pattern=r"^[0-9a-fA-F-]{36}$"),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> VoiceCallDetail:
    """One call in full, for its panel in the patient record: transcript, recording link and analysis."""
    row = await repo.call(call_id)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Call not found")
    summary, classification, fields = _analysis_view(row.get("analysis"))
    return VoiceCallDetail.model_validate(
        {
            **_call_view(row).model_dump(),
            "vyora_call_id": row.get("vyora_call_id"),
            "vyora_agent_id": row.get("vyora_agent_id"),
            "started_by": "staff" if row.get("requested_by") else "scheduler",
            "transcript": [{"who": who, "text": text} for who, text in transcript_lines(row.get("transcript"))],
            "summary": summary,
            "classification": classification,
            "analysis_fields": fields,
            "updated_at": row.get("updated_at"),
        }
    )


def _scalar(value: Any) -> str | None:
    """A readable one-line value, or None for anything nested or empty."""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, str):
        return value.strip()[:500] or None
    if isinstance(value, list) and value and all(isinstance(v, (str, int, float)) for v in value):
        return ", ".join(str(v) for v in value)[:500]
    return None


def _analysis_view(analysis: Any) -> tuple[str | None, str | None, list[dict[str, str]]]:
    """(summary, classification, other fields) from Vyora's post-call analysis, whatever its shape."""
    if not isinstance(analysis, dict):
        return None, None, []
    summary = _scalar(analysis.get("summary"))
    classification = _scalar(analysis.get("classification"))
    fields: list[dict[str, str]] = []
    for group in ("custom", "platform"):
        values = analysis.get(group)
        if not isinstance(values, dict):
            continue
        for name, value in values.items():
            text = _scalar(value)
            if name == "summary" and summary is None:
                summary = text
            elif name == "classification" and classification is None:
                classification = text
            elif text is not None and len(fields) < 40:
                fields.append({"name": str(name)[:80], "value": text})
    return summary, classification, fields


@router.get("/follow-ups", response_model=list[VoiceCall])
async def follow_ups(
    limit: int = Query(default=100, ge=1, le=500),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> list[VoiceCall]:
    """Follow-up calls, one row per visit: its latest call (a retry replaces the first attempt)."""
    seen: set[tuple[Any, ...]] = set()
    latest = []
    for row in await repo.follow_ups(limit=limit):  # newest first
        visit = (row.get("patient_id"), row.get("appointment_id"), row.get("follow_up_date"), row.get("follow_up_time"))
        if visit not in seen:
            seen.add(visit)
            latest.append(_call_view(row))
    return latest


@router.post("/calls/{call_id}/review", response_model=VoiceCall)
async def review_call(
    body: CallReviewIn,
    call_id: str = Path(pattern=r"^[0-9a-fA-F-]{36}$"),
    session: tuple[str, str] = Depends(current_session),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> VoiceCall:
    """Staff checked this call's outcome (optionally correcting it): it is no longer unverified."""
    values: dict[str, Any] = {
        "needs_review": False,
        "reviewed_by": session[0],
        "reviewed_at": dt.datetime.now(dt.UTC).isoformat(),
    }
    if body.outcome:
        values |= {"outcome": body.outcome, "outcome_source": "staff"}
    row = await repo.review_call(call_id, values)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Call not found")
    return _call_view(row)


def _call_view(row: dict[str, Any]) -> VoiceCall:
    patient = row.get("patients") or {}
    message = (row.get("custom_args") or {}).get("message")
    return VoiceCall.model_validate(
        {
            **row,
            "patient_name": patient.get("full_name"),
            "patient_number": patient.get("patient_number"),
            "message": message if message and message != "-" else None,
        }
    )


@router.get("/patients/{patient_id}/call-preferences", response_model=CallPreferencesView)
async def get_call_preferences(
    patient_id: str = PatientId, repo: StaffVoiceRepository = Depends(staff_repository)
) -> CallPreferencesView:
    patient = await repo.patient(patient_id)
    if patient is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    row = await repo.preferences(patient_id)
    agents = await repo.agents()
    return CallPreferencesView(
        preferences=CallPreferences.model_validate(row) if row else None,
        patient_phone=patient.get("phone"),
        patient_language=patient["language"],
        agent_languages=_callable(agents, reviewed_only=False),
        callable_languages=_callable(agents),
        opt_in_text_version=OPT_IN_TEXT_VERSION,
    )


@router.put("/patients/{patient_id}/call-preferences", response_model=CallPreferences)
async def save_call_preferences(
    body: CallPreferencesIn, patient_id: str = PatientId, repo: StaffVoiceRepository = Depends(staff_repository)
) -> CallPreferences:
    """Opting in records the wording version the patient agreed to; the database stamps who and when.
    Opting out (optedIn false) stops every call at once and keeps the old details for the audit trail."""
    if await repo.patient(patient_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    if body.opted_in and body.opt_in_text_version != OPT_IN_TEXT_VERSION:
        raise HTTPException(status.HTTP_409_CONFLICT, "The opt-in wording has changed. Reload and read the new wording to the patient")
    row: dict[str, Any] = {"patient_id": patient_id, "opted_in": body.opted_in}
    if body.opted_in:
        row |= {
            "opt_in_method": body.opt_in_method,
            "opt_in_text_version": body.opt_in_text_version,
            "opt_in_text": body.opt_in_text,
            "purposes": body.purposes,
            "call_phone": body.call_phone,
            "call_language": body.call_language,
            "preferred_time": body.preferred_time.strftime("%H:%M") if body.preferred_time else None,
        }
    else:
        row["opt_out_source"] = "staff"
    return CallPreferences.model_validate(await repo.save_preferences(row))


def _callable(agents: list[dict[str, Any]], *, reviewed_only: bool = True) -> list[str]:
    return sorted({
        a["language"] for a in agents
        if a.get("role") == "production" and a.get("active") and (a.get("wording_reviewed") or not reviewed_only)
    })


@router.get("/agents", response_model=list[VoiceAgentInfo])
async def list_agents(repo: StaffVoiceRepository = Depends(staff_repository)) -> list[VoiceAgentInfo]:
    return [VoiceAgentInfo.model_validate(a) for a in await repo.agents()]


@router.put("/agents", response_model=VoiceAgentInfo)
async def save_agent(
    body: VoiceAgentIn,
    repo: StaffVoiceRepository = Depends(staff_repository),
    client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory),
) -> VoiceAgentInfo:
    """The agent must exist in the Vyora workspace and speak exactly this language: never a stand-in
    voice. A new or changed mapping is unreviewed, so it can make test calls only until an operator
    marks its wording reviewed."""
    locale = VYORA_LOCALES[body.language]
    remote = await client_factory().get_agent(body.vyora_agent_id)
    if remote is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No such agent in the Vyora workspace")
    if remote.get("language") != locale:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"That Vyora agent speaks {remote.get('language') or 'an unknown language'}, not {locale}",
        )
    row = {
        "language": body.language,
        "role": body.role,
        "vyora_locale": locale,
        "vyora_agent_id": body.vyora_agent_id,
        "active": body.active,
    }
    return VoiceAgentInfo.model_validate(await repo.save_agent(row))


@router.patch("/agents/{agent_id}", response_model=VoiceAgentInfo)
async def switch_agent(
    body: VoiceAgentSwitch,
    agent_id: str = Path(pattern=r"^[0-9a-fA-F-]{36}$"),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> VoiceAgentInfo:
    row = await repo.switch_agent(agent_id, body.active)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found")
    return VoiceAgentInfo.model_validate(row)


# ---- operators ----


@router.post("/test-call", response_model=VoiceCall)
async def test_call(
    body: CallTestIn,
    _admin: str = Depends(current_admin),
    session: tuple[str, str] = Depends(current_session),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
    client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory),
) -> VoiceCall:
    """A test call through every guard (switched off and dry run by default). Live, it costs at
    least 15 credits and only reaches numbers on VYORA_TEST_NUMBERS."""
    args = args_for_test_call(body.language, clinic_name=get_settings().clinic_name, callee_name=body.name)
    if args is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No test-call wording for this language yet")
    request = CallRequest(
        purpose="test",
        idempotency_key=f"test:{uuid.uuid4()}",
        language=body.language,
        phone=body.phone,
        custom_args=args,
        requested_by=session[0],
    )
    row, _ = await voice_call_service.dispatch(request, store_factory(), client_factory=client_factory)
    return _call_view(row)


@router.get("/vyora/agents")
async def vyora_agents(
    _admin: str = Depends(current_admin), client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory)
) -> list[dict]:
    keep = ("id", "name", "language", "agent_type", "variables")
    return [{k: a.get(k) for k in keep} for a in await client_factory().list_agents()]


@router.get("/vyora/numbers")
async def vyora_numbers(
    _admin: str = Depends(current_admin), client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory)
) -> list[dict]:
    keep = ("id", "phone_number", "display_name")
    return [{k: n.get(k) for k in keep} for n in await client_factory().list_numbers()]


# ---- booking calls (C) ----


async def _plan(body: BookingCallIn, repo: StaffVoiceRepository, store: VoiceServiceStore, doctors: DoctorRepository,
                calendar: GoogleCalendar) -> booking_calls.BookingPlan:
    return await booking_calls.plan_booking(
        patient_id=str(body.patient_id) if body.patient_id else None,
        appointment_code=body.appointment_id,
        follow_up_call_id=str(body.follow_up_call_id) if body.follow_up_call_id else None,
        doctor_code=body.doctor_id,
        staff=repo, store=store, doctors=doctors, calendar=calendar,
    )


def _slots(plan: booking_calls.BookingPlan) -> list[BookingSlot]:
    return [BookingSlot.model_validate(x) for x in booking_calls.slot_json(plan.slots, plan.doctor_code or "")]


@router.post("/booking-calls/preview", response_model=BookingPlanOut)
async def preview_booking_call(
    body: BookingCallIn,
    repo: StaffVoiceRepository = Depends(staff_repository),  # first, so sign-in is checked first
    doctors: DoctorRepository = Depends(doctor_repository),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
    calendar: GoogleCalendar = Depends(google_calendar),
) -> BookingPlanOut:
    """The slots a booking call would offer and exactly what it would say. Nothing is dialled."""
    plan = await _plan(body, repo, store_factory(), doctors, calendar)
    args = plan.custom_args
    return BookingPlanOut(
        patient_id=plan.patient_id, patient_name=plan.patient_name, language=plan.language, doctor_id=plan.doctor_code,
        doctor_name=plan.doctor_name, slots=_slots(plan), message=args.get("message"), question=args.get("question"),
        problem=plan.problem, replaces_appointment=plan.replaces_appointment_code,
    )


@router.post("/booking-calls", response_model=BookingCallOut)
async def start_booking_call(
    body: BookingCallIn,
    session: tuple[str, str] = Depends(current_session),
    repo: StaffVoiceRepository = Depends(staff_repository),
    doctors: DoctorRepository = Depends(doctor_repository),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
    client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory),
    calendar: GoogleCalendar = Depends(google_calendar),
) -> BookingCallOut:
    """Place a booking call (through every guard; dry run by default). The slots are worked out
    again here from the calendar, never taken from the browser."""
    if body.request_id is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "requestId is required to place a call")
    store = store_factory()
    plan = await _plan(body, repo, store, doctors, calendar)
    if plan.problem:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, plan.problem)
    request = booking_calls.call_request(plan, request_id=body.request_id, requested_by=session[0])
    row, created = await voice_call_service.dispatch(request, store, client_factory=client_factory)
    if created and row.get("status") not in ("blocked", "failed", None):
        await store.insert_offer(booking_calls.offer_row(row["id"], plan))
    return BookingCallOut(call=_call_view(row), slots=_slots(plan))


@router.get("/booking-offers", response_model=list[BookingOffer])
async def booking_offers(
    open_only: bool = Query(default=True, alias="open"),
    repo: StaffVoiceRepository = Depends(staff_repository),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
) -> list[BookingOffer]:
    """Booking requests: open ones are the "Needs review" list."""
    rows = await repo.offers(open_only=open_only)
    codes: dict[str, str] = {}
    if any(r.get("replaces_appointment_id") for r in rows):
        store = store_factory()
        for appointment_id in {r["replaces_appointment_id"] for r in rows if r.get("replaces_appointment_id")}:
            found = await store.appointment_by_id(appointment_id)
            if found:
                codes[appointment_id] = found["appointment_id"]
    return [
        BookingOffer(
            call=_call_view(r.get("voice_calls") or {}),
            slots=[BookingSlot.model_validate(x) for x in r.get("slots") or []],
            chosen_index=r.get("chosen_index"), confirmed_index=r.get("confirmed_index"), state=r["state"],
            doctor_id=r.get("doctor_code"), doctor_name=r.get("doctor_name"),
            replaces_appointment=codes.get(r.get("replaces_appointment_id") or ""),
            follow_up_call_id=r.get("follow_up_call_id"), created_at=r["created_at"],
        )
        for r in rows
        if r.get("voice_calls")
    ]


@router.post("/booking-offers/{call_id}/confirm", response_model=OfferConfirmOut)
async def confirm_booking_offer(
    body: OfferConfirmIn,
    call_id: str = Path(pattern=r"^[0-9a-fA-F-]{36}$"),
    session: tuple[str, str] = Depends(current_session),
    user_email: str = Depends(current_email),
    repo: StaffVoiceRepository = Depends(staff_repository),
    appointments: AppointmentRepository = Depends(appointment_repository),
    patients: PatientRepository = Depends(patient_repository),
    doctors: DoctorRepository = Depends(doctor_repository),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
    calendar: GoogleCalendar = Depends(google_calendar),
) -> OfferConfirmOut:
    """Staff confirm: re-check the slot is free now, then create the appointment and its calendar event."""
    result = await booking_calls.confirm_offer(
        call_id, slot_index=body.slot_index, cancel_old=body.cancel_old, user_id=session[0], user_email=user_email,
        staff=repo, store=store_factory(), calendar=calendar, appointments=appointments, patients=patients, doctors=doctors,
    )
    a = result["appointment"]
    return OfferConfirmOut(
        appointment_id=a.id, date=a.date, start=f"{a.start:%H:%M}", doctor_name=a.doctor.name,
        old_cancelled=result["old_cancelled"], notes=result["notes"],
    )


@router.post("/booking-offers/{call_id}/close", status_code=status.HTTP_204_NO_CONTENT)
async def close_booking_offer(
    call_id: str = Path(pattern=r"^[0-9a-fA-F-]{36}$"),
    session: tuple[str, str] = Depends(current_session),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> None:
    """Staff dealt with the request by hand."""
    await booking_calls.close_offer(call_id, user_id=session[0], staff=repo)


# ---------------------------------------------------------------------------
# Prescription read-back calls (feature D): started by staff only
# ---------------------------------------------------------------------------


async def _readback_plan(body: ReadbackCallIn, repo: StaffVoiceRepository, store: VoiceServiceStore) -> prescription_readback.ReadbackPlan:
    patient_id = str(body.patient_id) if body.patient_id else None
    if body.source_call_id:
        # Only resolves who the call was to; plan_readback then reads the patient with the staff token (RLS).
        source = await store.call_by_id(str(body.source_call_id))
        if source is None or not source.get("patient_id"):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Call not found")
        if patient_id and patient_id != source["patient_id"]:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That call was to a different patient")
        patient_id = source["patient_id"]
    return await prescription_readback.plan_readback(patient_id=patient_id or "", staff=repo, store=store)


@router.post("/readback-calls/preview", response_model=ReadbackPlanOut)
async def preview_readback_call(
    body: ReadbackCallIn,
    repo: StaffVoiceRepository = Depends(staff_repository),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
) -> ReadbackPlanOut:
    """Exactly what a read-back call would say, or why it can't be placed. Nothing is dialled."""
    plan = await _readback_plan(body, repo, store_factory())
    args = plan.custom_args
    return ReadbackPlanOut(
        patient_id=plan.patient_id, patient_name=plan.patient_name, language=plan.language,
        prescription_id=plan.prescription_id, prescription_version=plan.prescription_version, doctor_name=plan.doctor_name,
        approved_on=plan.approved_on, medicine_count=plan.medicine_count, message=args.get("message"),
        identity_question=args.get("identity_question"), question=args.get("question"), problem=plan.problem,
    )


@router.post("/readback-calls", response_model=VoiceCall)
async def start_readback_call(
    body: ReadbackCallIn,
    session: tuple[str, str] = Depends(current_session),
    repo: StaffVoiceRepository = Depends(staff_repository),
    store_factory: Callable[[], VoiceServiceStore] = Depends(service_store_factory),
    client_factory: Callable[[], VyoraClient] = Depends(vyora_client_factory),
) -> VoiceCall:
    """Place a read-back call (through every guard; dry run by default). The prescription is read
    again here, never taken from the browser."""
    if body.request_id is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "requestId is required to place a call")
    store = store_factory()
    plan = await _readback_plan(body, repo, store)
    if plan.problem:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, plan.problem)
    request = prescription_readback.call_request(plan, request_id=body.request_id, requested_by=session[0])
    row, _ = await voice_call_service.dispatch(request, store, client_factory=client_factory)
    return _call_view(row)


@router.get("/patients/{patient_id}/questions", response_model=list[PatientQuestion])
async def patient_questions(
    patient_id: str = PatientId, repo: StaffVoiceRepository = Depends(staff_repository)
) -> list[PatientQuestion]:
    """Questions the patient asked on calls, for the doctor: verbatim, newest first."""
    rows = await repo.questions(patient_id)
    return [
        PatientQuestion.model_validate({
            **r, "call_purpose": (r.get("voice_calls") or {}).get("purpose"),
            "asked_at": (r.get("voice_calls") or {}).get("completed_at") or r.get("created_at"),
        })
        for r in rows
    ]


@router.post("/questions/{question_id}/answered", status_code=status.HTTP_204_NO_CONTENT)
async def answer_question(
    question_id: str = Path(pattern=r"^[0-9a-fA-F-]{36}$"),
    session: tuple[str, str] = Depends(current_session),
    repo: StaffVoiceRepository = Depends(staff_repository),
) -> None:
    """The doctor or clinic got back to the patient about it."""
    done = await repo.answer_question(
        question_id, {"status": "answered", "answered_by": session[0], "answered_at": dt.datetime.now(dt.UTC).isoformat()}
    )
    if done is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "That question was already marked answered")
