"""SMS after a booking call: "we received your choice" once the answer is read, "your appointment is
confirmed" once staff confirm. Never "confirmed" before staff confirm, never twice, never when switched
off or to a number that isn't allowed, and an SMS problem never breaks the call record or a booking.
Fast2SMS is faked: nothing is sent.
"""

import datetime as dt
import json

import httpx
import pytest

from app.api.endpoints import voice as voice_ep
from app.core import sms
from app.main import app
from app.services import booking_sms, call_answers
from app.services import voice_call_service as svc
from app.services.booking_calls import BOOKING_LANGUAGES
from tests.test_booking_calls import (  # noqa: F401 — api, confirm and no_bookings are fixtures
    CALL_ID,
    DOC2,
    NOW,
    PATIENT,
    BookingStore,
    _answered,
    api,
    choice,
    client,
    confirm,
    no_bookings,
)
from tests.test_booking_calls import TRANSCRIPT
from tests.test_voice import PHONE, completed, run, settings, sign

SLOTS = [{"index": i, "date": f"2026-12-{16 + i}", "start": start, "end": "10:00", "doctor_code": "DOC-02"}
         for i, start in ((1, "09:30"), (2, "16:00"), (3, "11:30"))]


class Sent(list):
    """The (phone, text) pairs sent; .state changes the fake's settings or makes it fail."""

    state: dict


@pytest.fixture
def sent(monkeypatch):
    """SMS on (as configured on the server), Fast2SMS faked: records (phone, text)."""
    out = Sent()
    state = {"settings": settings(sms_enabled=True, fast2sms_api_key="k"), "fail": None}

    async def send(phone, text):
        if state["fail"] == "raise":
            raise RuntimeError("boom")
        out.append((phone, text))
        return sms.SmsResult(False, error="refused") if state["fail"] == "refused" else sms.SmsResult(True, request_id="r1")

    monkeypatch.setattr(booking_sms, "get_settings", lambda: state["settings"])
    monkeypatch.setattr(booking_sms.sms, "send", send)
    out.state = state
    return out


def _read(store, answer):
    async def reader(call, options=0):
        return answer

    return run(svc.read_answers(store, now=NOW, reader=reader))


def _booking_store(language="en"):
    store = BookingStore(language=language)
    _answered(store)
    store.calls["c1"]["language"] = language
    store.offers["c1"] = {"call_id": "c1", "slots": SLOTS, "state": "offered", "doctor_name": DOC2["name"]}
    return store


# --- after the call: "we received your choice" ---------------------------------------------------

def test_a_clear_choice_sends_received_once(sent):
    store = _booking_store()
    assert _read(store, choice()) == 1
    assert sent == [(PHONE, "Asha Clinic: Thank you. We have noted your choice: Dr. Arjun Reddy, 18 Dec 2026, 4:00 PM. "
                            "The clinic will confirm it shortly.")]
    assert "confirmed" not in sent[0][1].lower()  # unverified until staff confirm
    assert _read(store, choice()) == 0 and len(sent) == 1  # read once, so sent once


@pytest.mark.parametrize("answer", [
    dict(outcome="wants_reschedule", chosen_option=0),
    dict(outcome="unclear", chosen_option=0, confidence=0.2),
])
def test_no_clear_choice_sends_nothing(sent, answer):
    store = _booking_store()
    _read(store, choice(**answer))
    assert store.offers["c1"]["state"] == "manual" and sent == []


def test_off_unless_sms_enabled(sent):
    sent.state["settings"] = settings(sms_enabled=False, fast2sms_api_key="k")
    store = _booking_store()
    _read(store, choice())
    assert store.offers["c1"]["state"] == "proposed" and sent == []


def test_only_test_numbers_while_the_allowlist_is_set(sent):
    sent.state["settings"] = settings(sms_enabled=True, voice_test_allowlist=("+919000000000",))
    _read(_booking_store(), choice())
    assert sent == []
    sent.state["settings"] = settings(sms_enabled=True, voice_test_allowlist=(PHONE,))
    _read(_booking_store(), choice())
    assert [p for p, _ in sent] == [PHONE]


def test_only_to_an_opted_in_number(sent):
    store = _booking_store()
    store.prefs[PATIENT] = {**store.prefs[PATIENT], "opted_in": False}
    _read(store, choice())
    assert store.offers["c1"]["state"] == "proposed" and sent == []


@pytest.mark.parametrize("fail", ["raise", "refused"])
def test_an_sms_problem_never_breaks_reading_the_answer(sent, fail):
    sent.state["fail"] = fail
    store = _booking_store()
    assert _read(store, choice()) == 1
    assert store.offers["c1"]["state"] == "proposed" and store.calls["c1"]["outcome"] == "chose_slot"


def test_the_call_language_and_english_where_there_is_no_wording(sent):
    _read(_booking_store("ta"), choice())
    assert sent[-1][1] == ("Asha Clinic: நன்றி. உங்கள் தேர்வைப் பதிவு செய்துள்ளோம்: Dr. Arjun Reddy, 18-12-2026, 4:00 PM. "
                           "கிளினிக் விரைவில் இதை உறுதிப்படுத்தும்.")
    # A language with no SMS wording (no booking call uses one today): English, with the English date.
    gu = booking_sms.text("received", "gu", doctor="Dr. X", day=dt.date(2026, 12, 18), start=dt.time(9, 30))
    assert gu.endswith("We have noted your choice: Dr. X, 18 Dec 2026, 9:30 AM. The clinic will confirm it shortly.")


def test_every_booking_call_language_has_both_messages():
    for language in BOOKING_LANGUAGES:
        for kind in ("received", "confirmed"):
            body = booking_sms.text(kind, language, doctor="Dr. X", day=dt.date(2026, 12, 18), start=dt.time(9, 30), ref="APT-1")
            assert "Dr. X" in body and "9:30 AM" in body and "{" not in body, (language, kind)
            if language != "en":
                assert body != booking_sms.text(kind, "en", doctor="Dr. X", day=dt.date(2026, 12, 18), start=dt.time(9, 30),
                                                ref="APT-1"), (language, kind)
            if kind == "confirmed":
                assert "APT-1" in body


def test_end_to_end_vyora_callback_to_sms_in_the_patients_language(sent, monkeypatch):
    """The real path: Vyora's signed callback -> the call is completed -> its answer is read at once
    (Claude faked) -> SMS 1 in the patient's call language, to their call number."""
    store = BookingStore(language="te")
    store.calls["c1"] = {"id": "c1", "idempotency_key": "C:c1", "patient_id": PATIENT, "purpose": "booking", "language": "te",
                         "mode": "live", "status": "dialing", "vyora_call_id": "vy-1", "custom_args": {"message": "m", "question": "q"},
                         "outcome": None, "outcome_source": None}
    store.offers["c1"] = {"call_id": "c1", "slots": SLOTS, "state": "offered", "doctor_name": DOC2["name"]}
    wide = settings()
    monkeypatch.setattr(voice_ep, "get_settings", lambda: wide)
    monkeypatch.setattr(svc, "get_settings", lambda: wide)

    async def claude(call, options=0):
        return choice()

    monkeypatch.setattr(call_answers, "read_answer", claude)
    app.dependency_overrides[voice_ep.service_store_factory] = lambda: (lambda: store)
    try:
        body = json.dumps(completed("vy-1", transcript=TRANSCRIPT, analysis={"summary": "ok"})).encode()
        r = client.post("/api/voice/vyora/webhook", content=body, headers={"X-Vyora-Signature": sign(body)})
    finally:
        app.dependency_overrides.clear()
    assert r.status_code == 200
    assert store.calls["c1"]["status"] == "completed" and store.calls["c1"]["outcome"] == "chose_slot"
    assert store.offers["c1"]["state"] == "proposed"
    assert sent == [(PHONE, "Asha Clinic: ధన్యవాదాలు. మీ ఎంపికను నమోదు చేసుకున్నాము: Dr. Arjun Reddy, 18-12-2026, 4:00 PM. "
                            "క్లినిక్ త్వరలో దీనిని నిర్ధారిస్తుంది.")]


# --- staff confirm: "your appointment is confirmed" ----------------------------------------------

def test_confirm_sends_confirmed_with_the_booked_appointment(confirm, sent):
    r = client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"cancelOld": True})
    assert r.status_code == 200, r.text
    assert sent == [(PHONE, "Asha Clinic: Your appointment is confirmed. Dr. Arjun Reddy, 18 Dec 2026, 9:30 AM. Ref: APT-9001.")]


def test_a_failed_confirm_sends_nothing(confirm, sent):
    r = client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"slotIndex": 1, "cancelOld": True})
    assert r.status_code == 409 and sent == []  # the slot was taken: nothing booked, no SMS


def test_an_sms_problem_never_breaks_a_booking(confirm, sent):
    sent.state["fail"] = "raise"
    r = client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"cancelOld": True})
    assert r.status_code == 200 and r.json()["appointmentId"] == "APT-9001"


# --- Fast2SMS ------------------------------------------------------------------------------------

@pytest.fixture
def fast2sms(monkeypatch):
    state = {"answer": httpx.Response(200, json={"return": True, "request_id": "abc", "message": ["SMS sent successfully."]}),
             "requests": []}

    def handler(request: httpx.Request) -> httpx.Response:
        state["requests"].append(request)
        if isinstance(state["answer"], Exception):
            raise state["answer"]
        return state["answer"]

    real = httpx.AsyncClient
    monkeypatch.setattr(sms.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(sms, "get_settings", lambda: settings(fast2sms_api_key="key-1"))
    return state


def test_fast2sms_quick_route_request(fast2sms):
    result = run(sms.send("+919876543210", "Hello"))
    assert result == sms.SmsResult(True, request_id="abc")
    [req] = fast2sms["requests"]
    assert str(req.url) == sms.FAST2SMS_URL and req.headers["authorization"] == "key-1"
    assert json.loads(req.content) == {"route": "q", "message": "Hello", "numbers": "9876543210", "flash": "0"}


@pytest.mark.parametrize("answer, error", [
    (httpx.Response(200, json={"return": False, "status_code": 412, "message": "Invalid Authentication"}), "Invalid Authentication"),
    (httpx.Response(400, json={"return": False, "message": ["Quick SMS is not enabled"]}), "Quick SMS is not enabled"),
    (httpx.ConnectError("down"), "ConnectError"),
    (httpx.Response(502, text="<html>bad gateway</html>"), "JSONDecodeError"),
])
def test_fast2sms_failures_are_answers_not_errors(fast2sms, answer, error):
    fast2sms["answer"] = answer
    result = run(sms.send("9876543210", "Hello"))
    assert not result.ok and error in result.error


def test_only_indian_mobiles():
    assert sms.indian_mobile("+919876543210") == sms.indian_mobile("98765 43210") == "9876543210"
    assert sms.indian_mobile("+14155550100") is None and sms.indian_mobile("12345") is None
