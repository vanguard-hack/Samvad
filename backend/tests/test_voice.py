"""Phone calls through Vyora (Phase 1 foundation): guards, dispatch, webhook, tick, opt-in.

Supabase and Vyora are faked in memory. The fake Vyora records every place_call, so each test
can assert that nothing was dialled when it must not be: no credits are ever spent here.
"""

import asyncio
import datetime as dt
import hashlib
import hmac
import json
import uuid
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_admin, current_session
from app.api.endpoints import voice as voice_ep
from app.core import config, vyora
from app.core.vyora import VyoraClient, VyoraError
from app.main import app
from app.services import voice_call_service as svc
from app.services import voice_guards, voice_wording
from app.services.voice_call_service import CallRequest
from app.services.voice_guards import GuardInput

UTC = dt.UTC
NOON_IST = dt.datetime(2026, 12, 11, 6, 30, tzinfo=UTC)  # 12:00 IST
PHONE = "+919876543210"
PATIENT = "11111111-1111-1111-1111-111111111111"
SECRET = "whsec_test_secret"
TICK_SECRET = "tick-secret"
AGENT = {"id": "33333333-3333-3333-3333-333333333333", "language": "ta", "role": "production", "vyora_agent_id": "agent-ta",
         "active": True, "wording_reviewed": True,
         "vyora_locale": "ta-IN", "script_version": "v1"}
PREFS = {"patient_id": PATIENT, "opted_in": True, "purposes": ["medicine_reminder", "follow_up"], "call_phone": PHONE,
         "call_language": "ta"}


def settings(**changes: Any) -> config.Settings:
    base = config.Settings(
        sarvam_api_key="", supabase_url="https://db.example", supabase_publishable_key="pk", cors_origins=(),
        voice_enabled=True, voice_dry_run=True, vyora_from_number_id="num-1", vyora_webhook_secret=SECRET,
        voice_tick_secret=TICK_SECRET, clinic_name="Asha Clinic", vyora_api_key="vya_live_test",
    )
    return replace(base, **changes)


def guard(**changes: Any) -> GuardInput:
    base = GuardInput(
        purpose="medicine_reminder", language="ta", phone=PHONE, now=NOON_IST, preferences=PREFS, agent=AGENT,
        source_problem=None, patient_calls_today=0, live_calls_today=0, live_credits_today=0, expected_credits=30,
    )
    return replace(base, **changes)


def args() -> dict[str, str]:
    return voice_wording.args_for_test_call("ta", clinic_name="Asha Clinic", callee_name="Lakshmi")


# ---------------------------------------------------------------------------
# Fakes
# ---------------------------------------------------------------------------


class FakeStore:
    """In-memory stand-in for VoiceServiceStore, with the same unique keys as the migration."""

    def __init__(self, agents=(AGENT,), prefs=None):
        self.calls: dict[str, dict] = {}
        self.agents = {(a["language"], a["role"]): a for a in agents}
        self.prefs = dict(prefs or {})
        self.inbox: list[dict] = []
        self.opt_outs: list[tuple[str, str]] = []

    async def insert_call(self, row):
        if any(c["idempotency_key"] == row["idempotency_key"] for c in self.calls.values()):
            return None
        new = {"id": str(uuid.uuid4()), "created_at": dt.datetime.now(UTC).isoformat(), "vyora_call_id": None,
               "billed_credits_estimate": None, "dialed_at": None, **row}
        self.calls[new["id"]] = new
        return dict(new)

    async def call_by_key(self, key):
        return next((dict(c) for c in self.calls.values() if c["idempotency_key"] == key), None)

    async def call_by_vyora_id(self, vid):
        return next((dict(c) for c in self.calls.values() if c.get("vyora_call_id") == vid), None)

    async def update_call(self, call_id, values, *, only_if_status=()):
        call = self.calls.get(call_id)
        if call is None or (only_if_status and call["status"] not in only_if_status):
            return None
        call.update(values)
        return dict(call)

    async def calls_since(self, since):
        return [dict(c) for c in self.calls.values()]

    async def open_live_calls(self, dialed_before):
        return [dict(c) for c in self.calls.values() if c["mode"] == "live" and c["status"] in ("dialing", "registered", "ongoing")
                and c.get("dialed_at") and dt.datetime.fromisoformat(c["dialed_at"]) < dialed_before]

    async def agent_for(self, language, role):
        return self.agents.get((language, role))

    async def preferences(self, patient_id):
        return self.prefs.get(patient_id)

    async def opt_out(self, patient_id, source):
        self.opt_outs.append((patient_id, source))
        if patient_id in self.prefs:
            self.prefs[patient_id] = {**self.prefs[patient_id], "opted_in": False}

    # Follow-up sources (B): none unless a test sets them.
    follow_up_prefs: list = []
    appointments: list = []
    follow_up_rx: list = []

    async def follow_up_patients(self):
        return self.follow_up_prefs

    async def upcoming_appointments(self, patient_ids, since):
        return [a for a in self.appointments if a["patient_id"] in patient_ids and a["appointment_date"] >= since.isoformat()]

    async def follow_up_prescriptions(self, patient_ids):
        return [r for r in self.follow_up_rx if r["appointments"]["patient_id"] in patient_ids]

    async def calls_by_keys(self, keys):
        return [dict(c) for c in self.calls.values() if c["idempotency_key"] in keys]

    async def calls_to_read(self, completed_since, limit=10):
        return [dict(c) for c in self.calls.values() if c["status"] == "completed" and c.get("outcome") is None
                and c.get("outcome_source") is None and c.get("transcript") and c["purpose"] in ("follow_up", "medicine_reminder", "booking", "prescription_readback")][:limit]

    async def insert_questions(self, rows):
        self.questions = getattr(self, "questions", [])
        for r in rows:
            if not any(q["call_id"] == r["call_id"] and q["question"] == r["question"] for q in self.questions):
                self.questions.append(dict(r))

    async def mark_answer(self, call_id, values):
        call = self.calls.get(call_id)
        if call is None or call.get("outcome") is not None or call.get("outcome_source") is not None:
            return None
        call.update(values)
        return {"id": call_id}

    async def inbox_add(self, vyora_call_id, event, payload):
        if vyora_call_id is not None and any(e["vyora_call_id"] == vyora_call_id and e["event"] == event for e in self.inbox):
            return None
        row = {"id": len(self.inbox) + 1, "vyora_call_id": vyora_call_id, "event": event, "payload": payload,
               "received_at": dt.datetime(2020, 1, 1, tzinfo=UTC), "processed_at": None, "error": None}
        self.inbox.append(row)
        return dict(row)

    async def inbox_unprocessed(self, received_before, limit=50):
        return [dict(e) for e in self.inbox if e["processed_at"] is None and e["received_at"] < received_before][:limit]

    async def inbox_done(self, event_id, error=None):
        for e in self.inbox:
            if e["id"] == event_id:
                e["processed_at"], e["error"] = dt.datetime.now(UTC), error


class FakeVyora:
    """Records every call to place_call; agent variables match the thin script by default."""

    def __init__(self, *, variables=None, fail: VyoraError | None = None, remote_call: dict | None = None):
        self.placed: list[dict] = []
        self.variables = list(voice_wording.THIN_SCRIPT_VARIABLES) if variables is None else variables
        self.fail = fail
        self.remote_call = remote_call

    async def get_agent(self, agent_id):
        return {"id": agent_id, "variables": [*self.variables, "callee_name"]}

    async def place_call(self, **kwargs):
        self.placed.append(kwargs)
        if self.fail:
            raise self.fail
        return {"call_id": f"vy-{len(self.placed)}", "status": "registered"}

    async def get_call(self, call_id):
        return self.remote_call

    async def list_agents(self):
        return [{"id": "agent-ta", "name": "Aditi", "language": "ta-IN", "agent_type": "outbound", "variables": ["name"], "voice_id": "x"}]

    async def list_numbers(self):
        return [{"id": "num-1", "phone_number": "+918031451321", "display_name": "Shared"}]


def request(**changes: Any) -> CallRequest:
    base = CallRequest(purpose="medicine_reminder", idempotency_key="A:sched-1:2026-12-11", language="ta", phone=PHONE,
                       custom_args=args(), patient_id=PATIENT, source_version=3)
    return replace(base, **changes)


def run(coro):
    return asyncio.run(coro)


def sign(body: bytes, secret: str = SECRET) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


# ---------------------------------------------------------------------------
# Guards
# ---------------------------------------------------------------------------


def test_guards_allow_a_valid_call():
    assert voice_guards.first_problem(guard(), settings()) is None


@pytest.mark.parametrize(
    ("changes", "setting_changes", "expected"),
    [
        ({}, {"voice_enabled": False}, "switched off"),
        ({"preferences": None}, {}, "not opted in"),
        ({"preferences": {**PREFS, "opted_in": False}}, {}, "not opted in"),
        ({"purpose": "booking"}, {}, "not agreed to this kind"),
        ({"phone": "+919999999999"}, {}, "not the one the patient opted in"),
        ({"language": "hi", "preferences": {**PREFS, "call_language": "ta"}}, {}, "not the one the patient chose"),
        ({"language": "ur", "preferences": {**PREFS, "call_language": "ur"}}, {}, "no voice"),
        ({"agent": None}, {}, "No active Vyora agent"),
        ({"agent": {**AGENT, "active": False}}, {}, "No active Vyora agent"),
        ({"source_problem": "The prescription was reopened"}, {}, "reopened"),
        ({"now": dt.datetime(2026, 12, 11, 3, 0, tzinfo=UTC)}, {}, "Outside calling hours"),  # 08:30 IST
        ({"now": dt.datetime(2026, 12, 11, 15, 1, tzinfo=UTC)}, {}, "Outside calling hours"),  # 20:31 IST
        ({"patient_calls_today": 1}, {}, "already had a call today"),
        ({"live_calls_today": 10}, {}, "Daily call cap"),
        ({"live_credits_today": 130}, {}, "Daily credit cap"),
        ({}, {"voice_test_allowlist": ("+918888888888",)}, "not on the test allowlist"),
    ],
)
def test_guards_block(changes, setting_changes, expected):
    problem = voice_guards.first_problem(guard(**changes), settings(**setting_changes))
    assert problem and expected in problem


def test_unreviewed_wording_no_longer_blocks_patient_calls():
    assert voice_guards.first_problem(guard(agent={**AGENT, "wording_reviewed": False}), settings()) is None


def test_test_calls_need_an_allowlist_but_not_reviewed_wording_or_opt_in():
    test = guard(purpose="test", preferences=None, agent={**AGENT, "wording_reviewed": False})
    assert "VYORA_TEST_NUMBERS" in voice_guards.first_problem(test, settings())
    assert voice_guards.first_problem(test, settings(voice_test_allowlist=(PHONE,))) is None
    # Several test calls a day are fine; the daily caps still apply.
    assert voice_guards.first_problem(replace(test, patient_calls_today=3), settings(voice_test_allowlist=(PHONE,))) is None
    assert "cap" in voice_guards.first_problem(replace(test, live_calls_today=10), settings(voice_test_allowlist=(PHONE,)))


def test_window_edges_are_inclusive():
    assert voice_guards.first_problem(guard(now=dt.datetime(2026, 12, 11, 4, 0, tzinfo=UTC)), settings()) is None  # 09:30 IST
    assert voice_guards.first_problem(guard(now=dt.datetime(2026, 12, 11, 15, 0, tzinfo=UTC)), settings()) is None  # 20:30 IST


def test_ist_day_starts_at_ist_midnight():
    start = voice_guards.ist_day_start(dt.datetime(2026, 12, 10, 20, 0, tzinfo=UTC))  # 01:30 IST on the 11th
    assert start.isoformat() == "2026-12-11T00:00:00+05:30"


# ---------------------------------------------------------------------------
# Wording and settings
# ---------------------------------------------------------------------------


def test_phone_numbers_become_e164():
    assert voice_wording.e164("9876543210") == PHONE
    assert voice_wording.e164("+91 98765 43210") == PHONE
    assert voice_wording.e164("919876543210") == PHONE
    for bad in ("12345", "5876543210", "98765432101"):
        with pytest.raises(ValueError):
            voice_wording.e164(bad)


def test_test_call_args_fill_exactly_the_thin_script_variables():
    a = args()
    assert tuple(a) == voice_wording.THIN_SCRIPT_VARIABLES
    assert "Asha Clinic" in a["message"] and a["name"] == "Lakshmi"
    assert a["identity_question"] == voice_wording.NOT_USED
    assert voice_wording.args_for_test_call("ml", clinic_name="x", callee_name="y") is None  # no wording yet
    for language in ("bn", "mr", "te"):
        a = voice_wording.args_for_test_call(language, clinic_name="Asha Clinic", callee_name="L")
        assert a and "Asha Clinic" in a["message"] and tuple(a) == voice_wording.THIN_SCRIPT_VARIABLES


def test_odia_uses_vyoras_code_and_languages_without_voices_are_absent():
    assert voice_wording.VYORA_LOCALES["or"] == "od-IN"
    assert not {"ur", "as", "ne", "bho", "mai"} & set(voice_wording.VYORA_LOCALES)


def test_settings_default_to_safe_values(monkeypatch):
    for name in ("VOICE_ENABLED", "VYORA_DRY_RUN", "VYORA_TEST_NUMBERS", "VOICE_DAILY_CALL_CAP"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("VYORA_DRY_RUN", "no")  # anything but "false" keeps dry run on
    monkeypatch.setenv("VOICE_DAILY_CALL_CAP", "lots")
    config.get_settings.cache_clear()
    try:
        s = config.get_settings()
        assert (s.voice_enabled, s.voice_dry_run, s.voice_test_allowlist, s.voice_daily_call_cap) == (False, True, (), 10)
    finally:
        config.get_settings.cache_clear()


# ---------------------------------------------------------------------------
# Dispatch
# ---------------------------------------------------------------------------


def test_dry_run_records_the_call_and_never_dials():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    row, created = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings()))
    assert created and row["status"] == "dry_run" and row["mode"] == "dry_run"
    assert row["custom_args"]["message"].startswith("இது") and row["to_phone_last4"] == "3210"
    assert client.placed == []


def test_switched_off_blocks_even_dry_runs():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings(voice_enabled=False)))
    assert row["status"] == "blocked" and "switched off" in row["blocked_reason"]


def test_live_call_is_placed_once_per_idempotency_key():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    live = settings(voice_dry_run=False)
    row, created = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=live))
    assert created and row["status"] == "registered" and row["vyora_call_id"] == "vy-1"
    assert client.placed == [{"phone_number": PHONE, "agent_id": "agent-ta", "from_number_id": "num-1", "custom_args": args()}]

    again, created_again = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=live))
    assert not created_again and again["id"] == row["id"] and len(client.placed) == 1


def test_second_reminder_the_same_day_is_blocked():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    live = settings(voice_dry_run=False)
    run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=live))
    row, _ = run(svc.dispatch(request(idempotency_key="B:rx-1:2026-12-11", purpose="follow_up"), store,
                              client_factory=lambda: client, now=NOON_IST, settings=live))
    assert row["status"] == "blocked" and "already had a call" in row["blocked_reason"] and len(client.placed) == 1


def test_agent_variable_mismatch_blocks_before_dialling():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora(variables=["appointment_date", "appointment_time"])
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings(voice_dry_run=False)))
    assert row["status"] == "blocked" and "variables don't match" in row["blocked_reason"] and client.placed == []


def test_missing_from_number_blocks_live_calls():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST,
                              settings=settings(voice_dry_run=False, vyora_from_number_id="")))
    assert row["status"] == "blocked" and "VYORA_FROM_NUMBER_ID" in row["blocked_reason"] and client.placed == []


def test_unconfigured_vyora_blocks_live_calls():
    def missing():
        raise VyoraError(503, "Vyora is not configured (VYORA_API_KEY)")

    store = FakeStore(prefs={PATIENT: PREFS})
    row, _ = run(svc.dispatch(request(), store, client_factory=missing, now=NOON_IST, settings=settings(voice_dry_run=False)))
    assert row["status"] == "blocked" and "VYORA_API_KEY" in row["blocked_reason"]


def test_a_dial_with_unknown_result_is_failed_and_flagged_never_retried():
    store = FakeStore(prefs={PATIENT: PREFS})
    client = FakeVyora(fail=VyoraError(503, "Could not reach Vyora", dialled_unknown=True))
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings(voice_dry_run=False)))
    assert row["status"] == "failed" and "may have been placed" in row["error"] and len(client.placed) == 1


def test_allowlist_blocks_other_numbers_when_live():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST,
                              settings=settings(voice_dry_run=False, voice_test_allowlist=("+918888888888",))))
    assert row["status"] == "blocked" and client.placed == []


def test_daily_credit_cap_counts_open_and_finished_live_calls():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    for n in range(4):  # 4 live test calls today: 2 finished (15 each), 2 still open (15 expected each)
        store.calls[str(n)] = {"id": str(n), "idempotency_key": f"t{n}", "mode": "live", "purpose": "test", "patient_id": None,
                               "status": "completed" if n < 2 else "registered", "billed_credits_estimate": 15 if n < 2 else None}
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST,
                              settings=settings(voice_dry_run=False, voice_daily_credit_cap=80)))
    assert row["status"] == "blocked" and "credit cap" in row["blocked_reason"]  # 60 so far + 30 for a reminder > 80


# ---------------------------------------------------------------------------
# Webhook processing
# ---------------------------------------------------------------------------


def live_call(store: FakeStore, client: FakeVyora) -> dict:
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings(voice_dry_run=False)))
    return row


def completed(call_id: str, **changes: Any) -> dict:
    return {"event": "call_completed", "call_id": call_id, "status": "completed", "duration_seconds": 42, "voicemail": False,
            "transcript": [{"bot": "வணக்கம்"}, {"user": "ஆமா, sugar மாத்திரை சாப்பிட்டேன்"}],
            "analysis": {"summary": "ok", "custom": {"outcome": "acknowledged"}}, **changes}


def test_signature_check():
    body = b'{"event":"call_completed"}'
    assert svc.signature_ok(body, sign(body), SECRET)
    assert not svc.signature_ok(body, sign(body, "whsec_other"), SECRET)
    assert not svc.signature_ok(body + b" ", sign(body), SECRET)
    assert not svc.signature_ok(body, "sha256=short", SECRET)  # different length: no exception
    assert not svc.signature_ok(body, "", SECRET) and not svc.signature_ok(body, sign(body), "")


def test_completed_call_is_recorded_verbatim_and_billed():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    call = live_call(store, client)
    event = run(store.inbox_add("vy-1", "call_completed", completed("vy-1")))
    assert run(svc.process_event(event, store, now=NOON_IST)) == "applied"
    row = store.calls[call["id"]]
    assert row["status"] == "completed" and row["billed_credits_estimate"] == 15 and row["duration_seconds"] == 42
    assert row["transcript"][1]["user"] == "ஆமா, sugar மாத்திரை சாப்பிட்டேன்"  # code-mixed words kept (Rule 6)
    assert row["outcome"] == "acknowledged" and row["needs_review"] is False


def test_processing_twice_changes_nothing():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    call = live_call(store, client)
    event = run(store.inbox_add("vy-1", "call_completed", completed("vy-1")))
    run(svc.process_event(event, store, now=NOON_IST))
    store.calls[call["id"]]["outcome"] = "acknowledged-and-reviewed-marker"
    assert run(svc.process_event(event, store, now=NOON_IST)) == "duplicate"
    assert store.calls[call["id"]]["outcome"] == "acknowledged-and-reviewed-marker"


def test_anything_but_an_acknowledgement_needs_review_and_opt_out_applies_at_once():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    call = live_call(store, client)
    payload = completed("vy-1", duration_seconds=75, analysis={"custom": {"opt_out": "yes", "outcome": "acknowledged"}})
    run(svc.process_event(run(store.inbox_add("vy-1", "call_completed", payload)), store, now=NOON_IST))
    row = store.calls[call["id"]]
    assert row["outcome"] == "opt_out" and row["needs_review"] and row["billed_credits_estimate"] == 30
    assert store.opt_outs == [(PATIENT, "patient_on_call")] and store.prefs[PATIENT]["opted_in"] is False


def test_completed_without_analysis_is_left_for_reading():
    assert svc.read_outcome("completed", None) == (None, False)
    assert svc.read_outcome("no_answer", None) == (None, False)


@pytest.mark.parametrize(
    ("payload", "status", "credits"),
    [
        ({"status": "completed", "voicemail": True, "duration_seconds": 20}, "voicemail", 15),
        ({"status": "no-answer"}, "no_answer", 0),
        ({"status": "failed"}, "failed", 0),
        ({"status": "something-new"}, "failed", 0),
    ],
)
def test_status_mapping_and_billing(payload, status, credits):
    assert svc.call_status(payload) == status
    assert svc.billed_estimate(status, payload.get("duration_seconds")) == credits


def test_unknown_calls_and_test_events_are_kept_but_ignored():
    store = FakeStore()
    unknown = run(store.inbox_add("vy-999", "call_completed", completed("vy-999")))
    assert run(svc.process_event(unknown, store)) == "unknown"
    assert store.inbox[0]["error"] == "Not a call Samvad placed"
    test = run(store.inbox_add(None, "test", {"event": "test"}))
    assert run(svc.process_event(test, store)) == "ignored" and store.inbox[1]["processed_at"]


# ---------------------------------------------------------------------------
# Tick
# ---------------------------------------------------------------------------


def test_tick_finishes_stored_events_and_reconciles_silent_calls():
    store = FakeStore(prefs={PATIENT: PREFS})
    client = FakeVyora(remote_call={"call_id": "vy-2", "status": "completed", "duration_seconds": 30, "analysis": None})
    first = live_call(store, client)
    run(store.inbox_add("vy-1", "call_completed", completed("vy-1")))
    # A second call, dialled an hour ago, that never got a webhook.
    second, _ = run(svc.dispatch(request(idempotency_key="test:x", purpose="test", patient_id=None), store,
                                 client_factory=lambda: client, now=NOON_IST,
                                 settings=settings(voice_dry_run=False, voice_test_allowlist=(PHONE,))))
    store.calls[second["id"]]["dialed_at"] = (NOON_IST - dt.timedelta(hours=1)).isoformat()
    store.calls[first["id"]]["dialed_at"] = (NOON_IST - dt.timedelta(hours=1)).isoformat()

    summary = run(svc.tick(store, client_factory=lambda: client, now=NOON_IST, planners=[]))
    assert summary == {"events": 1, "reconciled": 1, "answers_read": 0, "dispatched": 0, "errors": 0}
    assert store.calls[first["id"]]["status"] == "completed" and store.calls[second["id"]]["status"] == "completed"


# ---------------------------------------------------------------------------
# HTTP endpoints
# ---------------------------------------------------------------------------

client = TestClient(app)


@pytest.fixture
def wired(monkeypatch):
    store, fake = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    # Any time of day: these requests use the real clock.
    wide = settings(voice_test_allowlist=(PHONE,), voice_window_start="00:00", voice_window_end="23:59:59")
    monkeypatch.setattr(voice_ep, "get_settings", lambda: wide)
    monkeypatch.setattr(svc, "get_settings", lambda: wide)
    app.dependency_overrides[voice_ep.service_store_factory] = lambda: (lambda: store)
    app.dependency_overrides[voice_ep.vyora_client_factory] = lambda: (lambda: fake)
    yield store, fake
    app.dependency_overrides.clear()


def test_webhook_rejects_bad_signatures_and_stores_good_ones_once(wired):
    store, _ = wired
    body = json.dumps(completed("vy-77")).encode()
    assert client.post("/api/voice/vyora/webhook", content=body, headers={"X-Vyora-Signature": sign(body, "whsec_x")}).status_code == 401
    assert store.inbox == []
    ok = client.post("/api/voice/vyora/webhook", content=body, headers={"X-Vyora-Signature": sign(body)})
    assert ok.status_code == 200 and ok.json() == {"ok": True, "duplicate": False}
    again = client.post("/api/voice/vyora/webhook", content=body, headers={"X-Vyora-Signature": sign(body)})
    assert again.json()["duplicate"] is True and len(store.inbox) == 1
    assert store.inbox[0]["processed_at"] is not None  # processed in the background (unknown call: ignored)


def test_webhook_needs_json_object(wired):
    body = b"[1,2]"
    assert client.post("/api/voice/vyora/webhook", content=body, headers={"X-Vyora-Signature": sign(body)}).status_code == 400


def test_tick_needs_the_shared_secret(wired):
    assert client.post("/api/voice/tick").status_code == 401
    assert client.post("/api/voice/tick", headers={"X-Voice-Tick-Secret": "nope"}).status_code == 401
    assert client.post("/api/voice/tick", headers={"X-Voice-Tick-Secret": TICK_SECRET}).status_code == 202


def test_test_call_is_operator_only_and_dry_run_by_default(wired):
    store, fake = wired
    app.dependency_overrides[current_session] = lambda: ("doctor-1", "token")

    def not_admin():
        raise HTTPException(403, "Only a Samvad operator can do this")

    app.dependency_overrides[current_admin] = not_admin
    assert client.post("/api/voice/test-call", json={"phone": "9876543210", "language": "ta"}).status_code == 403

    app.dependency_overrides[current_admin] = lambda: "ops@clinic.example"
    store.agents[("ta", "staging")] = {**AGENT, "role": "staging", "vyora_agent_id": "agent-ta-staging", "wording_reviewed": False}
    r = client.post("/api/voice/test-call", json={"phone": "9876543210", "language": "ta", "name": "Ravi"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["blockedReason"] is None
    assert body["status"] == "dry_run" and body["purpose"] == "test" and body["toPhoneLast4"] == "3210"
    assert body["message"].startswith("இது Asha Clinic")  # the call log shows what was (or would be) said
    assert fake.placed == [] and list(store.calls.values())[0]["vyora_agent_id"] == "agent-ta-staging"
    assert client.post("/api/voice/test-call", json={"phone": "123", "language": "ta"}).status_code == 422
    assert client.post("/api/voice/test-call", json={"phone": "9876543210", "language": "ml"}).status_code == 422


class FakeStaff:
    def __init__(self):
        self.saved: list[dict] = []
        self.row: dict | None = None
        self.call_row: dict | None = None

    async def call(self, call_id):
        return self.call_row if self.call_row and self.call_row["id"] == call_id else None

    async def patient(self, patient_id):
        return {"id": patient_id, "full_name": "Lakshmi", "phone": "9876543210", "language": "ta"} if patient_id == PATIENT else None

    async def preferences(self, patient_id):
        return self.row

    async def save_preferences(self, row):
        self.saved.append(row)
        self.row = {**(self.row or {}), **row}
        return self.row

    async def agents(self):
        return [AGENT, {**AGENT, "language": "hi", "wording_reviewed": False}]


@pytest.fixture
def staff():
    repo = FakeStaff()
    app.dependency_overrides[voice_ep.staff_repository] = lambda: repo
    yield repo
    app.dependency_overrides.clear()


URL = f"/api/voice/patients/{PATIENT}/call-preferences"
OPT_IN_TEXT = "The clinic can call you on your mobile ... Do you agree to these calls?"
OPT_IN = {"optedIn": True, "optInMethod": "verbal_in_clinic", "optInTextVersion": voice_wording.OPT_IN_TEXT_VERSION,
          "optInText": OPT_IN_TEXT,
          "purposes": ["medicine_reminder", "follow_up", "medicine_reminder"], "callPhone": "98765 43210", "callLanguage": "ta",
          "preferredTime": "10:00"}


def test_preferences_view_offers_defaults_and_callable_languages(staff):
    body = client.get(URL).json()
    assert body == {"preferences": None, "patientPhone": "9876543210", "patientLanguage": "ta", "agentLanguages": ["hi", "ta"],
                    "callableLanguages": ["hi", "ta"],
                    "optInTextVersion": voice_wording.OPT_IN_TEXT_VERSION}
    assert client.get("/api/voice/patients/22222222-2222-2222-2222-222222222222/call-preferences").status_code == 404


def test_opt_in_is_validated_and_stored_in_e164(staff):
    r = client.put(URL, json=OPT_IN)
    assert r.status_code == 200, r.text
    assert staff.saved[-1] == {"patient_id": PATIENT, "opted_in": True, "opt_in_method": "verbal_in_clinic",
                               "opt_in_text_version": voice_wording.OPT_IN_TEXT_VERSION, "opt_in_text": OPT_IN_TEXT,
                               "purposes": ["medicine_reminder", "follow_up"],
                               "call_phone": PHONE, "call_language": "ta", "preferred_time": "10:00"}


@pytest.mark.parametrize(
    "changes",
    [
        {"purposes": []},
        {"optInMethod": None},
        {"callPhone": "12345"},
        {"callLanguage": "ur"},  # no Vyora voice: never a stand-in language
        {"preferredTime": "21:00"},
        {"purposes": ["marketing"]},
    ],
)
def test_incomplete_or_invalid_opt_in_is_refused(staff, changes):
    assert client.put(URL, json={**OPT_IN, **changes}).status_code == 422
    assert staff.saved == []


def test_old_opt_in_wording_is_refused(staff):
    assert client.put(URL, json={**OPT_IN, "optInTextVersion": "2020-01-01-v0"}).status_code == 409


def test_opt_out_stops_calls(staff):
    client.put(URL, json=OPT_IN)
    r = client.put(URL, json={"optedIn": False})
    assert r.status_code == 200 and staff.saved[-1] == {"patient_id": PATIENT, "opted_in": False, "opt_out_source": "staff"}


# ---------------------------------------------------------------------------
# Vyora client
# ---------------------------------------------------------------------------


def mock_client(handler) -> VyoraClient:
    return VyoraClient(api_key="vya_live_test", http=httpx.AsyncClient(transport=httpx.MockTransport(handler)))


def test_client_sends_the_key_only_in_its_header_and_reads_the_call_id():
    seen = {}

    def handler(r: httpx.Request):
        seen.update(url=str(r.url), key=r.headers.get("X-API-KEY"), body=json.loads(r.content))
        return httpx.Response(200, json={"call_id": "c-1", "status": "registered"})

    result = run(mock_client(handler).place_call(phone_number=PHONE, agent_id="a", from_number_id="n", custom_args={"name": "x"}))
    assert result["call_id"] == "c-1" and seen["key"] == "vya_live_test" and seen["url"] == "https://api.vyora.ai/v1/calls"
    assert "vya_live_test" not in json.dumps(seen["body"])


@pytest.mark.parametrize(("code", "unknown"), [(500, True), (502, True), (402, False), (400, False), (401, False)])
def test_client_marks_only_ambiguous_dial_failures_as_unknown(code, unknown):
    with pytest.raises(VyoraError) as err:
        run(mock_client(lambda r: httpx.Response(code, json={"error": "x"})).place_call(
            phone_number=PHONE, agent_id="a", from_number_id="n", custom_args={}))
    assert err.value.dialled_unknown is unknown


def test_client_timeout_on_dial_is_unknown_and_not_retried():
    attempts = []

    def handler(r):
        attempts.append(1)
        raise httpx.ReadTimeout("slow")

    with pytest.raises(VyoraError) as err:
        run(mock_client(handler).place_call(phone_number=PHONE, agent_id="a", from_number_id="n", custom_args={}))
    assert err.value.dialled_unknown and len(attempts) == 1


def test_client_retries_a_short_429_once():
    responses = iter([httpx.Response(429, headers={"Retry-After": "0"}), httpx.Response(200, json={"agents": [{"id": "a"}]})])
    assert run(mock_client(lambda r: next(responses)).list_agents()) == [{"id": "a"}]


def test_unconfigured_client_is_a_503(monkeypatch):
    monkeypatch.setattr(vyora, "get_settings", lambda: settings(vyora_api_key=""))
    with pytest.raises(VyoraError) as err:
        VyoraClient.from_settings()
    assert err.value.status_code == 503


# ---------------------------------------------------------------------------
# Foundation additions: setting names, fail closed, agent lookup by language, backoff, recordings
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("vyora", "voice", "dry"),
    [("", "", True), ("false", "", False), ("", "false", False), ("false", "true", True), ("False ", "", False),
     ("no", "", True), ("false", "false", False)],
)
def test_dry_run_switch_under_either_name(vyora, voice, dry):
    assert config._dry_run(vyora, voice) is dry


def test_test_numbers_under_either_name(monkeypatch):
    monkeypatch.setenv("VYORA_TEST_NUMBERS", "+919876543210, +918888888888")
    monkeypatch.setenv("VOICE_TEST_ALLOWLIST", "+918888888888,+917777777777")
    config.get_settings.cache_clear()
    try:
        assert config.get_settings().voice_test_allowlist == ("+919876543210", "+918888888888", "+917777777777")
    finally:
        config.get_settings.cache_clear()


def test_no_api_key_means_the_feature_is_off_even_for_dry_runs():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings(vyora_api_key="")))
    assert row["status"] == "blocked" and "VYORA_API_KEY" in row["blocked_reason"] and client.placed == []


def test_agent_is_looked_up_by_the_calls_language_and_never_borrowed():
    hindi = {**PREFS, "call_language": "hi"}
    store, client = FakeStore(prefs={PATIENT: hindi}), FakeVyora()  # only a Tamil agent exists
    row, _ = run(svc.dispatch(request(language="hi"), store, client_factory=lambda: client, now=NOON_IST, settings=settings()))
    assert row["status"] == "blocked" and "No active Vyora agent for language 'hi'" in row["blocked_reason"]

    store.agents[("hi", "production")] = {**AGENT, "language": "hi", "vyora_locale": "hi-IN", "vyora_agent_id": "agent-hi"}
    row, _ = run(svc.dispatch(request(language="hi", idempotency_key="k2"), store, client_factory=lambda: client, now=NOON_IST,
                              settings=settings()))
    assert row["status"] == "dry_run" and row["vyora_agent_id"] == "agent-hi"


def test_an_agent_row_for_another_language_is_refused():
    wrong = {**AGENT, "vyora_locale": "hi-IN"}  # a Hindi voice filed under Tamil
    assert "not a 'ta' agent" in voice_guards.first_problem(guard(agent=wrong), settings())


def test_disabled_agent_means_no_calls_in_that_language():
    assert "No active Vyora agent" in voice_guards.first_problem(guard(agent={**AGENT, "active": False}), settings())


def test_live_call_refuses_a_vyora_agent_speaking_another_language():
    class HindiAgent(FakeVyora):
        async def get_agent(self, agent_id):
            return {"id": agent_id, "language": "hi-IN", "variables": list(voice_wording.THIN_SCRIPT_VARIABLES)}

    store, client = FakeStore(prefs={PATIENT: PREFS}), HindiAgent()
    row, _ = run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings(voice_dry_run=False)))
    assert row["status"] == "blocked" and "no stand-in voices" in row["blocked_reason"] and client.placed == []


def test_custom_args_are_checked_against_the_agents_declared_variables():
    agent = {"variables": ["name", "message", "callee_name"]}  # callee_name is filled by Vyora
    assert vyora.variables_problem(agent, {"name": "x", "message": "y"}) is None
    assert "agent also needs ['message']" in vyora.variables_problem(agent, {"name": "x"})
    assert "agent lacks ['extra']" in vyora.variables_problem(agent, {"name": "x", "message": "y", "extra": "z"})


def test_dry_run_logs_the_shape_of_the_request_without_patient_details(caplog):
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    with caplog.at_level("INFO", logger="samvad.voice"):
        run(svc.dispatch(request(), store, client_factory=lambda: client, now=NOON_IST, settings=settings()))
    line = next(r.getMessage() for r in caplog.records if "Dry run" in r.getMessage())
    assert "agent=agent-ta" in line and "…3210" in line and "'message'" in line
    assert PHONE not in line and args()["message"] not in line


def test_429_backs_off_with_retry_after_then_exponentially(monkeypatch):
    waits: list[float] = []

    async def fake_sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(vyora.asyncio, "sleep", fake_sleep)
    replies = iter([httpx.Response(429, headers={"Retry-After": "3"}), httpx.Response(429), httpx.Response(429),
                    httpx.Response(200, json={"agents": []})])
    assert run(mock_client(lambda r: next(replies)).list_agents()) == []
    assert waits == [3.0, 2.0, 4.0]


def test_429_gives_up_when_the_wait_is_too_long(monkeypatch):
    waits: list[float] = []

    async def fake_sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(vyora.asyncio, "sleep", fake_sleep)
    with pytest.raises(VyoraError) as err:
        run(mock_client(lambda r: httpx.Response(429, headers={"Retry-After": "120"})).list_agents())
    assert err.value.status_code == 429 and waits == []


def test_429_on_a_dial_is_retried_because_vyora_did_not_process_it(monkeypatch):
    async def fake_sleep(seconds):
        return None

    monkeypatch.setattr(vyora.asyncio, "sleep", fake_sleep)
    replies = iter([httpx.Response(429, headers={"Retry-After": "1"}), httpx.Response(200, json={"call_id": "c-9"})])
    result = run(mock_client(lambda r: next(replies)).place_call(phone_number=PHONE, agent_id="a", from_number_id="n", custom_args={}))
    assert result["call_id"] == "c-9"


def test_only_the_recording_link_is_kept():
    store, client = FakeStore(prefs={PATIENT: PREFS}), FakeVyora()
    call = live_call(store, client)
    payload = completed("vy-1", recording_url="https://recordings.vyora.ai/vy-1.mp3")
    run(svc.process_event(run(store.inbox_add("vy-1", "call_completed", payload)), store, now=NOON_IST))
    assert store.calls[call["id"]]["recording_url"] == "https://recordings.vyora.ai/vy-1.mp3"


def test_webhook_accepts_the_test_event(wired):
    store, _ = wired
    body = json.dumps({"event": "test", "timestamp": "2026-12-10T10:00:00Z"}).encode()
    r = client.post("/api/voice/vyora/webhook", content=body, headers={"X-Vyora-Signature": sign(body), "X-Vyora-Event": "test"})
    assert r.status_code == 200 and store.inbox[0]["event"] == "test" and store.inbox[0]["processed_at"] is not None


def test_opt_in_needs_the_wording_shown(staff):
    assert client.put(URL, json={**OPT_IN, "optInText": None}).status_code == 422


class StaffAgents(FakeStaff):
    async def save_agent(self, row):
        self.saved.append(row)
        return {"id": "44444444-4444-4444-4444-444444444444", "script_version": "v1", "wording_reviewed": False, **row}

    async def switch_agent(self, agent_id, active):
        return {**AGENT, "active": active} if agent_id == AGENT["id"] else None


@pytest.fixture
def agents_api(monkeypatch):
    repo, fake = StaffAgents(), FakeVyora()

    async def remote(agent_id):
        return {"agent-hi": {"id": "agent-hi", "language": "hi-IN"}, "agent-ta": {"id": "agent-ta", "language": "ta-IN"}}.get(agent_id)

    fake.get_agent = remote
    app.dependency_overrides[voice_ep.staff_repository] = lambda: repo
    app.dependency_overrides[voice_ep.vyora_client_factory] = lambda: (lambda: fake)
    yield repo
    app.dependency_overrides.clear()


def test_staff_map_a_language_only_to_an_agent_of_that_language(agents_api):
    ok = client.put("/api/voice/agents", json={"language": "hi", "vyoraAgentId": "agent-hi", "active": True})
    assert ok.status_code == 200 and ok.json()["wordingReviewed"] is False
    assert agents_api.saved[-1] == {"language": "hi", "role": "production", "vyora_locale": "hi-IN", "vyora_agent_id": "agent-hi",
                                    "active": True}
    stand_in = client.put("/api/voice/agents", json={"language": "hi", "vyoraAgentId": "agent-ta"})
    assert stand_in.status_code == 422 and "ta-IN" in stand_in.json()["detail"]
    assert client.put("/api/voice/agents", json={"language": "hi", "vyoraAgentId": "nope"}).status_code == 422
    assert client.put("/api/voice/agents", json={"language": "ur", "vyoraAgentId": "agent-hi"}).status_code == 422
    assert len(agents_api.saved) == 1


def test_staff_turn_an_agent_on_or_off(agents_api):
    r = client.patch(f"/api/voice/agents/{AGENT['id']}", json={"active": False})
    assert r.status_code == 200 and r.json()["active"] is False
    assert client.patch("/api/voice/agents/55555555-5555-5555-5555-555555555555", json={"active": True}).status_code == 404


CALL_ID = "11111111-2222-3333-4444-555555555555"


def test_one_call_comes_with_its_transcript_and_analysis(staff):
    staff.call_row = {
        "id": CALL_ID, "patient_id": PATIENT, "purpose": "medicine_reminder", "language": "ta", "to_phone_last4": "3210",
        "mode": "live", "status": "completed", "needs_review": False, "created_at": "2026-12-11T04:30:00+00:00",
        "requested_by": None, "custom_args": {"message": "Take Dolo six hundred fifty now."},
        "recording_url": "https://example.test/rec?call_id=v-1", "vyora_call_id": "v-1", "vyora_agent_id": "agent-ta",
        "transcript": [{"bot": "Vanakkam Lakshmi"}, {"user": "சரி, sugar மாத்திரை எடுத்தேன்"}],
        "analysis": {"summary": "Patient confirmed.", "custom": {"taken": True, "nested": {"x": 1}, "notes": ""},
                     "platform": {"sentiment": "positive"}},
        "patients": {"full_name": "Lakshmi", "patient_number": 1001},
    }
    r = client.get(f"/api/voice/calls/{CALL_ID}")
    assert r.status_code == 200
    body = r.json()
    assert body["patientName"] == "Lakshmi" and body["startedBy"] == "scheduler" and body["vyoraCallId"] == "v-1"
    # The patient's words stay verbatim, code-mixed English included.
    assert body["transcript"] == [{"who": "agent", "text": "Vanakkam Lakshmi"}, {"who": "patient", "text": "சரி, sugar மாத்திரை எடுத்தேன்"}]
    assert body["summary"] == "Patient confirmed." and body["classification"] is None
    assert body["analysisFields"] == [{"name": "taken", "value": "yes"}, {"name": "sentiment", "value": "positive"}]
    assert body["message"] == "Take Dolo six hundred fifty now."
    assert client.get("/api/voice/calls/99999999-2222-3333-4444-555555555555").status_code == 404
    assert client.get("/api/voice/calls/not-a-uuid").status_code == 422
