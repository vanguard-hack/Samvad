"""Placing phone calls through Vyora, and recording what happened (docs/voice-agent/PLAN.md, section 5).

dispatch:       claim the call's idempotency key (a row in voice_calls), run every guard, then
                record a dry run or dial. The only caller of VyoraClient.place_call.
process_event:  apply one stored webhook delivery to its call (idempotent per call).
tick:           what the scheduler runs every 5 minutes: finish unprocessed webhook deliveries,
                ask Vyora about calls with no outcome yet, then plan and dispatch due calls.

Nothing a call hears is written to the clinical record: outcomes are patient-reported and
unverified (Critical Rules 1 and 2), and a completed call with anything but a plain
acknowledgement is marked for staff review. A patient who asks not to be called again is
opted out at once, before any review.
"""

import asyncio
import datetime as dt
import hashlib
import hmac
import logging
import math
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from app.core.config import Settings, get_settings
from app.core.vyora import VyoraClient, VyoraError, shared_client, variables_problem
from app.repositories.voice_repository import VoiceServiceStore
from app.services import booking_sms, voice_guards
from app.services.voice_guards import COUNTS_AS_CALLED, OPEN_STATUSES, GuardInput
from app.services.voice_wording import CREDITS_PER_MINUTE, VYORA_LOCALES, expected_credits

log = logging.getLogger("samvad.voice")

FINAL_STATUSES = frozenset({"completed", "no_answer", "voicemail", "failed"})
OUTCOMES = frozenset({
    "acknowledged", "confirmed", "not_taken", "wants_reschedule", "chose_slot", "question_for_doctor", "opt_out", "wrong_person", "unclear",
})
RECONCILE_AFTER = dt.timedelta(minutes=20)
EVENT_GRACE = dt.timedelta(seconds=30)  # the webhook's own background task gets the first go

ClientFactory = Callable[[], VyoraClient]
STAFF_STARTED = frozenset({"booking", "prescription_readback"})


@dataclass(frozen=True)
class CallRequest:
    purpose: str  # medicine_reminder | follow_up | booking | prescription_readback | test
    idempotency_key: str
    language: str
    phone: str  # E.164
    custom_args: dict[str, str]
    patient_id: str | None = None
    source_version: int | None = None
    requested_by: str | None = None  # staff user id; None = the scheduler
    source_problem: str | None = None  # set by the planner when its source is no longer valid
    # Follow-up calls (B): the visit the call is about, kept on the call for the staff list.
    appointment_id: str | None = None
    follow_up_date: str | None = None  # ISO date
    follow_up_time: str | None = None  # HH:MM, None when nothing is booked
    doctor_name: str | None = None
    prescription_id: str | None = None  # read-back calls (D): the approved prescription read

    def visit(self) -> dict[str, Any]:
        values = {
            "appointment_id": self.appointment_id, "follow_up_date": self.follow_up_date,
            "follow_up_time": self.follow_up_time, "doctor_name": self.doctor_name,
            "prescription_id": self.prescription_id,
        }
        return {k: v for k, v in values.items() if v is not None}


# One dispatch at a time in this process, so two can't both squeeze under a cap.
_dispatch_lock = asyncio.Lock()


async def dispatch(
    req: CallRequest,
    store: VoiceServiceStore,
    *,
    client_factory: ClientFactory = shared_client,
    now: dt.datetime | None = None,
    settings: Settings | None = None,
) -> tuple[dict[str, Any], bool]:
    """Returns (the call's row, whether this request created it). A key that was used before
    returns the existing call untouched: that is what stops a double dial."""
    s = settings or get_settings()
    now = now or dt.datetime.now(dt.UTC)
    row = await store.insert_call(
        {
            "idempotency_key": req.idempotency_key,
            "patient_id": req.patient_id,
            "purpose": req.purpose,
            "language": req.language,
            "to_phone_last4": req.phone[-4:],
            "custom_args": req.custom_args,
            "source_version": req.source_version,
            "requested_by": req.requested_by,
            "mode": "dry_run" if s.voice_dry_run else "live",
            "status": "planned",
            **req.visit(),
        }
    )
    if row is None:
        return await store.call_by_key(req.idempotency_key) or {}, False

    async with _dispatch_lock:
        guard, agent = await _guard_input(req, store, now)
        if problem := voice_guards.first_problem(guard, s):
            return await _block(store, row, problem), True
        if s.voice_dry_run:
            # Everything a live call would do except dial. The full payload is on the call's row (the
            # call log shows the message); the server log gets the shape only, no patient details.
            log.info(
                "Dry run, not dialled: POST /v1/calls agent=%s to=…%s from_number_id=%s custom_args keys=%s (call %s)",
                agent["vyora_agent_id"], req.phone[-4:], s.vyora_from_number_id or "(unset)", sorted(req.custom_args), row["id"],
            )
            return await store.update_call(row["id"], {"status": "dry_run", "vyora_agent_id": agent["vyora_agent_id"]}) or row, True

        try:
            client = client_factory()
        except VyoraError as exc:
            return await _block(store, row, str(exc.detail)), True
        if problem := await _live_problem(req, agent, client, s):
            return await _block(store, row, problem), True

        claimed = await store.update_call(
            row["id"],
            {"status": "dialing", "dialed_at": now.isoformat(), "vyora_agent_id": agent["vyora_agent_id"]},
            only_if_status=("planned",),
        )
        if claimed is None:
            return await store.call_by_key(req.idempotency_key) or row, False
        try:
            result = await client.place_call(
                phone_number=req.phone,
                agent_id=agent["vyora_agent_id"],
                from_number_id=s.vyora_from_number_id,
                custom_args=req.custom_args,
            )
        except VyoraError as exc:
            error = str(exc.detail)
            if exc.dialled_unknown:
                error += ". The call may have been placed: check Vyora before trying again"
            log.warning("Call %s failed: %s", row["id"], error)
            return await store.update_call(row["id"], {"status": "failed", "error": error[:500]}) or claimed, True

        raw = str(result.get("status") or "registered")
        values = {"vyora_call_id": result["call_id"], "vyora_status": raw[:60], "status": call_status({"status": raw})}
        if values["status"] in FINAL_STATUSES:  # not expected straight after dialling
            values["status"] = "registered"
        if result.get("warnings"):
            values["error"] = ("Vyora warnings: " + "; ".join(map(str, result["warnings"])))[:500]
        return await store.update_call(row["id"], values) or claimed, True


async def _guard_input(req: CallRequest, store: VoiceServiceStore, now: dt.datetime) -> tuple[GuardInput, dict[str, Any] | None]:
    # Test calls prefer the staging agent (script changes are tried there first).
    agent = await store.agent_for(req.language, "staging") if req.purpose == "test" else None
    agent = agent or await store.agent_for(req.language, "production")
    preferences = await store.preferences(req.patient_id) if req.patient_id else None
    today = await store.calls_since(voice_guards.ist_day_start(now))
    live = [c for c in today if c["mode"] == "live" and c["status"] not in ("planned", "blocked")]
    credits = sum(
        c["billed_credits_estimate"] if c.get("billed_credits_estimate") is not None
        else expected_credits(c["purpose"]) if c["status"] in OPEN_STATUSES else 0
        for c in live
    )
    # Booking and read-back calls are started by staff, usually because of something the patient just
    # said on a scheduled call (another time; a question about their medicines): each counts only
    # against calls of its own purpose that day, so one of each at most.
    patient_calls = sum(
        1 for c in today
        if req.patient_id and c.get("patient_id") == req.patient_id and c["status"] in COUNTS_AS_CALLED
        and (req.purpose not in STAFF_STARTED or c.get("purpose") == req.purpose)
    )
    guard = GuardInput(
        purpose=req.purpose,
        language=req.language,
        phone=req.phone,
        now=now,
        preferences=preferences,
        agent=agent,
        source_problem=req.source_problem,
        patient_calls_today=patient_calls,
        live_calls_today=len(live),
        live_credits_today=credits,
        expected_credits=expected_credits(req.purpose),
    )
    return guard, agent


async def _live_problem(req: CallRequest, agent: dict[str, Any], client: VyoraClient, s: Settings) -> str | None:
    """Checks only a live call needs (they reach Vyora, but only with free GET requests)."""
    if not s.vyora_from_number_id:
        return "VYORA_FROM_NUMBER_ID is not set (see GET /api/voice/vyora/numbers)"
    try:
        remote = await client.get_agent(agent["vyora_agent_id"])
    except VyoraError as exc:
        return f"Could not check the Vyora agent: {exc.detail}"
    if remote is None:
        return "The Vyora agent for this language no longer exists"
    if remote.get("language") and remote["language"] != VYORA_LOCALES.get(req.language):
        return f"The Vyora agent speaks {remote['language']}, not '{req.language}': no stand-in voices"
    return variables_problem(remote, req.custom_args)


async def _block(store: VoiceServiceStore, row: dict[str, Any], reason: str) -> dict[str, Any]:
    log.info("Call %s (%s) blocked: %s", row["id"], row["purpose"], reason)
    return await store.update_call(row["id"], {"status": "blocked", "blocked_reason": reason[:300]}) or row


# ---------------------------------------------------------------------------
# Webhook
# ---------------------------------------------------------------------------


def signature_ok(raw_body: bytes, header: str, secret: str) -> bool:
    """X-Vyora-Signature is "sha256=" + hex HMAC-SHA256 of the raw body, keyed with the whsec_ secret."""
    if not secret or not header:
        return False
    expected = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), header.strip().encode())


def call_status(payload: dict[str, Any]) -> str:
    """Vyora's status (only completed, failed, ongoing and registered are documented) -> ours."""
    if payload.get("voicemail") is True:
        return "voicemail"
    raw = str(payload.get("status") or "").strip().lower().replace("-", "_").replace(" ", "_")
    if raw in ("completed", "ended", "answered"):
        return "completed"
    if raw in ("no_answer", "not_answered", "unanswered", "busy", "missed", "not_connected", "declined", "rejected"):
        return "no_answer"
    if raw in ("registered", "queued", "initiated", "scheduled"):
        return "registered"
    if raw in ("ongoing", "in_progress", "ringing", "active"):
        return "ongoing"
    return "failed"


def billed_estimate(status: str, seconds: int | None) -> int:
    """15 credits per started minute for answered calls and voicemail; nothing otherwise."""
    if status not in ("completed", "voicemail"):
        return 0
    return CREDITS_PER_MINUTE * max(1, math.ceil((seconds or 0) / 60))


def read_outcome(status: str, analysis: Any) -> tuple[str | None, bool]:
    """(outcome, patient asked to stop calls) from Vyora's post-call analysis custom fields
    (`outcome`, `opt_out`; Business plan only). Unverified either way. A completed call without them
    gets None: Claude reads its transcript next (call_answers), or staff do."""
    custom = analysis.get("custom") if isinstance(analysis, dict) else None
    custom = custom if isinstance(custom, dict) else {}
    opt_out = str(custom.get("opt_out", "")).strip().lower() in ("true", "yes", "1") or custom.get("outcome") == "opt_out"
    outcome = custom.get("outcome") if custom.get("outcome") in OUTCOMES else None
    if opt_out:
        outcome = "opt_out"
    return outcome, opt_out


async def apply_result(call: dict[str, Any], payload: dict[str, Any], store: VoiceServiceStore, *, now: dt.datetime) -> bool:
    """Record a finished call (from the webhook or from reconciling). False if it was already final."""
    status = call_status(payload)
    if status not in FINAL_STATUSES:
        return False
    try:
        seconds = int(payload.get("duration_seconds") or 0)
    except (TypeError, ValueError):
        seconds = 0
    outcome, opt_out = read_outcome(status, payload.get("analysis"))
    transcript = payload.get("transcript")
    if status == "completed" and outcome is None and not transcript:
        outcome = "unclear"  # nothing to read the answer from
    values: dict[str, Any] = {
        "status": status,
        "vyora_status": str(payload.get("status") or "")[:60] or None,
        "completed_at": now.isoformat(),
        "duration_seconds": max(0, seconds),
        "billed_credits_estimate": billed_estimate(status, seconds),
        # Verbatim (Critical Rule 6).
        "transcript": transcript,
        # A link to Vyora's copy only (kept there up to 60 days); never downloaded into Samvad.
        "recording_url": str(payload["recording_url"])[:1000] if payload.get("recording_url") else None,
        "analysis": payload.get("analysis"),
        "outcome": outcome,
        "outcome_source": "vyora" if outcome and outcome != "unclear" else None,
        "needs_review": status == "completed" and outcome not in ("acknowledged", "confirmed"),
    }
    updated = await store.update_call(call["id"], values, only_if_status=tuple(OPEN_STATUSES))
    if updated is None:
        return False
    if opt_out and call.get("patient_id"):
        await store.opt_out(call["patient_id"], "patient_on_call")
        log.info("Patient on call %s asked not to be called again: opted out", call["id"])
    return True


async def process_event(event: dict[str, Any], store: VoiceServiceStore, *, now: dt.datetime | None = None) -> str:
    """Apply one stored delivery to its call and mark it processed. Safe to run twice."""
    now = now or dt.datetime.now(dt.UTC)
    payload = event.get("payload") or {}
    if event.get("event") != "call_completed":
        await store.inbox_done(event["id"])
        return "ignored"
    call_id = event.get("vyora_call_id") or payload.get("call_id")
    call = await store.call_by_vyora_id(str(call_id)) if call_id else None
    if call is None:
        # Dashboard or MCP test calls, or another app in the workspace: kept, never acted on.
        await store.inbox_done(event["id"], "Not a call Samvad placed")
        return "unknown"
    applied = await apply_result(call, payload, store, now=now)
    await store.inbox_done(event["id"])
    return "applied" if applied else "duplicate"


# ---------------------------------------------------------------------------
# Scheduler tick
# ---------------------------------------------------------------------------

# Each planner returns the calls due now. B (follow-ups) runs first: a day with a follow-up call has
# no medicine-reminder call (medicine_reminders skips it).
Planner = Callable[[VoiceServiceStore, dt.datetime], Awaitable[list[CallRequest]]]


def default_planners() -> list[Planner]:
    # Imported here: both import CallRequest from this module.
    from app.services.follow_up_reminders import plan_follow_up_reminders
    from app.services.medicine_reminders import plan_medicine_reminders

    return [plan_follow_up_reminders, plan_medicine_reminders]

_tick_lock = asyncio.Lock()


async def tick(
    store: VoiceServiceStore,
    *,
    client_factory: ClientFactory = shared_client,
    now: dt.datetime | None = None,
    planners: list[Planner] | None = None,
) -> dict[str, Any]:
    """One scheduler run. Overlapping runs are skipped; every step is idempotent."""
    if _tick_lock.locked():
        return {"skipped": "a tick is already running"}
    async with _tick_lock:
        now = now or dt.datetime.now(dt.UTC)
        summary: dict[str, Any] = {"events": 0, "reconciled": 0, "answers_read": 0, "dispatched": 0, "errors": 0}

        for event in await store.inbox_unprocessed(now - EVENT_GRACE):
            try:
                await process_event(event, store, now=now)
                summary["events"] += 1
            except Exception:  # noqa: BLE001 - one bad delivery must not stop the rest
                log.exception("Webhook event %s could not be processed; retried next tick", event.get("id"))
                summary["errors"] += 1

        summary["reconciled"] = await _reconcile(store, client_factory, now)
        try:
            summary["answers_read"] = await read_answers(store, now=now)
        except Exception:  # noqa: BLE001 - reading answers must not stop calls
            log.exception("Reading call answers failed; retried next tick")
            summary["errors"] += 1

        for planner in default_planners() if planners is None else planners:
            try:
                due = await planner(store, now)
            except Exception:  # noqa: BLE001 - a failing planner must not stop the others
                log.exception("Planner %s failed; retried next tick", getattr(planner, "__name__", planner))
                summary["errors"] += 1
                continue
            for req in due:
                try:
                    await dispatch(req, store, client_factory=client_factory, now=now)
                    summary["dispatched"] += 1
                except Exception:  # noqa: BLE001
                    log.exception("Could not dispatch %s", req.idempotency_key)
                    summary["errors"] += 1
        return summary


ANSWER_READ_WINDOW = dt.timedelta(hours=48)


async def read_answers(store: VoiceServiceStore, *, now: dt.datetime | None = None, reader: Any = None) -> int:
    """Answered calls whose outcome hasn't been read: Claude reads each transcript (unverified).
    A patient who clearly asked not to be called again is opted out at once."""
    from app.services import call_answers  # Bedrock is imported only when there is something to read

    now = now or dt.datetime.now(dt.UTC)
    reader = reader or call_answers.read_answer
    done = 0
    for call in await store.calls_to_read(now - ANSWER_READ_WINDOW):
        offer = None
        if call["purpose"] == "booking":
            offer = await store.offer_for(call["id"])
            if offer is None:
                continue  # its offered slots aren't stored yet: next tick
        answer = await reader(call, options=len(offer["slots"])) if offer else await reader(call)
        if answer is None:
            break  # the assistant is unavailable: try again next tick
        values = call_answers.answer_values(answer)
        if await store.mark_answer(call["id"], values) is None:
            continue  # read by someone else meanwhile
        done += 1
        if answer.questions and call.get("patient_id"):
            # Each question the patient asked, verbatim with the lines around it, for the doctor.
            await store.insert_questions([
                {"call_id": call["id"], "patient_id": call["patient_id"], "language": call.get("language") or "en",
                 "question": q["question"], "english": q.get("english"), "excerpt": q["excerpt"]}
                for q in answer.questions
            ])
        if offer is not None:
            # A clear choice becomes a proposed booking for staff to confirm; anything else, a call by hand.
            chosen = answer.chosen_option if answer.outcome == "chose_slot" else None
            await store.offer_answer(call["id"], {"chosen_index": chosen, "state": "proposed" if chosen else "manual"})
            if chosen:
                # "We received your choice; the clinic will confirm" (never raises; off unless SMS_ENABLED).
                await booking_sms.send_received(call, offer, chosen, store)
        if answer.opt_out and call.get("patient_id"):
            await store.opt_out(call["patient_id"], "patient_on_call")
            log.info("Patient on call %s asked not to be called again (read from the transcript): opted out", call["id"])
    return done


async def run_inprocess_ticks(interval_s: int = 300) -> None:
    """Local development only (VOICE_INPROCESS_TICK=true): production uses pg_cron, which survives
    restarts and never runs twice when there are several replicas."""
    while True:
        try:
            log.info("Voice tick (in-process): %s", await tick(VoiceServiceStore.from_settings()))
        except Exception:  # noqa: BLE001
            log.exception("In-process voice tick failed")
        await asyncio.sleep(interval_s)


async def _reconcile(store: VoiceServiceStore, client_factory: ClientFactory, now: dt.datetime) -> int:
    """Live calls with no webhook 20 minutes after dialling: ask Vyora (a free GET)."""
    stale = await store.open_live_calls(now - RECONCILE_AFTER)
    if not stale:
        return 0
    try:
        client = client_factory()
    except VyoraError:
        return 0
    done = 0
    for call in stale:
        if not call.get("vyora_call_id"):
            # Dialling never returned a call id (crash mid-call): it can't be looked up.
            await store.update_call(
                call["id"], {"status": "failed", "error": "No Vyora call id was recorded; check Vyora"}, only_if_status=("dialing",)
            )
            continue
        try:
            remote = await client.get_call(call["vyora_call_id"])
        except VyoraError as exc:
            log.warning("Could not reconcile call %s: %s", call["id"], exc.detail)
            continue
        if remote and await apply_result(call, remote, store, now=now):
            done += 1
    return done
