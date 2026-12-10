"""Phase A medicine reminders: which doses a day's call lists, its wording, and the planner.

Same fakes as test_voice.py (in-memory Supabase, fake Vyora that records every dial): nothing dials.
"""

import asyncio
import datetime as dt
from dataclasses import replace

import pytest

from app.services import medicine_reminders as mr
from app.services import voice_call_service as svc
from app.services.medicine_reminders import ApprovedPrescription, Medicine
from tests.test_voice import AGENT, PATIENT, PHONE, PREFS, FakeStore, FakeVyora, settings

UTC = dt.UTC
APPROVED = dt.date(2026, 12, 10)  # day 0
RX_ID = "22222222-2222-2222-2222-222222222222"


def med(position=1, name="Metformin", dosage="500 mg", frequency="twiceDaily", value=5, unit="days", route="oral") -> Medicine:
    return Medicine(position, name, dosage, frequency, value, unit, route)


def rx(*medicines: Medicine, follow_up: dt.date | None = None) -> ApprovedPrescription:
    return ApprovedPrescription(RX_ID, 2, APPROVED, follow_up, tuple(medicines))


def day(n: int) -> dt.date:
    return APPROVED + dt.timedelta(days=n)


def names(p: ApprovedPrescription, n: int, max_days: int = 14) -> list[str]:
    return [m.name for m in mr.doses_on(p, day(n), max_days)]


def ist(hour: int, minute: int = 0, n: int = 1) -> dt.datetime:
    """`n` days after approval at hour:minute IST, as UTC."""
    local = dt.datetime.combine(day(n), dt.time(hour, minute), tzinfo=mr.IST)
    return local.astimezone(UTC)


def run(coro):
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# Which doses fall on a day
# ---------------------------------------------------------------------------


def test_course_runs_from_the_day_after_approval_to_its_end():
    p = rx(med(value=5))
    assert names(p, 0) == []  # approval day: the patient was at the clinic
    assert names(p, 1) == names(p, 4) == ["Metformin"]
    assert names(p, 5) == []  # a 5-day course is days 0-4


def test_weeks_and_months():
    p = rx(med(name="A", value=1, unit="weeks"), med(position=2, name="B", value=1, unit="months"))
    assert names(p, 6) == ["A", "B"] and names(p, 7) == ["B"]
    assert names(p, 14) == ["B"] and names(p, 15) == []  # B continues, but reminders stop after 14 days


def test_months_end_on_the_same_day_next_month():
    assert mr._add_months(dt.date(2026, 1, 31), 1) == dt.date(2026, 2, 28)
    assert mr._add_months(dt.date(2026, 12, 10), 2) == dt.date(2027, 2, 10)


def test_reminders_are_capped_and_long_term_only_by_the_cap():
    p = rx(med(frequency="morning", value=None, unit="longTerm"))
    assert names(p, 14) == ["Metformin"] and names(p, 15) == []
    assert names(p, 3, max_days=2) == []


def test_until_review_stops_at_the_follow_up_date():
    p = rx(med(value=None, unit="untilReview"), follow_up=day(6))
    assert names(p, 5) == ["Metformin"] and names(p, 6) == []
    assert names(rx(med(value=None, unit="untilReview")), 14) == ["Metformin"]  # no date: the cap


@pytest.mark.parametrize("frequency", ["once", "asNeeded", "other"])
def test_frequencies_without_a_schedule_are_never_reminded(frequency):
    assert names(rx(med(frequency=frequency)), 1) == []


def test_single_dose_is_never_reminded():
    assert names(rx(med(value=None, unit="singleDose")), 1) == []


def test_alternate_days_and_weekly_only_on_their_days():
    p = rx(med(name="Alt", frequency="alternateDays", value=3, unit="weeks"), med(position=2, name="Wk", frequency="weekly", value=3, unit="weeks"))
    assert names(p, 1) == [] and names(p, 2) == ["Alt"] and names(p, 7) == ["Wk"] and names(p, 14) == ["Alt", "Wk"]


def test_medicines_keep_prescription_order():
    p = rx(med(position=2, name="Second"), med(position=1, name="First"))
    assert names(p, 1) == ["First", "Second"]


# ---------------------------------------------------------------------------
# Wording
# ---------------------------------------------------------------------------


def test_english_message_uses_fixed_wording_and_skips_free_text_route():
    args = mr.reminder_args("en", [med(), med(position=2, name="Drops", dosage="2 drops", frequency="bedtime", route="other")],
                            clinic_name="Asha Clinic", patient_name="Lakshmi")
    assert args["message"] == (
        "Today, please take these medicines. Metformin, 500 mg, 2 times a day, By mouth. "
        "Drops, 2 drops, Every night at bedtime. Please take them as the doctor advised."
    )
    assert args["purpose_label"] == "a medicine reminder" and args["name"] == "Lakshmi" and args["clinic_name"] == "Asha Clinic"
    assert args["identity_question"] == args["identity_answer_hint"] == "-"


@pytest.mark.parametrize("language", ["hi", "kn", "ta"])
def test_other_languages_use_the_reviewed_medicine_wording(language):
    args = mr.reminder_args(language, [med()], clinic_name="Asha", patient_name="X")
    assert mr.pw.FREQUENCY["twiceDaily"][language] in args["message"]
    assert mr.pw.ROUTE["oral"][language] in args["message"]
    assert "Metformin, 500 mg" in args["message"]  # names and doses exactly as the doctor wrote them
    assert tuple(args) == mr.THIN_SCRIPT_VARIABLES


def test_every_frequency_and_route_code_has_wording_in_every_reminder_language():
    for language in mr.REMINDER_LANGUAGES:
        for code in mr.DAILY_CODES | {"alternateDays", "weekly"}:
            assert mr.pw.FREQUENCY[code][language]


# ---------------------------------------------------------------------------
# Planner
# ---------------------------------------------------------------------------


def prescription_row(patient=PATIENT, rx_id=RX_ID, version=2, approved=APPROVED, medicines=None, follow_up=None):
    return {
        "id": rx_id,
        "version": version,
        "approved_at": dt.datetime.combine(approved, dt.time(11, 0), tzinfo=mr.IST).isoformat(),
        "follow_up_date": follow_up,
        "appointments": {"patient_id": patient},
        "prescription_medicines": medicines
        or [{"position": 1, "name": "Metformin", "dosage": "500 mg", "frequency": "twiceDaily", "duration_value": 5,
             "duration_unit": "days", "route": "oral"}],
    }


class ReminderStore(FakeStore):
    def __init__(self, patients=None, prescriptions=None, **kw):
        super().__init__(prefs={PATIENT: PREFS}, **kw)
        self.patients = patients if patients is not None else [
            {"patient_id": PATIENT, "call_phone": PHONE, "call_language": "ta", "preferred_time": "10:00:00",
             "patients": {"full_name": "Lakshmi"}}
        ]
        self.rx_rows = prescriptions if prescriptions is not None else [prescription_row()]

    async def reminder_patients(self):
        return self.patients

    async def approved_prescriptions(self, patient_ids):
        return [r for r in self.rx_rows if r["appointments"]["patient_id"] in patient_ids]


def plan(store, now, **setting_changes):
    return run(mr.plan_medicine_reminders(store, now, settings=settings(**setting_changes)))


def test_planned_once_the_preferred_time_has_passed():
    store = ReminderStore()
    assert plan(store, ist(9, 55)) == []
    [req] = plan(store, ist(10, 0))
    assert req.idempotency_key == f"A:{RX_ID}:v2:{day(1).isoformat()}"
    assert req.purpose == "medicine_reminder" and req.language == "ta" and req.phone == PHONE and req.source_version == 2
    assert "Metformin" in req.custom_args["message"] and req.custom_args["name"] == "Lakshmi"
    assert req.custom_args["clinic_name"] == "Asha Clinic" and req.source_problem is None


def test_no_preferred_time_means_ten_in_the_morning():
    store = ReminderStore()
    store.patients[0]["preferred_time"] = None
    assert plan(store, ist(9, 59)) == [] and len(plan(store, ist(10, 1))) == 1


def test_nothing_is_planned_outside_calling_hours():
    store = ReminderStore()
    store.patients[0]["preferred_time"] = "20:00:00"
    assert plan(store, ist(20, 31)) == []  # its day's key is not used up by a blocked row


def test_only_the_latest_approved_prescription_is_read():
    old = prescription_row(rx_id="old", approved=APPROVED - dt.timedelta(days=3), medicines=[
        {"position": 1, "name": "Stopped", "dosage": "1 tab", "frequency": "onceDaily", "duration_value": 30,
         "duration_unit": "days", "route": "oral"}])
    store = ReminderStore(prescriptions=[old, prescription_row()])
    [req] = plan(store, ist(11))
    assert "Stopped" not in req.custom_args["message"] and RX_ID in req.idempotency_key


def test_no_call_without_an_approved_prescription_or_without_doses_today():
    assert plan(ReminderStore(prescriptions=[]), ist(11)) == []
    assert plan(ReminderStore(), ist(11, n=6)) == []  # the 5-day course has ended


def test_a_language_without_wording_is_planned_blocked_not_dialled():
    store = ReminderStore()
    store.patients[0]["call_language"] = "ml"
    [req] = plan(store, ist(11))
    assert req.source_problem and "wording" in req.source_problem and req.custom_args == {}


def test_too_many_medicines_for_one_call_is_blocked_not_cut_short():
    meds = [{"position": i, "name": f"M{i}", "dosage": "1 tab", "frequency": "onceDaily", "duration_value": 5,
             "duration_unit": "days", "route": "oral"} for i in range(1, 8)]
    [req] = plan(ReminderStore(prescriptions=[prescription_row(medicines=meds)]), ist(11))
    assert "too many" in req.source_problem and req.custom_args == {}


def test_tick_plans_dispatches_and_records_a_dry_run_once_a_day(monkeypatch):
    store, client = ReminderStore(), FakeVyora()
    monkeypatch.setattr(mr, "get_settings", lambda: settings())
    monkeypatch.setattr(svc, "get_settings", lambda: settings())
    first = run(svc.tick(store, client_factory=lambda: client, now=ist(11)))
    second = run(svc.tick(store, client_factory=lambda: client, now=ist(11, 5)))
    assert first["dispatched"] == 1 and second["dispatched"] == 0 and first["errors"] == second["errors"] == 0
    [row] = store.calls.values()
    assert row["status"] == "dry_run" and row["purpose"] == "medicine_reminder" and client.placed == []
    assert row["source_version"] == 2


def test_live_reminder_dials_and_retries_once_after_no_answer(monkeypatch):
    store, client = ReminderStore(), FakeVyora()
    live = settings(voice_dry_run=False)
    monkeypatch.setattr(mr, "get_settings", lambda: live)
    monkeypatch.setattr(svc, "get_settings", lambda: live)
    run(svc.tick(store, client_factory=lambda: client, now=ist(11)))
    assert len(client.placed) == 1
    [row] = store.calls.values()
    row.update(status="no_answer", completed_at=ist(11, 2).isoformat())

    run(svc.tick(store, client_factory=lambda: client, now=ist(11, 20)))  # too soon
    assert len(client.placed) == 1
    run(svc.tick(store, client_factory=lambda: client, now=ist(11, 35)))
    assert len(client.placed) == 2
    retry = next(c for c in store.calls.values() if c["idempotency_key"].endswith(":retry"))
    retry.update(status="no_answer", completed_at=ist(11, 37).isoformat())
    run(svc.tick(store, client_factory=lambda: client, now=ist(12, 30)))
    assert len(client.placed) == 2  # one retry only


def test_answered_reminder_is_not_repeated(monkeypatch):
    store, client = ReminderStore(), FakeVyora()
    live = settings(voice_dry_run=False)
    monkeypatch.setattr(mr, "get_settings", lambda: live)
    monkeypatch.setattr(svc, "get_settings", lambda: live)
    run(svc.tick(store, client_factory=lambda: client, now=ist(11)))
    next(iter(store.calls.values())).update(status="completed", completed_at=ist(11, 2).isoformat())
    run(svc.tick(store, client_factory=lambda: client, now=ist(12)))
    assert len(client.placed) == 1


def test_reminders_still_need_a_reviewed_agent_for_the_language(monkeypatch):
    store, client = ReminderStore(agents=({**AGENT, "wording_reviewed": False},)), FakeVyora()
    monkeypatch.setattr(mr, "get_settings", lambda: settings(voice_dry_run=False))
    monkeypatch.setattr(svc, "get_settings", lambda: settings(voice_dry_run=False))
    run(svc.tick(store, client_factory=lambda: client, now=ist(11)))
    [row] = store.calls.values()
    assert row["status"] == "blocked" and "reviewed" in row["blocked_reason"] and client.placed == []


def test_a_failing_planner_does_not_stop_the_tick():
    async def broken(store, now):
        raise RuntimeError("database down")

    summary = run(svc.tick(FakeStore(), client_factory=FakeVyora, now=ist(11), planners=[broken]))
    assert summary["errors"] == 1


def test_prescription_row_parsing_uses_the_ist_approval_date():
    late = prescription_row()
    late["approved_at"] = "2026-12-10T20:00:00+00:00"  # 01:30 IST on the 11th
    assert mr.parse_prescription(late).approved_on == dt.date(2026, 12, 11)
    assert replace(mr.parse_prescription(prescription_row()), medicines=()).version == 2
