"""The voice assistant's new actions: full patient edits, conversations, booking, and calls that
need the doctor's yes on a later turn."""

import asyncio
import datetime as dt
import time
from types import SimpleNamespace

import pytest

from app.core.exceptions import ToolError
from app.schemas.assistant import AssistantIn
from app.services import assistant_calls, assistant_service, assistant_tools
from app.services.assistant_tools import ToolContext, run_context_tool, run_data_tool, ui_action

PATIENT = "0b6f6c1e-1d2a-4b6e-9f1a-2c3d4e5f6a7b"
SESSION = "1c2d3e4f-1d2a-4b6e-9f1a-2c3d4e5f6a7b"
CTX = assistant_calls.CallContext(user_id="doctor-1", token="t")


class FakeDb:
    def __init__(self):
        self.calls = []

    async def request(self, method, params=None, body=None, prefer=None):
        self.calls.append((method, params, body))
        return [{"id": PATIENT, "patient_number": 1003, "full_name": "Hari", "age": 40, "sex": "M", "language": "ta",
                 "queue_status": "waiting", **(body or {})}]


def run(coro):
    return asyncio.run(coro)


# ---- editing a patient ----


def test_every_detail_can_be_edited():
    db = FakeDb()
    args = {
        "patient_id": PATIENT, "full_name": " Hari Kumar ", "age": 41, "sex": "M", "phone": "+91 98765 43210",
        "language": "ml", "can_read": False, "companion": True, "allergies": "penicillin", "conditions": ["asthma", "asthma"],
        "medicines": "", "reason": "cough", "clinic": "Chest", "status": "in_progress",
    }
    out = run(run_data_tool(db, "update_patient", args))
    patch = db.calls[0][2]
    assert out["saved"] is True
    assert patch["full_name"] == "Hari Kumar" and patch["age"] == 41 and patch["phone"] == "9876543210"
    assert patch["language"] == "ml" and patch["can_read"] is False and patch["companion"] is True
    assert patch["conditions"] == ["asthma"] and patch["medicines"] is None and patch["queue_status"] == "in_progress"
    assert patch["last_event"] == "assistant"


@pytest.mark.parametrize("bad", [
    {"phone": "12345"}, {"age": 300}, {"age": "forty"}, {"conditions": ["cancer"]}, {"sex": "X"},
    {"language": "xx"}, {"full_name": "  "}, {"can_read": "yes"},
])
def test_bad_edits_are_refused(bad):
    with pytest.raises(ToolError):
        run(run_data_tool(FakeDb(), "update_patient", {"patient_id": PATIENT, **bad}))


def test_priority_is_still_never_set():
    with pytest.raises(ToolError, match="priority"):
        run(run_data_tool(FakeDb(), "update_patient", {"patient_id": PATIENT, "priority": "low", "age": 30}))


def test_patient_record_opens_at_a_tab():
    action, _ = ui_action("navigate_to", {"page": "patient", "patient_id": PATIENT, "tab": "calls"})
    assert action == {"type": "navigate", "page": "patient", "patient_id": PATIENT, "tab": "calls"}
    with pytest.raises(ToolError):
        ui_action("navigate_to", {"page": "patient", "patient_id": PATIENT, "tab": "../x"})


# ---- conversations ----


def test_open_conversation_routes_by_kind(monkeypatch):
    async def rest(token, table, params):
        assert table == "assistant_sessions" and params["id"] == f"eq.{SESSION}"
        return [{"id": SESSION, "kind": "agent", "title": "Lakshmi's visits"}]

    monkeypatch.setattr(assistant_tools, "_rest", rest)
    out, confirmation = run(run_context_tool(ToolContext("doctor-1", "t"), "open_conversation", {"session_id": SESSION}))
    assert out["action"] == {"type": "open_conversation", "session_id": SESSION, "kind": "agent"}
    assert confirmation is None
    with pytest.raises(ToolError):
        run(run_context_tool(ToolContext("doctor-1", "t"), "open_conversation", {"session_id": "x"}))


def test_find_conversations_searches_messages(monkeypatch):
    seen = {}

    async def rest(token, table, params):
        seen[table] = params
        if table == "assistant_messages":
            return [{"session_id": SESSION}, {"session_id": SESSION}]
        return [{"id": SESSION, "kind": "assistant", "title": None, "started_at": "2026-12-10T10:00:00+05:30"}]

    monkeypatch.setattr(assistant_tools, "_rest", rest)
    out, _ = run(run_context_tool(ToolContext("doctor-1", "t"), "find_conversations", {"query": "fever, (x)", "from": "2026-12-01"}))
    assert out["conversations"][0]["session_id"] == SESSION
    assert seen["assistant_messages"]["text"] == "ilike.*fever   x*"  # no filter syntax gets through
    assert f"id.eq.{SESSION}" in seen["assistant_sessions"]["or"] and "2026-12-01" in seen["assistant_sessions"]["and"]


# ---- booking ----


def test_booking_defaults_to_half_an_hour_and_shows_it(monkeypatch):
    got = {}

    async def book(body, **kw):
        got["body"], got["kw"] = body, kw
        return SimpleNamespace(id="APT-2050", date=body.date, start=body.start, end=body.end,
                               patient=SimpleNamespace(name="Hari"), doctor=SimpleNamespace(name="Dr. Rao"))

    async def email(token):
        return "doc@example.com"

    import app.core.security as security
    monkeypatch.setattr(assistant_tools.appointment_service, "book_appointment", book)
    monkeypatch.setattr(security, "user_email", email)
    monkeypatch.setattr(assistant_tools, "google_calendar", lambda: "calendar")
    out, _ = run(run_context_tool(ToolContext("doctor-1", "t"), "book_appointment",
                                  {"patient_id": PATIENT, "doctor_id": "doc-03", "date": "2026-12-20", "start": "10:00"}))
    assert got["body"].end == dt.time(10, 30) and got["body"].doctor_id == "DOC-03"
    assert got["kw"]["user_email"] == "doc@example.com"
    assert out["action"] == {"type": "show_appointment", "appointment_id": "APT-2050"} and out["saved"]


# ---- calls: prepared on one turn, placed only on a later one ----


def plan(problem=None):
    return SimpleNamespace(
        patient_id=PATIENT, patient_name="Hari", language="ta", phone="9876543210", doctor_code="DOC-03",
        doctor_name="Dr. Rao", slots=[SimpleNamespace(date=dt.date(2026, 12, 20), start=dt.time(10), end=dt.time(10, 30))],
        custom_args={}, problem=problem, replaces_appointment_id=None, follow_up_call_id=None,
    )


@pytest.fixture
def dialled(monkeypatch):
    sent = []

    async def fake_plan(ctx, patient_id, purpose, doctor_code):
        return plan()

    async def dispatch(request, store, client_factory=None):
        sent.append(request)
        return {"id": "call-1", "status": "dialing"}, True

    store = SimpleNamespace(insert_offer=lambda row: asyncio.sleep(0))
    monkeypatch.setattr(assistant_calls, "_plan", fake_plan)
    monkeypatch.setattr(assistant_calls, "_deps", lambda ctx: (None, store))
    monkeypatch.setattr(assistant_calls.voice_call_service, "dispatch", dispatch)
    return sent


def test_prepare_never_dials_and_place_needs_its_confirmation(dialled):
    result, confirmation = run(assistant_calls.prepare_call(CTX, PATIENT, "booking", None))
    assert result["can_call"] and result["doctor"] == "Dr. Rao" and confirmation
    assert dialled == []
    with pytest.raises(ToolError):
        run(assistant_calls.place_call(CTX, None))
    out = run(assistant_calls.place_call(CTX, confirmation))
    assert out["placed"] and len(dialled) == 1
    # The same yes again is the same call (same idempotency key), never a second one.
    run(assistant_calls.place_call(CTX, confirmation))
    assert dialled[0].idempotency_key == dialled[1].idempotency_key


def test_confirmations_cannot_be_forged_shared_or_stale(dialled):
    _, confirmation = run(assistant_calls.prepare_call(CTX, PATIENT, "booking", None))
    body, _, mac = confirmation.partition(".")
    with pytest.raises(ToolError, match="not valid"):
        assistant_calls.read_confirmation(f"{body}.{'0' * len(mac)}", "doctor-1")
    with pytest.raises(ToolError, match="someone else"):
        assistant_calls.read_confirmation(confirmation, "doctor-2")
    with pytest.raises(ToolError, match="too long ago"):
        assistant_calls.read_confirmation(confirmation, "doctor-1", now=time.time() + assistant_calls.CONFIRM_SECONDS + 1)


def test_a_patient_who_has_not_agreed_gets_their_call_window(monkeypatch):
    async def fake_plan(ctx, patient_id, purpose, doctor_code):
        return plan(problem="The patient has not opted in to phone calls: call them by hand")

    monkeypatch.setattr(assistant_calls, "_plan", fake_plan)
    out, confirmation = run(run_context_tool(ToolContext("doctor-1", "t"), "prepare_call", {"patient_id": PATIENT, "purpose": "booking"}))
    assert confirmation is None and out["can_call"] is False
    assert out["action"] == {"type": "navigate", "page": "patient", "patient_id": PATIENT, "tab": "calls", "call": True}


def model_turns(*turns):
    """A fake Claude that plays the given tool calls, one response per step, then ends."""
    responses = [
        SimpleNamespace(stop_reason="tool_use", content=[SimpleNamespace(type="tool_use", id=f"t{i}", name=name, input=args,
                                                                          model_dump=lambda **kw: {})])
        for i, (name, args) in enumerate(turns)
    ] + [SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="ok", model_dump=lambda **kw: {})])]

    async def create(**kw):
        return responses.pop(0)

    return SimpleNamespace(messages=SimpleNamespace(create=create))


def test_a_call_cannot_be_prepared_and_placed_in_one_turn(monkeypatch, dialled):
    monkeypatch.setattr(assistant_service, "bedrock", lambda: model_turns(
        ("prepare_call", {"patient_id": PATIENT, "purpose": "booking"}), ("place_call", {})))
    out = run(assistant_service.run_assistant(AssistantIn(text="call Hari"), token="t", user_id="doctor-1"))
    assert dialled == [] and out["pending_call"]

    # Next turn: the doctor says yes, and the browser sends the confirmation back.
    monkeypatch.setattr(assistant_service, "bedrock", lambda: model_turns(("place_call", {}), ("place_call", {})))
    after = run(assistant_service.run_assistant(AssistantIn(text="yes", pending_call=out["pending_call"]), token="t", user_id="doctor-1"))
    assert len(dialled) == 1 and after["pending_call"] is None  # one yes, one call
