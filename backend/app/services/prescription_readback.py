"""Feature D: a call that reads back the patient's current approved prescription (PLAN.md, "Phase D as built").

Started by clinic staff only ("Call with prescription" on the patient page, e.g. after the patient
phoned the clinic, or from a question the patient raised on a reminder call). Patients cannot call in.

What the call carries (custom_args, to the patient's registered call number, nothing in any Vyora
knowledge base): ONLY this patient's current approved prescription, and of it ONLY, per medicine,
the name as the doctor wrote it, the dose, how often and how long, all numbers in words
(spoken_prescription). Never the doctor's notes, instructions, follow-up text or anything free text
besides the medicine name. Before reading, the agent asks the patient's age (identity_question).
Anything the patient asks is not answered on the call: "I'll ask your doctor", and the question
goes to the patient page for the doctor (call_answers).

Refused (the call is not placed, staff call instead) when:
  * the patient's most recent prescription is not approved (a draft or reopened one: Critical Rule 1);
  * any medicine can't be read safely in words (free-text frequency, a dose that isn't one number and
    one unit, ...): it is all or nothing, never a partial list;
  * more than MAX_MEDICINES medicines; the call language has no read-back wording (English only for now);
  * no age on file for the identity check.
"""

import datetime as dt
import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException, status

from app.core.config import Settings, get_settings
from app.services.follow_up_reminders import date_words
from app.services.spoken_prescription import SPOKEN_FREQUENCY, NotReadable, dose_words, duration_words, name_words, number_words
from app.services.voice_guards import IST
from app.services.voice_wording import NOT_USED, THIN_SCRIPT_VARIABLES

MAX_MEDICINES = 8
READBACK_LANGUAGES = frozenset({"en"})  # numbers in words are English-only for now (decided 13 Dec 2026)

_WORDS = {
    "en": {
        "purpose_label": "your prescription",
        "head": "This is your prescription from {doctor}, approved on {approved}. It has {count}.",
        "medicine": "Medicine {n}: {name}, {dose}, {frequency}, {duration}.",
        # Fixed words, never the instructions themselves: they are not read on the call.
        "instructions": "Your doctor also wrote instructions for this medicine on your printed prescription.",
        "tail": "That is every medicine on this prescription. Please also follow the written instructions on your printed prescription.",
        "question": "Would you like me to repeat any medicine, or do you have a question for your doctor?",
        "closing": "Thank you. Any question you asked will go to your doctor, and the clinic will get back to you. Goodbye.",
        "identity_question": "Before I read it, please tell me your age.",
    },
}


@dataclass
class ReadbackPlan:
    patient_id: str
    patient_name: str
    language: str
    phone: str | None
    prescription_id: str | None = None
    prescription_version: int | None = None
    doctor_name: str | None = None
    approved_on: dt.date | None = None
    medicine_count: int = 0
    custom_args: dict[str, str] = field(default_factory=dict)
    problem: str | None = None


def medicine_line(m: dict[str, Any], n: int) -> str:
    """One medicine, all in words. NotReadable when any part can't be said safely."""
    name = (m.get("name") or "").strip()
    if not name:
        raise NotReadable(f"medicine {n} has no name")
    if m.get("frequency") not in SPOKEN_FREQUENCY:
        raise NotReadable(f"how often to take {name} (the doctor's own words)")
    line = _WORDS["en"]["medicine"].format(
        n=number_words(n), name=name_words(name), dose=dose_words(m.get("dosage") or ""),
        frequency=SPOKEN_FREQUENCY[m["frequency"]]["en"], duration=duration_words(m.get("duration_unit") or "", m.get("duration_value")),
    )
    if (m.get("instructions") or "").strip():
        line += " " + _WORDS["en"]["instructions"]
    return line


def readback_args(rx: dict[str, Any], *, patient_name: str, age: int, clinic_name: str) -> dict[str, str]:
    """custom_args: the prescription in words plus the identity check. Raises NotReadable."""
    words = _WORDS["en"]
    medicines = sorted(rx.get("prescription_medicines") or [], key=lambda m: m["position"])
    lines = [medicine_line(m, n) for n, m in enumerate(medicines, start=1)]
    count = len(medicines)
    approved = dt.datetime.fromisoformat(rx["approved_at"]).astimezone(IST).date()
    doctor = ((rx.get("appointments") or {}).get("doctor_name") or "your doctor").strip()
    head = words["head"].format(
        doctor=doctor, approved=date_words(approved, "en"),
        count=f"{number_words(count)} medicine" + ("" if count == 1 else "s"),
    )
    args = {
        "name": patient_name,
        "clinic_name": clinic_name or "Samvad",
        "purpose_label": words["purpose_label"],
        "message": " ".join([head, *lines, words["tail"]]),
        "question": words["question"],
        "closing": words["closing"],
        "identity_question": words["identity_question"],
        # Never spoken (the agent's script): it only compares the answer with it.
        "identity_answer_hint": (
            f"{number_words(age)} years ({age}); {number_words(max(age - 1, 0))} or {number_words(age + 1)} also match"
        ),
    }
    return {key: (args.get(key) or NOT_USED) for key in THIN_SCRIPT_VARIABLES}


async def plan_readback(
    *, patient_id: str, staff: Any, store: Any, settings: Settings | None = None
) -> ReadbackPlan:
    """What a read-back call would say, or why it can't be placed (`problem`)."""
    s = settings or get_settings()
    prefs = await staff.preferences(patient_id)  # as the signed-in staff member: RLS checks they are clinic staff
    patient = await staff.patient(patient_id)
    if patient is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    language = (prefs or {}).get("call_language") or ""
    plan = ReadbackPlan(patient_id=patient_id, patient_name=patient.get("full_name") or "", language=language,
                        phone=(prefs or {}).get("call_phone"))
    if not prefs or not prefs.get("opted_in"):
        plan.problem = "The patient has not opted in to phone calls: call them by hand"
        return plan
    if "prescription_readback" not in (prefs.get("purposes") or []):
        plan.problem = "The patient has not agreed to prescription read-back calls: call them by hand, or record that opt-in first"
        return plan
    if language not in READBACK_LANGUAGES:
        plan.problem = "Prescription read-back calls are English-only for now: call the patient by hand"
        return plan
    if patient.get("age") is None:
        plan.problem = "No age on file for the identity check: call the patient by hand"
        return plan

    rx = await store.latest_prescription(patient_id)
    if rx is None:
        plan.problem = "The patient has no prescription yet"
        return plan
    plan.prescription_id, plan.prescription_version = rx["id"], int(rx["version"])
    plan.doctor_name = (rx.get("appointments") or {}).get("doctor_name")
    if rx.get("status") != "approved" or not rx.get("approved_at"):
        plan.problem = "The patient's latest prescription is not approved (draft or reopened): nothing is read until the doctor approves it"
        return plan
    plan.approved_on = dt.datetime.fromisoformat(rx["approved_at"]).astimezone(IST).date()
    medicines = rx.get("prescription_medicines") or []
    plan.medicine_count = len(medicines)
    if not medicines:
        plan.problem = "The approved prescription has no medicines to read"
        return plan
    if len(medicines) > MAX_MEDICINES:
        plan.problem = f"{len(medicines)} medicines are too many for one call: call the patient by hand"
        return plan
    try:
        plan.custom_args = readback_args(rx, patient_name=plan.patient_name, age=int(patient["age"]), clinic_name=s.clinic_name)
    except NotReadable as exc:
        plan.problem = f"Can't read {exc} safely in words: call the patient by hand"
    return plan


def call_request(plan: ReadbackPlan, *, request_id: uuid.UUID, requested_by: str) -> Any:
    from app.services.voice_call_service import CallRequest

    return CallRequest(
        purpose="prescription_readback",
        idempotency_key=f"D:{request_id}",
        language=plan.language,
        phone=plan.phone or "",
        custom_args=plan.custom_args,
        patient_id=plan.patient_id,
        source_version=plan.prescription_version,
        requested_by=requested_by,
        doctor_name=(plan.doctor_name or "")[:80] or None,
        prescription_id=plan.prescription_id,
    )
