"""Feature B follow-up calls: when they are planned, what they say, and reading the answer.

Same fakes as test_voice.py (in-memory Supabase, a fake Vyora that records every dial, no Bedrock):
nothing dials and no model is called.
"""

import datetime as dt
import logging

import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import current_session
from app.api.endpoints import voice as voice_ep
from app.main import app
from app.services import call_answers as ca
from app.services import follow_up_reminders as fu
from app.services import voice_call_service as svc
from app.services.voice_wording import THIN_SCRIPT_VARIABLES
from tests.test_medicine_reminders import RX_ID, prescription_row
from tests.test_voice import AGENT, PATIENT, PHONE, PREFS, FakeStore, FakeVyora, run, settings

UTC = dt.UTC
TODAY = dt.date(2026, 12, 17)  # a Thursday
APPT = "44444444-4444-4444-4444-444444444444"
OLD_APPT = "55555555-5555-5555-5555-555555555555"
FU_RX = "66666666-6666-6666-6666-666666666666"


def at(hour: int, minute: int = 0, day: dt.date = TODAY) -> dt.datetime:
    return dt.datetime.combine(day, dt.time(hour, minute), tzinfo=fu.IST).astimezone(UTC)


def appointment(day: dt.date = TODAY + dt.timedelta(days=1), start="10:30:00", status="followUp", appt_id=APPT) -> dict:
    return {"id": appt_id, "patient_id": PATIENT, "appointment_date": day.isoformat(), "start_time": start,
            "doctor_name": "Dr. Meera Rao", "status": status}


def follow_up_rx(follow_up: dt.date | None = TODAY + dt.timedelta(days=3), instructions="Come fasting. Bring your sugar report.",
                 translations=(), approved=dt.datetime(2026, 12, 10, 5, 0, tzinfo=UTC), rx_id=FU_RX, version=1) -> dict:
    return {"id": rx_id, "version": version, "approved_at": approved.isoformat(),
            "follow_up_date": follow_up.isoformat() if follow_up else None, "follow_up_instructions": instructions,
            "appointments": {"id": OLD_APPT, "patient_id": PATIENT, "doctor_name": "Dr. Meera Rao"},
            "prescription_translations": list(translations)}


class FollowUpStore(FakeStore):
    def __init__(self, language="en", appointments=(), prescriptions=(), preferred="10:00:00", **kw):
        agent = {**AGENT, "language": language, "vyora_locale": f"{language}-IN", "vyora_agent_id": f"agent-{language}"}
        prefs = {**PREFS, "call_language": language}
        super().__init__(agents=(agent,), prefs={PATIENT: prefs}, **kw)
        self.follow_up_prefs = [{"patient_id": PATIENT, "call_phone": PHONE, "call_language": language,
                                 "preferred_time": preferred, "patients": {"full_name": "Lakshmi"}}]
        self.appointments = list(appointments)
        self.follow_up_rx = list(prescriptions)


def plan(store, now, **changes):
    return run(fu.plan_follow_up_reminders(store, now, settings=settings(**changes)))


# ---------------------------------------------------------------------------
# Dates and times in words
# ---------------------------------------------------------------------------


def test_english_dates_and_times_in_words():
    assert fu.when_words(dt.date(2026, 12, 18), dt.time(10, 30), "en") == "Friday, the eighteenth of December, at ten thirty in the morning"
    assert fu.time_words(dt.time(14, 5), "en") == "at two oh five in the afternoon"
    assert fu.time_words(dt.time(12, 0), "en") == "at twelve noon"
    assert fu.time_words(dt.time(17, 45), "en") == "at five forty-five in the evening"
    assert fu.date_words(dt.date(2027, 1, 1), "en") == "Friday, the first of January"


def test_indian_language_times_say_quarter_hours():
    assert fu.when_words(dt.date(2026, 12, 18), dt.time(10, 30), "hi") == "शुक्रवार, अठारह दिसंबर को सुबह साढ़े दस बजे"
    assert fu.time_words(dt.time(13, 30), "hi") == "दोपहर डेढ़ बजे"
    assert fu.time_words(dt.time(14, 30), "hi") == "दोपहर ढाई बजे"
    assert fu.time_words(dt.time(11, 45), "hi") == "सुबह पौने बारह बजे"
    assert fu.time_words(dt.time(12, 45), "hi") == "दोपहर पौने एक बजे"
    assert fu.time_words(dt.time(9, 15), "hi") == "सुबह सवा नौ बजे"
    assert fu.when_words(dt.date(2026, 12, 18), dt.time(10, 0), "kn") == "ಶುಕ್ರವಾರ, ಡಿಸೆಂಬರ್ ಹದಿನೆಂಟನೇ ತಾರೀಖು, ಬೆಳಿಗ್ಗೆ ಹತ್ತು ಗಂಟೆಗೆ"
    assert fu.when_words(dt.date(2026, 12, 18), dt.time(16, 30), "ta") == (
        "வெள்ளிக்கிழமை, டிசம்பர் பதினெட்டாம் தேதி, மாலை நான்கு மணி முப்பது நிமிடத்திற்கு"
    )
    for language in ("hi", "kn", "ta", "bn", "mr", "te", "ml"):
        with pytest.raises(fu.NotSayable):
            fu.time_words(dt.time(10, 10), language)


def test_bengali_marathi_telugu_dates_and_times():
    friday = dt.date(2026, 12, 18)
    assert fu.when_words(friday, dt.time(10, 30), "bn") == "শুক্রবার, আঠারোই ডিসেম্বর, সকাল সাড়ে দশটায়"
    assert fu.time_words(dt.time(13, 30), "bn") == "দুপুর দেড়টায়"
    assert fu.time_words(dt.time(14, 30), "bn") == "দুপুর আড়াইটায়"
    assert fu.time_words(dt.time(9, 15), "bn") == "সকাল সোয়া নটায়"
    assert fu.time_words(dt.time(11, 45), "bn") == "সকাল পৌনে বারোটায়"
    assert fu.time_words(dt.time(16, 0), "bn") == "বিকেল চারটেয়"
    assert fu.time_words(dt.time(18, 30), "bn") == "সন্ধ্যা সাড়ে ছটায়"
    assert fu.date_words(dt.date(2027, 1, 1), "bn") == "শুক্রবার, পয়লা জানুয়ারি"

    assert fu.when_words(friday, dt.time(10, 30), "mr") == "शुक्रवार, अठरा डिसेंबर रोजी सकाळी साडेदहा वाजता"
    assert fu.time_words(dt.time(13, 30), "mr") == "दुपारी दीड वाजता"
    assert fu.time_words(dt.time(14, 30), "mr") == "दुपारी अडीच वाजता"
    assert fu.time_words(dt.time(9, 15), "mr") == "सकाळी सव्वानऊ वाजता"
    assert fu.time_words(dt.time(12, 45), "mr") == "दुपारी पावणेएक वाजता"
    assert fu.time_words(dt.time(17, 0), "mr") == "संध्याकाळी पाच वाजता"

    assert fu.when_words(friday, dt.time(10, 0), "te") == "శుక్రవారం, డిసెంబర్ పద్దెనిమిదవ తేదీ, ఉదయం పది గంటలకు"
    assert fu.time_words(dt.time(13, 0), "te") == "మధ్యాహ్నం ఒంటి గంటకు"
    assert fu.time_words(dt.time(13, 30), "te") == "మధ్యాహ్నం ఒంటి గంట ముప్పై నిమిషాలకు"
    assert fu.time_words(dt.time(16, 45), "te") == "సాయంత్రం నాలుగు గంటల నలభై ఐదు నిమిషాలకు"


def test_bengali_marathi_telugu_follow_up_calls():
    for language, marker in (("bn", "ফলো-আপ ভিজিট"), ("mr", "फॉलो-अप भेट"), ("te", "ఫాలో-అప్ విజిట్")):
        [req] = plan(FollowUpStore(language, appointments=[appointment()]), at(10))
        assert req.source_problem is None and marker in req.custom_args["message"], language
        assert "Dr. Meera Rao" in req.custom_args["message"] and tuple(req.custom_args) == THIN_SCRIPT_VARIABLES


def test_malayalam_dates_and_times():
    friday = dt.date(2026, 12, 18)
    assert fu.when_words(friday, dt.time(10, 0), "ml") == "വെള്ളിയാഴ്ച, ഡിസംബർ പതിനെട്ടാം തീയതി, രാവിലെ പത്ത് മണിക്ക്"
    assert fu.time_words(dt.time(13, 0), "ml") == "ഉച്ചയ്ക്ക് ഒരു മണിക്ക്"
    assert fu.time_words(dt.time(16, 30), "ml") == "വൈകുന്നേരം നാല് മണി മുപ്പത് മിനിറ്റിന്"
    assert fu.time_words(dt.time(20, 15), "ml") == "രാത്രി എട്ട് മണി പതിനഞ്ച് മിനിറ്റിന്"
    assert fu.date_words(dt.date(2027, 1, 1), "ml") == "വെള്ളിയാഴ്ച, ജനുവരി ഒന്നാം തീയതി"


def test_malayalam_follow_up_call():
    [req] = plan(FollowUpStore("ml", appointments=[appointment()]), at(10))
    assert req.source_problem is None and "ഫോളോ-അപ്പ് സന്ദർശനം" in req.custom_args["message"]
    assert "Dr. Meera Rao" in req.custom_args["message"] and tuple(req.custom_args) == THIN_SCRIPT_VARIABLES


def test_every_day_of_the_month_has_words():
    for language in ("en", "hi", "kn", "ta", "bn", "mr", "te", "ml"):
        for n in range(1, 32):
            assert fu.date_words(dt.date(2026, 1, n), language)


# ---------------------------------------------------------------------------
# What the call says
# ---------------------------------------------------------------------------


def test_booked_call_says_date_time_doctor_and_instructions():
    [req] = plan(FollowUpStore(appointments=[appointment()], prescriptions=[follow_up_rx()]), at(10))
    assert req.purpose == "follow_up" and req.source_problem is None
    assert req.custom_args["message"] == (
        "Your follow-up visit with Dr. Meera Rao is on Friday, the eighteenth of December, at ten thirty in the morning. "
        "The doctor's instructions for this visit: Come fasting. Bring your sugar report."
    )
    assert req.custom_args["question"] == "Will you be able to come at that time?"
    assert tuple(req.custom_args) == THIN_SCRIPT_VARIABLES
    assert (req.appointment_id, req.follow_up_date, req.follow_up_time, req.doctor_name) == (
        APPT, "2026-12-18", "10:30", "Dr. Meera Rao")
    assert req.idempotency_key == f"B:appt:{APPT}:2026-12-18T10:30"


def test_long_or_untranslated_instructions_are_not_read_out():
    long = "Bring all reports. " * 20
    [req] = plan(FollowUpStore(appointments=[appointment()], prescriptions=[follow_up_rx(instructions=long)]), at(10))
    assert "written instructions for this visit on your prescription" in req.custom_args["message"] and "Bring all" not in req.custom_args["message"]

    [req] = plan(FollowUpStore("hi", appointments=[appointment()], prescriptions=[follow_up_rx()]), at(10))
    assert "निर्देश आपके पर्चे पर" in req.custom_args["message"] and "fasting" not in req.custom_args["message"]

    translated = follow_up_rx(translations=[{"language": "hi", "follow_up_instructions": "खाली पेट आएँ।"}])
    [req] = plan(FollowUpStore("hi", appointments=[appointment()], prescriptions=[translated]), at(10))
    assert req.custom_args["message"].endswith("इस मुलाक़ात के लिए डॉक्टर के निर्देश: खाली पेट आएँ।")


def test_no_instructions_means_nothing_about_them():
    [req] = plan(FollowUpStore(appointments=[appointment()], prescriptions=[follow_up_rx(instructions=None)]), at(10))
    assert "instructions" not in req.custom_args["message"]


def test_a_time_the_language_cannot_say_goes_to_staff():
    [req] = plan(FollowUpStore("ta", appointments=[appointment(start="10:10:00")]), at(10))
    assert "quarter hours" in req.source_problem and req.custom_args == {}


def test_language_without_follow_up_wording_goes_to_staff():
    [req] = plan(FollowUpStore("gu", appointments=[appointment()]), at(10))
    assert "No follow-up wording" in req.source_problem


# ---------------------------------------------------------------------------
# When calls are planned
# ---------------------------------------------------------------------------


def test_booked_follow_up_is_called_the_day_before_after_the_preferred_time():
    store = FollowUpStore(appointments=[appointment()], preferred="11:30:00")
    assert plan(store, at(11, 25)) == []
    assert len(plan(store, at(11, 30))) == 1
    assert plan(FollowUpStore(appointments=[appointment(day=TODAY + dt.timedelta(days=2))]), at(12)) == []
    assert plan(FollowUpStore(appointments=[appointment(day=TODAY)]), at(12)) == []


def test_no_preferred_time_means_ten_and_nothing_outside_calling_hours():
    store = FollowUpStore(appointments=[appointment()], preferred=None)
    assert plan(store, at(9, 55)) == [] and len(plan(store, at(10))) == 1
    assert plan(store, at(20, 45)) == []


def test_only_follow_up_appointments_are_reminded():
    for status in ("cancelled", "scheduled", "closed"):
        assert plan(FollowUpStore(appointments=[appointment(status=status)]), at(12)) == []


def test_a_moved_appointment_is_a_new_call():
    store = FollowUpStore(appointments=[appointment()])
    [first] = plan(store, at(12))
    store.appointments = [appointment(start="15:00:00")]
    [moved] = plan(store, at(12))
    assert first.idempotency_key != moved.idempotency_key and moved.follow_up_time == "15:00"


def test_unbooked_follow_up_date_is_called_three_days_before_saying_the_date_only():
    store = FollowUpStore(prescriptions=[follow_up_rx()])
    [req] = plan(store, at(12))
    assert req.custom_args["message"].startswith(
        "Dr. Meera Rao asked you to come back for a follow-up visit on Sunday, the twentieth of December. No time has been booked"
    )
    assert req.custom_args["question"] == "Will you be able to come on that day?"
    assert req.follow_up_time is None and req.appointment_id is None and req.source_version == 1
    assert req.idempotency_key == f"B:rx:{FU_RX}:v1:2026-12-20"
    assert plan(FollowUpStore(prescriptions=[follow_up_rx(follow_up=TODAY + dt.timedelta(days=4))]), at(12)) == []


def test_a_closer_follow_up_date_is_called_from_the_day_after_the_visit():
    approved_yesterday = dt.datetime.combine(TODAY - dt.timedelta(days=1), dt.time(6), tzinfo=UTC)
    near = follow_up_rx(follow_up=TODAY + dt.timedelta(days=1), approved=approved_yesterday)
    assert len(plan(FollowUpStore(prescriptions=[near]), at(12))) == 1
    approved_today = dt.datetime.combine(TODAY, dt.time(5), tzinfo=UTC)
    assert plan(FollowUpStore(prescriptions=[follow_up_rx(approved=approved_today)]), at(12)) == []


def test_unbooked_call_is_skipped_once_any_visit_is_booked():
    for status in ("scheduled", "followUp"):
        later = appointment(day=TODAY + dt.timedelta(days=5), status=status)
        assert plan(FollowUpStore(appointments=[later], prescriptions=[follow_up_rx()]), at(12)) == []
    cancelled = appointment(day=TODAY + dt.timedelta(days=3), status="cancelled")
    assert len(plan(FollowUpStore(appointments=[cancelled], prescriptions=[follow_up_rx()]), at(12))) == 1


def test_only_the_latest_approved_prescription_counts():
    older = follow_up_rx(rx_id="77777777-7777-7777-7777-777777777777", approved=dt.datetime(2026, 12, 1, tzinfo=UTC))
    newer_without_follow_up = follow_up_rx(follow_up=None, approved=dt.datetime(2026, 12, 12, tzinfo=UTC))
    assert plan(FollowUpStore(prescriptions=[older, newer_without_follow_up]), at(12)) == []


def test_one_retry_thirty_minutes_after_no_answer():
    store = FollowUpStore(appointments=[appointment()])
    [req] = plan(store, at(10))
    row, _ = run(svc.dispatch(req, store, client_factory=FakeVyora, now=at(10), settings=settings()))
    assert plan(store, at(10, 5)) == []  # planned once
    store.calls[row["id"]].update(status="no_answer", completed_at=at(10, 2).isoformat())
    assert plan(store, at(10, 30)) == []
    [retry] = plan(store, at(10, 35))
    assert retry.idempotency_key == f"{req.idempotency_key}:retry"
    run(svc.dispatch(retry, store, client_factory=FakeVyora, now=at(10, 35), settings=settings()))
    assert plan(store, at(11, 30)) == []


def test_dry_run_keeps_the_visit_on_the_call_and_never_dials():
    store, client = FollowUpStore(appointments=[appointment()]), FakeVyora()
    [req] = plan(store, at(10))
    row, created = run(svc.dispatch(req, store, client_factory=lambda: client, now=at(10), settings=settings()))
    assert created and row["status"] == "dry_run" and client.placed == []
    assert (row["appointment_id"], row["follow_up_date"], row["follow_up_time"], row["doctor_name"]) == (
        APPT, "2026-12-18", "10:30", "Dr. Meera Rao")


def test_unreviewed_wording_no_longer_blocks_follow_ups():
    store = FollowUpStore(appointments=[appointment()])
    store.agents = {k: {**a, "wording_reviewed": False} for k, a in store.agents.items()}
    [req] = plan(store, at(10))
    row, _ = run(svc.dispatch(req, store, client_factory=FakeVyora, now=at(10), settings=settings()))
    assert row["status"] != "blocked", row.get("blocked_reason")


def test_follow_up_wins_over_the_medicine_reminder_that_day(monkeypatch):
    approved = dt.datetime.combine(TODAY - dt.timedelta(days=1), dt.time(5), tzinfo=UTC)
    store = FollowUpStore("ta", appointments=[appointment()])
    store.patients = store.follow_up_prefs
    store.rx_rows = [{**prescription_row(), "approved_at": approved.isoformat()}]

    async def reminder_patients():
        return store.follow_up_prefs

    async def approved_prescriptions(ids):
        return store.rx_rows

    store.reminder_patients, store.approved_prescriptions = reminder_patients, approved_prescriptions
    monkeypatch.setattr(svc, "get_settings", lambda: settings())
    monkeypatch.setattr(fu, "get_settings", lambda: settings())
    from app.services import medicine_reminders as mr

    monkeypatch.setattr(mr, "get_settings", lambda: settings())
    summary = run(svc.tick(store, client_factory=FakeVyora, now=at(10)))
    assert summary["dispatched"] == 2 and summary["errors"] == 0
    by_purpose = {c["purpose"]: c for c in store.calls.values()}
    assert by_purpose["follow_up"]["status"] == "dry_run"
    assert by_purpose["medicine_reminder"]["status"] == "blocked"
    assert "follow-up call today" in by_purpose["medicine_reminder"]["blocked_reason"]
    assert RX_ID in by_purpose["medicine_reminder"]["idempotency_key"]


# ---------------------------------------------------------------------------
# Reading the answer from the transcript (Claude, unverified)
# ---------------------------------------------------------------------------

TRANSCRIPT = [{"bot": "Will you be able to come at that time?"}, {"user": "Haan, main kal aaunga."},
              {"bot": "Thank you."}, {"user": "Aur please mujhe dobara call mat karna."}]
LINES = ca.transcript_lines(TRANSCRIPT)


def answer(**data):
    base = {"outcome": "confirmed", "evidence": "main kal aaunga", "opt_out": False, "confidence": 0.9,
            "english": "They will come tomorrow."}
    return ca.checked_answer("follow_up", {**base, **data}, LINES)


def test_transcript_shapes():
    assert LINES[1] == ("patient", "Haan, main kal aaunga.") and LINES[0][0] == "agent"
    assert ca.transcript_lines([{"role": "user", "content": "yes"}, {"role": "assistant", "content": "ok"}]) == [
        ("patient", "yes"), ("agent", "ok")]
    assert ca.transcript_lines("Agent: hello\nUser: yes I will come") == [("agent", "hello"), ("patient", "yes I will come")]
    assert ca.transcript_lines(None) == []


def test_a_quoted_confident_answer_is_kept_but_unverified():
    a = answer()
    assert (a.outcome, a.confidence, a.evidence, a.opt_out) == ("confirmed", 0.9, "main kal aaunga", False)
    values = ca.answer_values(a)
    assert values["outcome_source"] == "claude" and values["needs_review"] is False


def test_a_quote_not_in_the_patients_words_is_dropped():
    a = answer(evidence="I will definitely come")
    assert a.outcome == "unclear" and a.evidence is None and "dropped" in a.note
    assert answer(evidence="Will you be able to come").outcome == "unclear"  # the agent's words, not the patient's


def test_low_confidence_is_unclear_and_middling_needs_review():
    assert answer(confidence=0.3).outcome == "unclear"
    assert answer(confidence=None).outcome == "unclear"
    mid = answer(confidence=0.5)
    assert mid.outcome == "confirmed" and ca.answer_values(mid)["needs_review"] is True


def test_an_outcome_from_another_purpose_is_unclear():
    assert answer(outcome="acknowledged").outcome == "unclear"
    assert ca.answer_values(answer(outcome="wants_reschedule", evidence="main kal aaunga"))["needs_review"] is True


def test_opt_out_needs_the_patients_own_words():
    stop = answer(opt_out=True, evidence="mujhe dobara call mat karna")
    assert stop.opt_out and stop.outcome == "opt_out"
    assert not answer(opt_out=True, evidence="please never call").opt_out


def completed_call(store, transcript=TRANSCRIPT) -> dict:
    store.calls["c1"] = {"id": "c1", "idempotency_key": "B:x", "patient_id": PATIENT, "purpose": "follow_up", "language": "hi",
                         "mode": "live", "status": "completed", "custom_args": {"message": "m", "question": "q"},
                         "transcript": transcript, "outcome": None, "outcome_source": None, "created_at": at(10).isoformat()}
    return store.calls["c1"]


def test_read_answers_stores_the_reading_and_opts_out_at_once():
    store = FollowUpStore("hi")
    completed_call(store)

    async def reader(call):
        return answer(opt_out=True, evidence="mujhe dobara call mat karna")

    assert run(svc.read_answers(store, now=at(11), reader=reader)) == 1
    call = store.calls["c1"]
    assert call["outcome"] == "opt_out" and call["outcome_source"] == "claude" and call["needs_review"] is True
    assert store.opt_outs == [(PATIENT, "patient_on_call")]
    assert run(svc.read_answers(store, now=at(11), reader=reader)) == 0  # read once


def test_assistant_unavailable_leaves_calls_for_the_next_tick():
    store = FollowUpStore("hi")
    completed_call(store)

    async def reader(call):
        return None

    assert run(svc.read_answers(store, now=at(11), reader=reader)) == 0 and store.calls["c1"]["outcome"] is None


def test_a_completed_call_without_vyora_fields_waits_for_reading():
    store, client = FollowUpStore("hi"), FakeVyora()
    store.calls["c2"] = {"id": "c2", "idempotency_key": "B:y", "patient_id": PATIENT, "purpose": "follow_up", "mode": "live",
                         "status": "registered", "vyora_call_id": "vy-9"}
    payload = {"call_id": "vy-9", "status": "completed", "duration_seconds": 50, "transcript": TRANSCRIPT, "analysis": {"summary": "s"}}
    assert run(svc.apply_result(store.calls["c2"], payload, store, now=at(11)))
    call = store.calls["c2"]
    assert call["outcome"] is None and call["outcome_source"] is None and call["needs_review"] is True
    assert client.placed == []


def test_the_reading_prompt_keeps_the_transcript_as_data(monkeypatch, caplog):
    captured = {}

    class Block:
        type = "tool_use"
        input = {"outcome": "confirmed", "evidence": "main kal aaunga", "opt_out": False, "confidence": 0.95, "english": "Will come."}

    class Messages:
        async def create(self, **kwargs):
            captured.update(kwargs)
            return type("R", (), {"content": [Block()]})()

    class Client:
        messages = Messages()

    import app.core.bedrock as bedrock_module

    monkeypatch.setattr(bedrock_module, "bedrock", lambda: Client())
    call = {"id": "c3", "purpose": "follow_up", "language": "hi", "custom_args": {"message": "m", "question": "q"},
            "transcript": TRANSCRIPT}
    with caplog.at_level(logging.WARNING):
        a = run(ca.read_answer(call))
    assert a.outcome == "confirmed"
    assert captured["tool_choice"] == {"type": "tool", "name": "record_answer"}
    assert "<transcript>" in captured["messages"][0]["content"] and "Patient: Haan, main kal aaunga." in captured["messages"][0]["content"]
    assert captured["tools"][0]["input_schema"]["properties"]["outcome"]["enum"] == list(ca.CHOICES["follow_up"])


# ---------------------------------------------------------------------------
# Staff: the follow-up list and checking an outcome
# ---------------------------------------------------------------------------

client = TestClient(app)


class StaffFollowUps:
    def __init__(self):
        self.reviews: list[tuple[str, dict]] = []
        row = {"patient_id": PATIENT, "purpose": "follow_up", "language": "en", "mode": "dry_run", "appointment_id": APPT,
               "follow_up_date": "2026-12-18", "follow_up_time": "10:30:00", "doctor_name": "Dr. Meera Rao",
               "patients": {"full_name": "Lakshmi", "patient_number": 1001}}
        self.rows = [
            {**row, "id": "88888888-8888-8888-8888-888888888888", "status": "completed", "outcome": "wants_reschedule",
             "outcome_source": "claude", "outcome_confidence": 0.8, "outcome_evidence": "kal nahi aa paunga",
             "created_at": at(10, 35).isoformat()},
            {**row, "id": "99999999-9999-9999-9999-999999999999", "status": "no_answer", "created_at": at(10).isoformat()},
        ]

    async def follow_ups(self, *, limit):
        return self.rows

    async def review_call(self, call_id, values):
        self.reviews.append((call_id, values))
        found = next((r for r in self.rows if r["id"] == call_id), None)
        return {**found, **values} if found else None


@pytest.fixture
def staff_follow_ups():
    repo = StaffFollowUps()
    app.dependency_overrides[voice_ep.staff_repository] = lambda: repo
    app.dependency_overrides[current_session] = lambda: ("staff-1", "token")
    yield repo
    app.dependency_overrides.clear()


def test_follow_up_list_shows_each_visit_once_with_its_latest_call(staff_follow_ups):
    r = client.get("/api/voice/follow-ups")
    assert r.status_code == 200
    [visit] = r.json()
    assert visit["outcome"] == "wants_reschedule" and visit["outcomeSource"] == "claude" and visit["reviewedAt"] is None
    assert visit["followUpTime"] == "10:30" and visit["doctorName"] == "Dr. Meera Rao" and visit["outcomeEvidence"] == "kal nahi aa paunga"


def test_staff_check_or_correct_an_outcome(staff_follow_ups):
    call_id = staff_follow_ups.rows[0]["id"]
    r = client.post(f"/api/voice/calls/{call_id}/review", json={})
    assert r.status_code == 200 and r.json()["reviewedAt"]
    _, values = staff_follow_ups.reviews[-1]
    assert values["reviewed_by"] == "staff-1" and values["needs_review"] is False and "outcome" not in values

    client.post(f"/api/voice/calls/{call_id}/review", json={"outcome": "confirmed"})
    _, values = staff_follow_ups.reviews[-1]
    assert values["outcome"] == "confirmed" and values["outcome_source"] == "staff"
    assert client.post(f"/api/voice/calls/{call_id}/review", json={"outcome": "opt_out"}).status_code == 422
    assert client.post("/api/voice/calls/12345678-1234-1234-1234-123456789012/review", json={}).status_code == 404
