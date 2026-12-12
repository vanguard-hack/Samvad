"""Phone calls from the voice assistant, only after the doctor says yes on a later turn.

prepare: plan the call exactly as the Call patient window does (booking slots, or the
         prescription read-back), and hand back what it would do plus a signed confirmation.
         The browser keeps the confirmation and sends it with the doctor's NEXT question only.
place:   accepts only that confirmation, so a call can never be placed in the same turn it
         was prepared: the doctor has heard who will be called and why, and spoken again.
         The plan is worked out afresh, every guard runs (opt-in, number, hours, dry run),
         and the confirmation decides the call's idempotency key, so a repeated "yes" can't dial twice.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid
from dataclasses import dataclass
from typing import Any

from fastapi import HTTPException

from app.core.exceptions import ToolError
from app.core.google_calendar import google_calendar
from app.core.vyora import shared_client
from app.repositories.clinic_repository import DoctorRepository
from app.repositories.voice_repository import StaffVoiceRepository, VoiceServiceStore
from app.services import booking_calls, prescription_readback, voice_call_service

PURPOSES = ["booking", "prescription_readback"]
CONFIRM_SECONDS = 300  # a "yes" more than five minutes later is not an answer to this question
# Per process: a restart only means the doctor is asked again.
_KEY = secrets.token_bytes(32)


@dataclass
class CallContext:
    user_id: str
    token: str


def _sign(payload: dict[str, Any]) -> str:
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    mac = hmac.new(_KEY, body.encode(), hashlib.sha256).hexdigest()
    return f"{body}.{mac}"


def read_confirmation(token: str | None, user_id: str, now: float | None = None) -> dict[str, Any]:
    """The prepared call this confirmation stands for; ToolError if it is missing, forged, someone
    else's or too old."""
    if not token:
        raise ToolError("No call is waiting for a yes. Prepare the call first and ask the doctor.")
    body, _, mac = token.partition(".")
    if not hmac.compare_digest(mac, hmac.new(_KEY, body.encode(), hashlib.sha256).hexdigest()):
        raise ToolError("That call confirmation is not valid. Prepare the call again.")
    payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    if payload.get("u") != user_id:
        raise ToolError("That call was prepared for someone else.")
    if (now or time.time()) > payload.get("exp", 0):
        raise ToolError("That call was prepared too long ago. Prepare it again and ask the doctor.")
    return payload


def _deps(ctx: CallContext) -> tuple[StaffVoiceRepository, VoiceServiceStore]:
    return StaffVoiceRepository(ctx.token), VoiceServiceStore.from_settings()


async def _plan(ctx: CallContext, patient_id: str, purpose: str, doctor_code: str | None) -> Any:
    staff, store = _deps(ctx)
    try:
        if purpose == "booking":
            return await booking_calls.plan_booking(
                patient_id=patient_id, appointment_code=None, follow_up_call_id=None, doctor_code=doctor_code,
                staff=staff, store=store, doctors=DoctorRepository(ctx.token), calendar=google_calendar(),
            )
        return await prescription_readback.plan_readback(patient_id=patient_id, staff=staff, store=store)
    except HTTPException as exc:
        raise ToolError(f"Can't plan that call: {exc.detail}") from None


def _summary(plan: Any, purpose: str) -> dict[str, Any]:
    out: dict[str, Any] = {"patient": plan.patient_name, "purpose": purpose, "language": plan.language}
    if purpose == "booking":
        out |= {
            "doctor": plan.doctor_name,
            "times_offered": [f"{s.date:%a %d %b} {s.start:%H:%M}" for s in plan.slots],
        }
    else:
        out |= {"prescription_by": plan.doctor_name, "medicines": plan.medicine_count}
    return out


async def prepare_call(ctx: CallContext, patient_id: str, purpose: str, doctor_code: str | None) -> tuple[dict[str, Any], str | None]:
    """(what Claude is told, the confirmation for the browser to send back next turn)."""
    if purpose not in PURPOSES:
        raise ToolError(f"purpose must be one of: {', '.join(PURPOSES)}")
    plan = await _plan(ctx, patient_id, purpose, doctor_code)
    if plan.problem:
        opted_out = "opted in" in plan.problem
        return {
            "can_call": False,
            "problem": plan.problem,
            "patient": plan.patient_name,
            # The Call window on their record takes the patient's agreement, read to them by staff.
            "next": "The patient's Call window is open for the doctor to record their agreement." if opted_out else None,
        }, None
    payload = {
        "p": patient_id, "k": purpose, "d": getattr(plan, "doctor_code", None), "u": ctx.user_id,
        "exp": int(time.time()) + CONFIRM_SECONDS, "n": secrets.token_hex(8),
    }
    return {
        "can_call": True,
        **_summary(plan, purpose),
        "next": "Nothing is dialled yet. Tell the doctor who you will call and why in one sentence, and ask them to say yes to place the call.",
    }, _sign(payload)


async def place_call(ctx: CallContext, confirmation: str | None) -> dict[str, Any]:
    """Dials the call the doctor said yes to (through every guard; dry run while voice is off)."""
    prepared = read_confirmation(confirmation, ctx.user_id)
    purpose, patient_id = prepared["k"], prepared["p"]
    plan = await _plan(ctx, patient_id, purpose, prepared.get("d"))
    if plan.problem:
        raise ToolError(f"Not called: {plan.problem}")
    request_id = uuid.uuid5(uuid.NAMESPACE_URL, f"samvad-assistant-call:{prepared['n']}")
    _, store = _deps(ctx)
    module = booking_calls if purpose == "booking" else prescription_readback
    request = module.call_request(plan, request_id=request_id, requested_by=ctx.user_id)
    row, created = await voice_call_service.dispatch(request, store, client_factory=shared_client)
    if purpose == "booking" and created and row.get("status") not in ("blocked", "failed", None):
        await store.insert_offer(booking_calls.offer_row(row["id"], plan))
    state = row.get("status")
    return {
        "placed": state not in ("blocked", "failed"),
        "status": state,
        "patient": plan.patient_name,
        "why_not": row.get("blocked_reason") or row.get("error"),
        "note": "Dry run: nothing was dialled (calls are switched off)." if state == "dry_run" else None,
    }
