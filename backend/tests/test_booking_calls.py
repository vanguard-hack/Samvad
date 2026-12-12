"""Feature C booking calls: free slots from the calendar, what the call says, reading the choice,
and staff confirming (which books through the appointment service after re-checking the slot).

Supabase, Vyora, Google Calendar and Bedrock are all faked: nothing dials, nothing is booked.
"""

import datetime as dt
import uuid
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_email, current_session
from app.api.endpoints import voice as voice_ep
from app.core.google_calendar import google_calendar
from app.main import app
from app.schemas.appointments import Appointment, DoctorDetails, PatientDetails, TimeSlot
from app.services import appointment_service
from app.services import booking_calls as bc
from app.services import call_answers as ca
from app.services import voice_call_service as svc
from app.services.voice_wording import THIN_SCRIPT_VARIABLES
from tests.test_voice import AGENT, PATIENT, PHONE, PREFS, FakeStore, FakeVyora, run, settings

UTC = dt.UTC
IST = ZoneInfo("Asia/Kolkata")
NOW = dt.datetime(2026, 12, 16, 6, 30, tzinfo=UTC)  # Wednesday 12:00 IST
THU, FRI, SAT, SUN, MON = (dt.date(2026, 12, d) for d in (17, 18, 19, 20, 21))
HOURS = bc.parse_hours("Mon-Sat 09:30-13:00,16:00-19:00", 30)
DOC = {"code": "DOC-01", "name": "Dr. Kavita Menon", "department": "generalMedicine"}
DOC2 = {"code": "DOC-02", "name": "Dr. Arjun Reddy", "department": "cardiology"}
OLD_APPT = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
FOLLOW_UP_CALL = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"


def booked(day: dt.date, start: str, end: str, doctor=DOC, patient="SMV-2000", status="scheduled") -> Appointment:
    return Appointment(
        id="APT-3000", date=day, start=dt.time.fromisoformat(start), end=dt.time.fromisoformat(end),
        patient=PatientDetails(id=patient, name="Someone"), doctor=DoctorDetails(id=doctor["code"], name=doctor["name"],
                                                                               department=doctor["department"]),
        language="en", status=status,
    )


def slots(*appointments, earliest=THU, language="en", days=14) -> list[TimeSlot]:
    return bc.free_slots(doctor_code="DOC-01", patient_code="SMV-1001", earliest=earliest, booked=list(appointments),
                         hours=HOURS, days_ahead=days, language=language)


def times(found: list[TimeSlot]) -> list[str]:
    return [f"{s.date:%a} {s.start:%H:%M}" for s in found]


# ---------------------------------------------------------------------------
# Clinic hours and free slots
# ---------------------------------------------------------------------------


def test_clinic_hours_are_read_from_settings():
    assert HOURS.weekdays == frozenset(range(6)) and HOURS.ranges[1] == (dt.time(16), dt.time(19))
    assert bc.parse_hours("Mon,Wed,Fri 10:00-12:00", 15).weekdays == frozenset({0, 2, 4})
    for bad in ("Sat-Mon 09:00-10:00", "Mon-Fri 10:00-09:00", "Mon-Fri", "Funday 09:00-10:00"):
        with pytest.raises(ValueError):
            bc.parse_hours(bad, 30)


def test_three_slots_on_three_different_days_skipping_sunday():
    assert times(slots(earliest=SAT)) == ["Sat 09:30", "Mon 09:30", "Tue 09:30"]


def test_the_doctors_and_the_patients_bookings_are_taken_but_not_other_doctors():
    found = slots(
        booked(THU, "09:30", "10:30"),                                    # the doctor, 09:30-10:30
        booked(THU, "10:30", "11:00", doctor=DOC2, patient="SMV-1001"),  # the patient, with someone else
        booked(FRI, "09:30", "10:00", doctor=DOC2),                      # another doctor: no effect
        booked(SAT, "09:30", "13:00", status="cancelled"),               # booked_between drops cancelled ones
    )
    assert times(found)[:2] == ["Thu 11:00", "Fri 09:30"]


def test_a_full_day_moves_on_to_the_next():
    full = [booked(THU, "09:30", "13:00"), booked(THU, "16:00", "19:00")]
    assert times(slots(*full))[0] == "Fri 09:30"


def test_fewer_slots_when_the_doctor_is_booked_up():
    every_day = [b for d in range(15) for b in (booked(THU + dt.timedelta(days=d), "09:30", "13:00"),
                                               booked(THU + dt.timedelta(days=d), "16:00", "19:00"))]
    assert slots(*every_day) == []
    assert times(slots(*every_day[2:])) == ["Thu 09:30"]  # only Thursday has room


# ---------------------------------------------------------------------------
# What the call says (no medical content: the doctor's name and the times only)
# ---------------------------------------------------------------------------


def test_the_call_offers_the_slots_in_words():
    args = bc.booking_args("en", doctor="Dr. Kavita Menon", slots=slots(), clinic_name="Asha Clinic", patient_name="Lakshmi")
    assert tuple(args) == THIN_SCRIPT_VARIABLES
    assert args["message"] == (
        "Dr. Kavita Menon has these times free for you. "
        "Option one: Thursday, the seventeenth of December, at nine thirty in the morning. "
        "Option two: Friday, the eighteenth of December, at nine thirty in the morning. "
        "Option three: Saturday, the nineteenth of December, at nine thirty in the morning."
    )
    assert args["question"].endswith("option one, two or three? Or say none of these.")
    assert "confirm" in args["closing"] and "booked" not in args["closing"]
    two = bc.booking_args("hi", doctor="Dr. Kavita Menon", slots=slots()[:2], clinic_name="Asha", patient_name="L")
    assert "पहला: गुरुवार, सत्रह दिसंबर को सुबह साढ़े नौ बजे।" in two["message"] and "पहला या दूसरा" in two["question"]


def test_bengali_marathi_telugu_booking_calls():
    bn = bc.booking_args("bn", doctor="Dr. Kavita Menon", slots=slots()[:2], clinic_name="Asha", patient_name="L")
    assert "প্রথম: বৃহস্পতিবার, সতেরোই ডিসেম্বর, সকাল সাড়ে নটায়।" in bn["message"] and "প্রথম না দ্বিতীয়" in bn["question"]
    mr = bc.booking_args("mr", doctor="Dr. Kavita Menon", slots=slots(), clinic_name="Asha", patient_name="L")
    assert "पहिली: गुरुवार, सतरा डिसेंबर रोजी सकाळी साडेनऊ वाजता." in mr["message"] and "पहिली, दुसरी की तिसरी" in mr["question"]
    te = bc.booking_args("te", doctor="Dr. Kavita Menon", slots=slots(), clinic_name="Asha", patient_name="L")
    assert "మొదటిది: గురువారం, డిసెంబర్ పదిహేడవ తేదీ, ఉదయం తొమ్మిది గంటల ముప్పై నిమిషాలకు." in te["message"]
    for args in (bn, mr, te):
        assert tuple(args) == THIN_SCRIPT_VARIABLES


def test_malayalam_booking_call():
    ml = bc.booking_args("ml", doctor="Dr. Kavita Menon", slots=slots(), clinic_name="Asha", patient_name="L")
    assert "ഒന്നാമത്തേത്: വ്യാഴാഴ്ച, ഡിസംബർ പതിനേഴാം തീയതി, രാവിലെ ഒൻപത് മണി മുപ്പത് മിനിറ്റിന്." in ml["message"]
    assert "ഒന്നാമത്തേതോ, രണ്ടാമത്തേതോ, മൂന്നാമത്തേതോ" in ml["question"] and tuple(ml) == THIN_SCRIPT_VARIABLES


# ---------------------------------------------------------------------------
# Planning a call
# ---------------------------------------------------------------------------


class FakeCalendar:
    timezone = IST


class StaffRepo:
    """Staff-token reads (RLS) plus booking-request writes."""

    def __init__(self, prefs=None):
        self.prefs = {**PREFS, "call_language": "en", "purposes": ["follow_up", "booking"]} if prefs is None else prefs
        self.offers_by_call: dict[str, dict] = {}
        self.updates: list[tuple[str, dict]] = []
        self.reviews: list[tuple[str, dict]] = []

    async def preferences(self, patient_id):
        return self.prefs

    async def patient(self, patient_id):
        return {"id": patient_id, "full_name": "Lakshmi", "patient_number": 1001} if patient_id == PATIENT else None

    async def offer(self, call_id):
        return self.offers_by_call.get(call_id)

    async def offers(self, *, open_only, limit=100):
        return list(self.offers_by_call.values())

    async def update_offer(self, call_id, values):
        self.updates.append((call_id, values))
        self.offers_by_call[call_id].update(values)

    async def review_call(self, call_id, values):
        self.reviews.append((call_id, values))
        return {"id": call_id}


class Doctors:
    async def get(self, code):
        return {"DOC-01": DOC, "DOC-02": DOC2}.get(code)

    async def list_active(self):
        return [DOC, DOC2]


class BookingStore(FakeStore):
    def __init__(self, language="en", **kw):
        agent = {**AGENT, "language": language, "vyora_locale": f"{language}-IN", "vyora_agent_id": f"agent-{language}"}
        super().__init__(agents=(agent,), prefs={PATIENT: {**PREFS, "call_language": language, "purposes": ["booking"]}}, **kw)
        self.offers: dict[str, dict] = {}
        self.appointments_by_id = {
            OLD_APPT: {"id": OLD_APPT, "appointment_id": "APT-2001", "patient_id": PATIENT, "doctor_code": "DOC-02",
                       "doctor_name": DOC2["name"], "appointment_date": "2026-12-15", "start_time": "10:00:00", "status": "followUp"},
        }
        self.last = {"doctor_code": "DOC-01"}

    async def call_by_id(self, call_id):
        if call_id == FOLLOW_UP_CALL:
            return {"id": call_id, "patient_id": PATIENT, "purpose": "follow_up", "appointment_id": OLD_APPT,
                    "follow_up_date": "2026-12-19", "doctor_name": DOC2["name"]}
        return self.calls.get(call_id)

    async def appointment_by_code(self, code):
        found = next((a for a in self.appointments_by_id.values() if a["appointment_id"] == code), None)
        return found or ({"id": "cccccccc-cccc-cccc-cccc-cccccccccccc", "appointment_id": code} if code.startswith("APT-9") else None)

    async def appointment_by_id(self, appointment_id):
        return self.appointments_by_id.get(appointment_id)

    async def last_doctor(self, patient_id):
        return self.last

    async def insert_offer(self, row):
        self.offers[row["call_id"]] = dict(row)

    async def offer_for(self, call_id):
        return self.offers.get(call_id)

    async def offer_answer(self, call_id, values):
        if self.offers.get(call_id, {}).get("state") == "offered":
            self.offers[call_id].update(values)


@pytest.fixture
def no_bookings(monkeypatch):
    calendar_rows: list[Appointment] = []

    async def booked_between(first, last, calendar):
        return [a for a in calendar_rows if first <= a.date <= last]

    monkeypatch.setattr(appointment_service, "booked_between", booked_between)
    return calendar_rows


def plan(store=None, staff=None, **kw):
    args = {"patient_id": PATIENT, "appointment_code": None, "follow_up_call_id": None, "doctor_code": None, **kw}
    return run(bc.plan_booking(**args, staff=staff or StaffRepo(), store=store or BookingStore(), doctors=Doctors(),
                               calendar=FakeCalendar(), now=NOW, settings=settings()))


def test_plan_uses_the_patients_last_doctor_from_tomorrow(no_bookings):
    p = plan()
    assert p.problem is None and p.doctor_code == "DOC-01" and [s.date for s in p.slots] == [THU, FRI, SAT]
    assert p.custom_args["message"].startswith("Dr. Kavita Menon has these times free for you.")


def test_staff_can_pick_another_doctor(no_bookings):
    assert plan(doctor_code="DOC-02").doctor_name == "Dr. Arjun Reddy"


def test_moving_an_appointment_keeps_its_doctor_and_remembers_it(no_bookings):
    p = plan(patient_id=None, appointment_code="APT-2001")
    assert p.doctor_code == "DOC-02" and p.replaces_appointment_code == "APT-2001" and p.replaces_appointment_id == OLD_APPT
    with pytest.raises(HTTPException) as err:
        plan(patient_id=None, appointment_code="APT-4040")
    assert err.value.status_code == 404


def test_from_a_follow_up_answer_slots_start_at_the_follow_up_date(no_bookings):
    p = plan(patient_id=None, follow_up_call_id=FOLLOW_UP_CALL)
    assert p.follow_up_call_id == FOLLOW_UP_CALL and p.doctor_code == "DOC-02" and p.slots[0].date == SAT
    assert p.replaces_appointment_code == "APT-2001"


@pytest.mark.parametrize(("prefs", "problem"), [
    ({}, "not opted in"),
    ({**PREFS, "purposes": ["follow_up"]}, "not agreed to booking calls"),
    ({**PREFS, "call_language": "gu", "purposes": ["booking"]}, "No booking-call wording"),
])
def test_patients_who_cannot_be_called_are_left_to_staff(no_bookings, prefs, problem):
    p = plan(staff=StaffRepo(prefs=prefs))
    assert problem in p.problem and p.custom_args == {}


def test_no_doctor_on_file_asks_staff_to_choose(no_bookings):
    store = BookingStore()
    store.last = None
    assert plan(store=store).problem == "Choose the doctor to book with"


def test_too_few_free_slots_goes_to_staff(no_bookings):
    for d in range(16):
        day = THU + dt.timedelta(days=d)
        no_bookings.extend([booked(day, "09:30", "13:00"), booked(day, "16:00", "19:00")])
    no_bookings.pop()  # one evening slot left on the last day
    p = plan()
    assert "fewer than 2 free slots" in p.problem


# ---------------------------------------------------------------------------
# Starting the call (dry run) and the guard
# ---------------------------------------------------------------------------

client = TestClient(app)


@pytest.fixture
def api(monkeypatch, no_bookings):
    store, staff, vyora = BookingStore(), StaffRepo(), FakeVyora()
    monkeypatch.setattr(svc, "get_settings", lambda: settings())
    monkeypatch.setattr(bc, "get_settings", lambda: settings())
    monkeypatch.setattr(bc, "_now", lambda: NOW)
    app.dependency_overrides.update({
        current_session: lambda: ("staff-1", "token"),
        current_email: lambda: "staff@example.com",
        voice_ep.staff_repository: lambda: staff,
        voice_ep.doctor_repository: lambda: Doctors(),
        voice_ep.service_store_factory: lambda: (lambda: store),
        voice_ep.vyora_client_factory: lambda: (lambda: vyora),
        google_calendar: lambda: FakeCalendar(),
    })
    monkeypatch.setattr(svc, "dispatch", _dispatch_at_noon(svc.dispatch))
    yield store, staff, vyora
    app.dependency_overrides.clear()


def _dispatch_at_noon(real):
    async def dispatch(req, store, **kw):
        return await real(req, store, **{**kw, "now": NOW, "settings": settings()})

    return dispatch


def test_preview_shows_what_the_call_would_say(api):
    r = client.post("/api/voice/booking-calls/preview", json={"patientId": PATIENT})
    body = r.json()
    assert r.status_code == 200 and body["problem"] is None and len(body["slots"]) == 3
    assert body["slots"][0] == {"index": 1, "date": "2026-12-17", "start": "09:30", "end": "10:00"}
    assert body["message"].startswith("Dr. Kavita Menon has these times free")
    assert api[0].calls == {}  # nothing planned


def test_starting_a_call_dry_runs_and_stores_the_offered_slots(api):
    store, _, vyora = api
    request_id = str(uuid.uuid4())
    r = client.post("/api/voice/booking-calls", json={"patientId": PATIENT, "requestId": request_id})
    assert r.status_code == 200 and r.json()["call"]["status"] == "dry_run" and vyora.placed == []
    [call] = store.calls.values()
    assert call["purpose"] == "booking" and call["idempotency_key"] == f"C:{request_id}" and call["requested_by"] == "staff-1"
    offer = store.offers[call["id"]]
    assert offer["state"] == "offered" and [s["start"] for s in offer["slots"]] == ["09:30"] * 3 and offer["doctor_code"] == "DOC-01"
    # A double click (same request id) is the same call.
    client.post("/api/voice/booking-calls", json={"patientId": PATIENT, "requestId": request_id})
    assert len(store.calls) == 1


def test_a_blocked_call_stores_no_offer(api):
    store, _, _ = api
    store.agents = {k: {**a, "active": False} for k, a in store.agents.items()}
    r = client.post("/api/voice/booking-calls", json={"patientId": PATIENT, "requestId": str(uuid.uuid4())})
    assert r.json()["call"]["status"] == "blocked" and store.offers == {}


def test_a_call_that_cannot_go_ahead_is_refused(api):
    _, staff, _ = api
    staff.prefs = {**staff.prefs, "purposes": ["follow_up"]}
    r = client.post("/api/voice/booking-calls", json={"patientId": PATIENT, "requestId": str(uuid.uuid4())})
    assert r.status_code == 422 and "booking calls" in r.json()["detail"]
    assert client.post("/api/voice/booking-calls", json={"patientId": PATIENT}).status_code == 422


def test_a_booking_call_may_follow_a_follow_up_call_but_only_one_a_day():
    store = BookingStore()
    store.prefs[PATIENT]["purposes"] = ["follow_up", "booking"]
    store.calls["f"] = {"id": "f", "idempotency_key": "B:x", "patient_id": PATIENT, "purpose": "follow_up", "mode": "dry_run",
                        "status": "completed"}
    req = svc.CallRequest(purpose="booking", idempotency_key="C:1", language="en", phone=PHONE,
                          custom_args={k: "x" for k in THIN_SCRIPT_VARIABLES}, patient_id=PATIENT, requested_by="staff-1")
    first, _ = run(svc.dispatch(req, store, client_factory=FakeVyora, now=NOW, settings=settings()))
    assert first["status"] == "dry_run"
    from dataclasses import replace

    second, _ = run(svc.dispatch(replace(req, idempotency_key="C:2"), store, client_factory=FakeVyora, now=NOW, settings=settings()))
    assert second["status"] == "blocked" and "already had a call today" in second["blocked_reason"]


# ---------------------------------------------------------------------------
# Reading the patient's choice (Claude, unverified)
# ---------------------------------------------------------------------------

TRANSCRIPT = [{"bot": "Which of these times suits you?"}, {"user": "The second one, Friday morning is fine."}]
LINES = ca.transcript_lines(TRANSCRIPT)


def choice(**data):
    base = {"outcome": "chose_slot", "chosen_option": 2, "evidence": "The second one", "opt_out": False, "confidence": 0.9,
            "english": "They picked option two."}
    return ca.checked_answer("booking", {**base, **data}, LINES, options=3)


def test_a_clear_choice_is_kept_with_its_option_and_always_needs_review():
    a = choice()
    assert (a.outcome, a.chosen_option) == ("chose_slot", 2)
    assert ca.answer_values(a)["needs_review"] is True  # staff confirm every booking


def test_an_option_that_was_not_offered_is_unclear():
    assert choice(chosen_option=4).outcome == "unclear"
    assert choice(chosen_option=0).outcome == "unclear"
    assert choice(chosen_option=None).chosen_option is None


def test_none_of_these_and_unquoted_choices_are_not_bookings():
    assert choice(outcome="wants_reschedule", chosen_option=0).chosen_option is None
    assert choice(evidence="the third one please").outcome == "unclear"


def test_the_tool_offers_only_the_slots_on_the_call():
    tool = ca._tool("booking", 2)
    assert tool["input_schema"]["properties"]["chosen_option"]["maximum"] == 2
    assert "chosen_option" in tool["input_schema"]["required"]
    assert "chosen_option" not in ca._tool("follow_up")["input_schema"]["properties"]


def _answered(store, call_id="c1"):
    store.calls[call_id] = {"id": call_id, "idempotency_key": f"C:{call_id}", "patient_id": PATIENT, "purpose": "booking",
                            "language": "en", "mode": "live", "status": "completed", "custom_args": {"message": "m", "question": "q"},
                            "transcript": TRANSCRIPT, "outcome": None, "outcome_source": None}


def test_a_read_choice_becomes_a_proposed_booking():
    store = BookingStore()
    _answered(store)
    store.offers["c1"] = {"call_id": "c1", "slots": [{}, {}, {}], "state": "offered"}
    seen = {}

    async def reader(call, options=0):
        seen["options"] = options
        return choice()

    assert run(svc.read_answers(store, now=NOW, reader=reader)) == 1
    assert seen["options"] == 3
    assert store.offers["c1"]["state"] == "proposed" and store.offers["c1"]["chosen_index"] == 2
    assert store.calls["c1"]["outcome"] == "chose_slot" and store.calls["c1"]["outcome_source"] == "claude"


def test_none_of_these_goes_to_staff_to_call():
    store = BookingStore()
    _answered(store)
    store.offers["c1"] = {"call_id": "c1", "slots": [{}, {}], "state": "offered"}

    async def reader(call, options=0):
        return choice(outcome="wants_reschedule", chosen_option=0)

    run(svc.read_answers(store, now=NOW, reader=reader))
    assert store.offers["c1"]["state"] == "manual" and store.offers["c1"]["chosen_index"] is None


def test_a_call_whose_slots_are_not_stored_yet_waits():
    store = BookingStore()
    _answered(store)

    async def reader(call, options=0):
        raise AssertionError("not read before its slots are stored")

    assert run(svc.read_answers(store, now=NOW, reader=reader)) == 0 and store.calls["c1"]["outcome"] is None


# ---------------------------------------------------------------------------
# Staff confirm or close
# ---------------------------------------------------------------------------

SLOTS = [{"index": 1, "date": "2026-12-17", "start": "09:30", "end": "10:00", "doctor_code": "DOC-02"},
         {"index": 2, "date": "2026-12-18", "start": "09:30", "end": "10:00", "doctor_code": "DOC-02"}]
CALL_ID = "dddddddd-dddd-dddd-dddd-dddddddddddd"


def offer(**changes):
    return {"call_id": CALL_ID, "slots": SLOTS, "chosen_index": 2, "confirmed_index": None, "state": "proposed",
            "doctor_code": "DOC-02", "doctor_name": DOC2["name"], "replaces_appointment_id": OLD_APPT, "follow_up_call_id": FOLLOW_UP_CALL,
            "created_at": NOW.isoformat(),
            "voice_calls": {"id": CALL_ID, "patient_id": PATIENT, "purpose": "booking", "language": "en", "mode": "live",
                            "status": "completed", "outcome": "chose_slot", "outcome_source": "claude", "outcome_confidence": 0.9,
                            "outcome_evidence": "The second one", "created_at": NOW.isoformat()}, **changes}


@pytest.fixture
def confirm(api, monkeypatch):
    store, staff, _ = api
    staff.offers_by_call[CALL_ID] = offer()
    booked_calls, status_changes = [], []

    async def book_appointment(body, **kw):
        booked_calls.append(body)
        if body.date == dt.date(2026, 12, 17):
            raise HTTPException(409, "Dr. Arjun Reddy is already booked 09:30-10:00 on that day")
        return booked(body.date, f"{body.start:%H:%M}", f"{body.end:%H:%M}", doctor=DOC2, patient="SMV-1001").model_copy(
            update={"id": "APT-9001"})

    async def update_status(appointment_id, new_status, **kw):
        status_changes.append((appointment_id, new_status))

    monkeypatch.setattr(appointment_service, "book_appointment", book_appointment)
    monkeypatch.setattr(appointment_service, "update_status", update_status)
    app.dependency_overrides[voice_ep.appointment_repository] = lambda: object()
    app.dependency_overrides[voice_ep.patient_repository] = lambda: object()
    return staff, booked_calls, status_changes


def test_the_needs_review_list(confirm):
    [row] = client.get("/api/voice/booking-offers").json()
    assert row["state"] == "proposed" and row["chosenIndex"] == 2 and row["replacesAppointment"] == "APT-2001"
    assert row["call"]["outcomeEvidence"] == "The second one" and len(row["slots"]) == 2


def test_confirm_books_the_chosen_slot_and_settles_the_request(confirm):
    staff, booked_calls, status_changes = confirm
    r = client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"cancelOld": True})
    assert r.status_code == 200, r.text
    assert r.json() == {"appointmentId": "APT-9001", "date": "2026-12-18", "start": "09:30", "doctorName": "Dr. Arjun Reddy",
                        "oldCancelled": True, "notes": []}
    [body] = booked_calls
    assert (str(body.patient_id), body.doctor_id, body.date) == (PATIENT, "DOC-02", dt.date(2026, 12, 18))
    assert status_changes == [("APT-9001", "followUp"), ("APT-2001", "cancelled")]
    _, values = staff.updates[-1]
    assert values["state"] == "confirmed" and values["confirmed_index"] == 2 and values["confirmed_by"] == "staff-1"
    assert values["booked_appointment_id"] == "cccccccc-cccc-cccc-cccc-cccccccccccc"
    assert staff.reviews[-1][1]["reviewed_by"] == "staff-1"


def test_a_slot_taken_since_the_call_is_refused_and_nothing_is_settled(confirm):
    staff, _, _ = confirm
    r = client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"slotIndex": 1})
    assert r.status_code == 409 and "no longer free" in r.json()["detail"]
    assert staff.updates == [] and staff.offers_by_call[CALL_ID]["state"] == "proposed"


def test_staff_may_keep_the_old_appointment(confirm):
    _, _, status_changes = confirm
    client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"cancelOld": False})
    assert ("APT-2001", "cancelled") not in status_changes


def test_without_a_choice_staff_must_pick_the_slot(confirm):
    staff, _, _ = confirm
    staff.offers_by_call[CALL_ID] = offer(chosen_index=None, state="manual")
    assert client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={}).status_code == 422
    assert client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={"slotIndex": 2}).status_code == 200


def test_a_settled_request_cannot_be_confirmed_again(confirm):
    staff, booked_calls, _ = confirm
    staff.offers_by_call[CALL_ID] = offer(state="confirmed")
    assert client.post(f"/api/voice/booking-offers/{CALL_ID}/confirm", json={}).status_code == 409 and booked_calls == []


def test_close_when_staff_called_by_hand(confirm):
    staff, booked_calls, _ = confirm
    r = client.post(f"/api/voice/booking-offers/{CALL_ID}/close")
    assert r.status_code == 204 and staff.offers_by_call[CALL_ID]["state"] == "closed" and booked_calls == []
    assert client.post(f"/api/voice/booking-offers/{CALL_ID}/close").status_code == 409
