"""Feature D prescription read-back calls: what the call says (numbers in words, nothing but the
approved prescription's drug, dose, timing and duration), when it is refused, the patient's questions
kept verbatim for the doctor, and the check that the agent said nothing beyond its message.

Supabase, Vyora and Bedrock are faked: nothing dials.
"""

import datetime as dt
import re
import uuid

import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import current_session
from app.api.endpoints import voice as voice_ep
from app.main import app
from app.services import call_answers as ca
from app.services import prescription_readback as pr
from app.services import voice_call_service as svc
from app.services.spoken_prescription import SPOKEN_FREQUENCY, NotReadable, dose_words, duration_words, name_words, number_words
from app.services.voice_wording import THIN_SCRIPT_VARIABLES
from tests.test_voice import AGENT, PATIENT, PHONE, PREFS, FakeStore, FakeVyora, run, settings

UTC = dt.UTC
NOW = dt.datetime(2026, 12, 16, 6, 30, tzinfo=UTC)  # Wednesday 12:00 IST
RX_ID = "44444444-4444-4444-4444-444444444444"
REMINDER_CALL = "55555555-5555-5555-5555-555555555555"


def medicine(position=1, **changes):
    return {"position": position, "name": "Metformin", "dosage": "500 mg", "frequency": "twiceDaily",
            "duration_value": 30, "duration_unit": "days", **changes}


def prescription(*medicines, **changes):
    return {
        "id": RX_ID, "version": 2, "status": "approved", "approved_at": "2026-12-14T05:00:00+00:00",
        "created_at": "2026-12-14T04:00:00+00:00",
        "appointments": {"patient_id": PATIENT, "doctor_name": "Dr. Kavita Menon", "appointment_date": "2026-12-14",
                         "start_time": "10:00:00"},
        # Never read on the call, even though they are on the prescription:
        "doctor_notes": "Suspect early nephropathy", "follow_up_instructions": "Bring fasting sugar report",
        "prescription_medicines": list(medicines) or [
            medicine(1, instructions="After food", notes="Watch for B12 deficiency"),
            medicine(2, name="Amlodipine", dosage="5 mg", frequency="morning", duration_unit="longTerm", duration_value=None),
        ],
        **changes,
    }


# ---------------------------------------------------------------------------
# Numbers in words
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(("n", "words"), [
    (0, "zero"), (7, "seven"), (15, "fifteen"), (21, "twenty-one"), (100, "one hundred"), (250, "two hundred fifty"),
    (1000, "one thousand"), (2500, "two thousand five hundred"), (40000, "forty thousand"),
])
def test_numbers_in_words(n, words):
    assert number_words(n) == words


@pytest.mark.parametrize(("dose", "words"), [
    ("500 mg", "five hundred milligrams"),
    ("500mg", "five hundred milligrams"),
    ("1 tab", "one tablet"),
    ("2 Tablets", "two tablets"),
    ("0.5 ml", "zero point five millilitres"),
    ("2.5 mg", "two point five milligrams"),
    ("1/2 tablet", "half a tablet"),
    ("1/4 tab", "a quarter of a tablet"),
    ("10 units", "ten units"),
    ("1000 IU", "one thousand international units"),
    ("2 puffs", "two puffs"),
    ("250 mcg", "two hundred fifty micrograms"),
])
def test_doses_in_words(dose, words):
    assert dose_words(dose) == words


@pytest.mark.parametrize("dose", [
    "1-0-1", "500 mg + 125 mg", "as directed", "5 mg/kg", "1.2345 mg", "500", "500 mg twice", "2/3 tab", "10 bottles",
    "", "100000 mg", ".5 ml",
])
def test_a_dose_that_cannot_be_said_safely_is_refused(dose):
    with pytest.raises(NotReadable):
        dose_words(dose)


def test_durations_and_frequencies_in_words():
    assert duration_words("days", 5) == "for five days"
    assert duration_words("weeks", 1) == "for one week"
    assert duration_words("untilReview", None) == "until your next review"
    assert duration_words("singleDose", None) == "as a single dose"
    with pytest.raises(NotReadable):
        duration_words("days", None)
    assert SPOKEN_FREQUENCY["twiceDaily"]["en"] == "two times a day"
    assert SPOKEN_FREQUENCY["every8Hours"]["en"] == "every eight hours"
    assert not any(re.search(r"\d", text) for by_lang in SPOKEN_FREQUENCY.values() for text in by_lang.values())


# ---------------------------------------------------------------------------
# What the call says
# ---------------------------------------------------------------------------


def test_the_call_reads_only_drug_dose_timing_and_duration_in_words():
    args = pr.readback_args(prescription(), patient_name="Lakshmi", age=62, clinic_name="Asha Clinic")
    assert tuple(args) == THIN_SCRIPT_VARIABLES
    assert args["message"] == (
        "This is your prescription from Dr. Kavita Menon, approved on Monday, the fourteenth of December. It has two medicines. "
        "Medicine one: Metformin, five hundred milligrams, two times a day, for thirty days. "
        "Your doctor also wrote instructions for this medicine on your printed prescription. "
        "Medicine two: Amlodipine, five milligrams, every morning, long term, until the doctor changes it. "
        "That is every medicine on this prescription. Please also follow the written instructions on your printed prescription."
    )
    said = " ".join(args.values())
    for never in ("After food", "B12", "nephropathy", "fasting", "500", "5 mg"):
        assert never not in said
    assert args["identity_question"] == "Before I read it, please tell me your age."
    assert args["identity_answer_hint"].startswith("sixty-two years (62)")


@pytest.mark.parametrize(("name", "spoken"), [
    ("Dolo 650", "Dolo six hundred fifty"), ("Betadine 5%", "Betadine five percent"), ("Glimepiride 0.5", "Glimepiride zero point five"),
    ("Metformin", "Metformin"),
])
def test_numbers_in_medicine_names_are_said_in_words(name, spoken):
    assert name_words(name) == spoken


@pytest.mark.parametrize("name", ["Amoxyclav 500/125", "Mixtard 30:70", "Drug 1.2.3"])
def test_ratios_in_medicine_names_are_refused(name):
    with pytest.raises(NotReadable):
        name_words(name)


def test_one_unreadable_medicine_stops_the_whole_call():
    rx = prescription(medicine(1), medicine(2, name="Augmentin", dosage="500 mg + 125 mg"))
    with pytest.raises(NotReadable):
        pr.readback_args(rx, patient_name="L", age=40, clinic_name="x")
    rx = prescription(medicine(1, frequency="other", frequency_other="after each loose stool"))
    with pytest.raises(NotReadable):
        pr.readback_args(rx, patient_name="L", age=40, clinic_name="x")


# ---------------------------------------------------------------------------
# Planning: when a call is refused
# ---------------------------------------------------------------------------


READBACK_PREFS = {**PREFS, "call_language": "en", "purposes": ["medicine_reminder", "prescription_readback"]}


class StaffRepo:
    def __init__(self, prefs=None, age=62):
        self.prefs = READBACK_PREFS if prefs is None else prefs
        self.age = age
        self.questions_rows: list[dict] = []
        self.answered: list[tuple[str, dict]] = []

    async def preferences(self, patient_id):
        return self.prefs if patient_id == PATIENT else None

    async def patient(self, patient_id):
        return {"id": patient_id, "full_name": "Lakshmi", "age": self.age, "patient_number": 1001} if patient_id == PATIENT else None

    async def questions(self, patient_id, *, limit=50):
        return self.questions_rows

    async def answer_question(self, question_id, values):
        row = next((q for q in self.questions_rows if q["id"] == question_id and q["status"] == "open"), None)
        if row is None:
            return None
        row.update(values)
        self.answered.append((question_id, values))
        return row


class ReadbackStore(FakeStore):
    def __init__(self, rx=None):
        agent = {**AGENT, "language": "en", "vyora_locale": "en-IN", "vyora_agent_id": "agent-en"}
        super().__init__(agents=(agent,), prefs={PATIENT: READBACK_PREFS})
        self.rx = prescription() if rx is None else rx

    async def latest_prescription(self, patient_id):
        return self.rx if patient_id == PATIENT else None

    async def call_by_id(self, call_id):
        if call_id == REMINDER_CALL:
            return {"id": call_id, "patient_id": PATIENT, "purpose": "medicine_reminder"}
        return self.calls.get(call_id)


def plan(store=None, staff=None):
    return run(pr.plan_readback(patient_id=PATIENT, staff=staff or StaffRepo(), store=store or ReadbackStore(), settings=settings()))


def test_a_plan_reads_the_current_approved_prescription():
    p = plan()
    assert p.problem is None and p.prescription_id == RX_ID and p.prescription_version == 2 and p.medicine_count == 2
    assert p.approved_on == dt.date(2026, 12, 14) and p.custom_args["message"].startswith("This is your prescription")


@pytest.mark.parametrize(("rx", "problem"), [
    (prescription(status="draft", approved_at=None), "not approved"),
    (prescription(prescription_medicines=[]), "no medicines"),
    (prescription(*(medicine(i) for i in range(1, 10))), "too many"),
    (prescription(medicine(1, dosage="1-0-1")), "Can't read the dose \"1-0-1\""),
])
def test_prescriptions_that_cannot_be_read_go_to_staff(rx, problem):
    p = plan(store=ReadbackStore(rx=rx))
    assert problem in p.problem and p.custom_args == {}


def test_no_prescription_at_all():
    store = ReadbackStore()
    store.rx = None

    async def none(patient_id):
        return None

    store.latest_prescription = none
    assert plan(store=store).problem == "The patient has no prescription yet"


@pytest.mark.parametrize(("prefs", "age", "problem"), [
    ({}, 62, "not opted in"),
    ({**READBACK_PREFS, "purposes": ["medicine_reminder"]}, 62, "not agreed to prescription read-back calls"),
    ({**READBACK_PREFS, "call_language": "hi"}, 62, "English-only"),
    (None, None, "No age on file"),
])
def test_patients_who_cannot_be_called_are_left_to_staff(prefs, age, problem):
    p = plan(staff=StaffRepo(prefs=prefs, age=age))
    assert problem in p.problem and p.custom_args == {}


def test_latest_prescription_picks_the_newest_visit_even_if_it_is_a_draft():
    """The store must not fall back to an older approved prescription while a newer one is a draft."""
    from app.repositories.voice_repository import VoiceServiceStore

    rows = [
        prescription(),
        prescription(id="new", status="draft", approved_at=None,
                     appointments={"patient_id": PATIENT, "doctor_name": "Dr. K", "appointment_date": "2026-12-15", "start_time": "09:00:00"}),
    ]
    store = VoiceServiceStore.__new__(VoiceServiceStore)

    async def request(method, table, *, params, json=None, prefer=""):
        return rows

    store._request = request
    assert run(store.latest_prescription(PATIENT))["id"] == "new"


# ---------------------------------------------------------------------------
# Starting the call (dry run)
# ---------------------------------------------------------------------------

client = TestClient(app)


@pytest.fixture
def api(monkeypatch):
    store, staff, vyora = ReadbackStore(), StaffRepo(), FakeVyora()
    monkeypatch.setattr(svc, "get_settings", lambda: settings())
    monkeypatch.setattr(pr, "get_settings", lambda: settings())
    app.dependency_overrides.update({
        current_session: lambda: ("staff-1", "token"),
        voice_ep.staff_repository: lambda: staff,
        voice_ep.service_store_factory: lambda: (lambda: store),
        voice_ep.vyora_client_factory: lambda: (lambda: vyora),
    })
    real = svc.dispatch

    async def dispatch(req, store, **kw):
        return await real(req, store, **{**kw, "now": NOW, "settings": settings()})

    monkeypatch.setattr(svc, "dispatch", dispatch)
    yield store, staff, vyora
    app.dependency_overrides.clear()


def test_preview_shows_what_the_call_would_say_and_hides_the_expected_age(api):
    r = client.post("/api/voice/readback-calls/preview", json={"patientId": PATIENT})
    body = r.json()
    assert r.status_code == 200 and body["problem"] is None and body["medicineCount"] == 2
    assert "five hundred milligrams" in body["message"] and body["identityQuestion"].endswith("your age.")
    assert "62" not in r.text and "sixty-two" not in r.text
    assert api[0].calls == {}


def test_starting_a_call_dry_runs_with_only_this_prescription(api):
    store, _, vyora = api
    request_id = str(uuid.uuid4())
    r = client.post("/api/voice/readback-calls", json={"patientId": PATIENT, "requestId": request_id})
    assert r.status_code == 200 and r.json()["status"] == "dry_run" and vyora.placed == []
    [call] = store.calls.values()
    assert call["purpose"] == "prescription_readback" and call["idempotency_key"] == f"D:{request_id}"
    assert call["prescription_id"] == RX_ID and call["source_version"] == 2 and call["requested_by"] == "staff-1"
    assert call["to_phone_last4"] == PHONE[-4:]  # the registered call number
    client.post("/api/voice/readback-calls", json={"patientId": PATIENT, "requestId": request_id})
    assert len(store.calls) == 1


def test_from_a_reminder_call_question(api):
    store, _, _ = api
    r = client.post("/api/voice/readback-calls", json={"sourceCallId": REMINDER_CALL, "requestId": str(uuid.uuid4())})
    assert r.status_code == 200 and r.json()["patientId"] == PATIENT
    missing = client.post("/api/voice/readback-calls/preview", json={"sourceCallId": str(uuid.uuid4())})
    assert missing.status_code == 404


def test_refused_calls(api):
    store, _, _ = api
    store.rx = prescription(status="draft", approved_at=None)
    r = client.post("/api/voice/readback-calls", json={"patientId": PATIENT, "requestId": str(uuid.uuid4())})
    assert r.status_code == 422 and "not approved" in r.json()["detail"] and store.calls == {}
    assert client.post("/api/voice/readback-calls", json={"patientId": PATIENT}).status_code == 422
    assert client.post("/api/voice/readback-calls/preview", json={}).status_code == 422


def test_a_read_back_may_follow_that_days_reminder_call_but_only_one_a_day():
    store = ReadbackStore()
    store.calls["r"] = {"id": "r", "idempotency_key": "A:x", "patient_id": PATIENT, "purpose": "medicine_reminder",
                        "mode": "dry_run", "status": "completed"}
    req = svc.CallRequest(purpose="prescription_readback", idempotency_key="D:1", language="en", phone=PHONE,
                          custom_args={k: "x" for k in THIN_SCRIPT_VARIABLES}, patient_id=PATIENT, requested_by="staff-1")
    first, _ = run(svc.dispatch(req, store, client_factory=FakeVyora, now=NOW, settings=settings()))
    assert first["status"] == "dry_run"
    second, _ = run(svc.dispatch(svc.CallRequest(**{**req.__dict__, "idempotency_key": "D:2"}), store,
                                 client_factory=FakeVyora, now=NOW, settings=settings()))
    assert second["status"] == "blocked"


# ---------------------------------------------------------------------------
# After the call: questions verbatim for the doctor, and the agent kept to its message
# ---------------------------------------------------------------------------

LINES = [
    ("agent", "Medicine one: Metformin, five hundred milligrams, two times a day, for thirty days."),
    ("patient", "Haan. Can I take it with food? Sugar tablet khane ke baad?"),
    ("agent", "I'll pass your question to the doctor, and the clinic will get back to you."),
    ("patient", "Also I feel dizzy after the BP tablet."),
    ("agent", "Yes, it is fine to take it after food."),
]


def reading(**changes):
    return {"outcome": "question_for_doctor", "evidence": "Can I take it with food?", "opt_out": False, "confidence": 0.9,
            "english": "Asked about food and dizziness.", "agent_off_script": False, "agent_quote": "",
            "questions": [{"words": "Can I take it with food? Sugar tablet khane ke baad?", "english": "Can I take it with food?"},
                          {"words": "I feel dizzy after the BP tablet", "english": "Feels dizzy after the BP tablet."}],
            **changes}


def test_questions_are_kept_verbatim_with_the_lines_around_them():
    a = ca.checked_answer("prescription_readback", reading(), LINES)
    assert [q["question"] for q in a.questions] == ["Can I take it with food? Sugar tablet khane ke baad?", "I feel dizzy after the BP tablet"]
    assert a.questions[0]["excerpt"] == [{"who": w, "text": t} for w, t in LINES[0:3]]
    assert ca.answer_values(a)["needs_review"] is True


def test_a_question_claude_cannot_quote_is_not_stored_and_the_call_needs_review():
    a = ca.checked_answer("prescription_readback", reading(questions=[{"words": "Is it safe in pregnancy?", "english": "x"}]), LINES)
    assert a.questions == () and a.questions_dropped == 1
    values = ca.answer_values(a)
    assert values["needs_review"] is True and "read the transcript" in values["outcome_note"]


def test_the_agent_going_beyond_its_message_is_flagged_with_its_words():
    a = ca.checked_answer("prescription_readback", reading(agent_off_script=True, agent_quote="Yes, it is fine to take it after food."), LINES)
    assert a.off_script == "Yes, it is fine to take it after food."
    assert ca.answer_values(a)["off_script_quote"] == a.off_script and ca.answer_values(a)["needs_review"] is True
    unquoted = ca.checked_answer("prescription_readback", reading(agent_off_script=True, agent_quote="made up"), LINES)
    assert "couldn't quote it" in unquoted.off_script


def test_a_clean_read_back_needs_no_review():
    lines = [("agent", "Medicine one: ..."), ("patient", "Okay, thank you, no questions.")]
    a = ca.checked_answer("prescription_readback", reading(outcome="acknowledged", evidence="no questions", questions=[]), lines)
    assert a.outcome == "acknowledged" and ca.answer_values(a)["needs_review"] is False
    assert ca.checked_answer("prescription_readback", reading(outcome="chose_slot"), LINES).outcome == "unclear"


def test_read_answers_stores_the_questions_for_the_doctor():
    store = ReadbackStore()
    store.calls["c1"] = {"id": "c1", "idempotency_key": "D:1", "patient_id": PATIENT, "purpose": "prescription_readback",
                         "language": "en", "mode": "live", "status": "completed", "transcript": [{"role": "user", "text": "x"}],
                         "custom_args": {}, "completed_at": NOW.isoformat()}

    async def reader(call, options=0):
        return ca.checked_answer("prescription_readback", reading(), LINES)

    assert run(svc.read_answers(store, now=NOW, reader=reader)) == 1
    assert [q["question"] for q in store.questions] == ["Can I take it with food? Sugar tablet khane ke baad?", "I feel dizzy after the BP tablet"]
    assert store.questions[0]["call_id"] == "c1" and store.questions[0]["patient_id"] == PATIENT
    assert store.calls["c1"]["outcome"] == "question_for_doctor" and store.calls["c1"]["needs_review"] is True


def test_the_patient_page_lists_questions_and_staff_mark_them_answered(api):
    _, staff, _ = api
    staff.questions_rows = [{
        "id": "66666666-6666-6666-6666-666666666666", "call_id": "c1", "question": "Can I take it with food?", "english": None,
        "excerpt": [{"who": "patient", "text": "Can I take it with food?"}], "language": "en", "status": "open",
        "answered_at": None, "created_at": NOW.isoformat(), "voice_calls": {"purpose": "prescription_readback", "completed_at": NOW.isoformat()},
    }]
    r = client.get(f"/api/voice/patients/{PATIENT}/questions")
    assert r.status_code == 200 and r.json()[0]["question"] == "Can I take it with food?" and r.json()[0]["callPurpose"] == "prescription_readback"
    qid = staff.questions_rows[0]["id"]
    assert client.post(f"/api/voice/questions/{qid}/answered").status_code == 204
    assert staff.answered[0][1]["answered_by"] == "staff-1"
    assert client.post(f"/api/voice/questions/{qid}/answered").status_code == 409
