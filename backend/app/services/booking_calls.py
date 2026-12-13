"""Feature C: booking calls placed by Samvad (docs/voice-agent/PLAN.md, "Phase C as built").

Patients cannot call in. Staff start a booking call ("Call to book" on the patient page, on an
appointment, or on a follow-up whose answer was "wants a different time"):

  plan:     read the doctor's booked appointments from the Google Calendar (GOOGLE_CALENDAR_ID, the
            same calendar the appointment sync uses), take the clinic hours (VOICE_BOOKING_HOURS) minus
            what is booked for that doctor or that patient, and pick 2-3 free slots on different days
            from tomorrow (or from the follow-up date) within VOICE_BOOKING_DAYS_AHEAD days;
  start:    the call reads the slots in words and asks the patient to pick one, or "none of these";
            the slots offered are stored with the call (voice_slot_offers);
  answer:   after the call, Claude reads the transcript (call_answers): the chosen option becomes a
            PROPOSED booking, unverified, in the "Needs review" list; "none of these", no answer or an
            unclear answer goes to staff to call by hand;
  confirm:  staff press Confirm: the slot is re-checked against the calendar at that moment and the
            appointment and its calendar event are created through appointment_service, as if staff
            had booked it on the Consultations page.

Nothing is booked during the call, and the call carries no prescription or medical content: only the
doctor's name, the times, and the fixed wording below. en is final; hi/kn/ta/bn/mr/te/ml are unreviewed DRAFTS and
reach patients as they are (the wording_reviewed gate was removed at the user's request).
"""

import datetime as dt
import logging
import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException, status

from app.core.config import Settings, get_settings
from app.schemas.appointments import Appointment, BookingIn, TimeSlot
from app.services import appointment_service, booking_sms
from app.services.follow_up_reminders import NotSayable, time_words, when_words
from app.services.voice_wording import NOT_USED, THIN_SCRIPT_VARIABLES

log = logging.getLogger("samvad.voice")

MIN_SLOTS, MAX_SLOTS = 2, 3
OPEN_STATES = ("offered", "proposed", "manual")
_DAY_NAMES = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")

_WORDS: dict[str, dict[str, Any]] = {
    "en": {
        "purpose_label": "booking an appointment",
        "head": "{doctor} has these times free for you.",
        "options": ("Option one", "Option two", "Option three"),
        "question": {2: "Which of these times suits you: option one or option two? Or say none of these.",
                     3: "Which of these times suits you: option one, two or three? Or say none of these."},
        "closing": "Thank you. The clinic will confirm the time with you. Goodbye.",
    },
    "hi": {
        "purpose_label": "अपॉइंटमेंट बुक करने",
        "head": "{doctor} के पास आपके लिए ये समय खाली हैं।",
        "options": ("पहला", "दूसरा", "तीसरा"),
        "question": {2: "इनमें से कौन सा समय आपके लिए ठीक है: पहला या दूसरा? या कहें कि इनमें से कोई नहीं।",
                     3: "इनमें से कौन सा समय आपके लिए ठीक है: पहला, दूसरा या तीसरा? या कहें कि इनमें से कोई नहीं।"},
        "closing": "धन्यवाद। क्लिनिक आपसे यह समय पक्का करेगा। नमस्ते।",
    },
    "kn": {
        "purpose_label": "ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಮಾಡುವ",
        "head": "{doctor} ಅವರಲ್ಲಿ ನಿಮಗಾಗಿ ಈ ಸಮಯಗಳು ಲಭ್ಯವಿವೆ.",
        "options": ("ಮೊದಲನೆಯದು", "ಎರಡನೆಯದು", "ಮೂರನೆಯದು"),
        "question": {2: "ಇವುಗಳಲ್ಲಿ ಯಾವ ಸಮಯ ನಿಮಗೆ ಸರಿಹೊಂದುತ್ತದೆ: ಮೊದಲನೆಯದು ಅಥವಾ ಎರಡನೆಯದು? ಅಥವಾ ಇವುಗಳಲ್ಲಿ ಯಾವುದೂ ಬೇಡ ಎಂದು ಹೇಳಿ.",
                     3: "ಇವುಗಳಲ್ಲಿ ಯಾವ ಸಮಯ ನಿಮಗೆ ಸರಿಹೊಂದುತ್ತದೆ: ಮೊದಲನೆಯದು, ಎರಡನೆಯದು ಅಥವಾ ಮೂರನೆಯದು? ಅಥವಾ ಇವುಗಳಲ್ಲಿ ಯಾವುದೂ ಬೇಡ ಎಂದು ಹೇಳಿ."},
        "closing": "ಧನ್ಯವಾದಗಳು. ಕ್ಲಿನಿಕ್ ಈ ಸಮಯವನ್ನು ನಿಮ್ಮೊಂದಿಗೆ ಖಚಿತಪಡಿಸುತ್ತದೆ. ನಮಸ್ಕಾರ.",
    },
    "ta": {
        "purpose_label": "சந்திப்பு முன்பதிவு",
        "head": "{doctor} அவர்களிடம் உங்களுக்காக இந்த நேரங்கள் உள்ளன.",
        "options": ("முதலாவது", "இரண்டாவது", "மூன்றாவது"),
        "question": {2: "இவற்றில் எந்த நேரம் உங்களுக்குச் சரியாக இருக்கும்: முதலாவது அல்லது இரண்டாவது? அல்லது இவற்றில் எதுவும் வேண்டாம் என்று சொல்லுங்கள்.",
                     3: "இவற்றில் எந்த நேரம் உங்களுக்குச் சரியாக இருக்கும்: முதலாவது, இரண்டாவது அல்லது மூன்றாவது? அல்லது இவற்றில் எதுவும் வேண்டாம் என்று சொல்லுங்கள்."},
        "closing": "நன்றி. இந்த நேரத்தை கிளினிக் உங்களிடம் உறுதி செய்யும். வணக்கம்.",
    },
    "bn": {
        "purpose_label": "অ্যাপয়েন্টমেন্ট বুকিং",
        "head": "{doctor}-এর কাছে আপনার জন্য এই সময়গুলি খালি আছে।",
        "options": ("প্রথম", "দ্বিতীয়", "তৃতীয়"),
        "question": {2: "এর মধ্যে কোন সময়টি আপনার সুবিধা: প্রথম না দ্বিতীয়? অথবা বলুন, এর কোনোটিই নয়।",
                     3: "এর মধ্যে কোন সময়টি আপনার সুবিধা: প্রথম, দ্বিতীয় না তৃতীয়? অথবা বলুন, এর কোনোটিই নয়।"},
        "closing": "ধন্যবাদ। ক্লিনিক আপনার সঙ্গে সময়টি নিশ্চিত করবে। নমস্কার।",
    },
    "mr": {
        "purpose_label": "अपॉइंटमेंट बुकिंग",
        "head": "{doctor} यांच्याकडे तुमच्यासाठी या वेळा उपलब्ध आहेत.",
        "options": ("पहिली", "दुसरी", "तिसरी"),
        "question": {2: "यापैकी कोणती वेळ तुम्हाला सोयीची आहे: पहिली की दुसरी? किंवा यापैकी कोणतीही नाही असे सांगा.",
                     3: "यापैकी कोणती वेळ तुम्हाला सोयीची आहे: पहिली, दुसरी की तिसरी? किंवा यापैकी कोणतीही नाही असे सांगा."},
        "closing": "धन्यवाद. क्लिनिक तुमच्याशी ही वेळ निश्चित करेल. नमस्कार.",
    },
    "te": {
        "purpose_label": "అపాయింట్‌మెంట్ బుకింగ్",
        "head": "{doctor} గారి దగ్గర మీ కోసం ఈ సమయాలు ఖాళీగా ఉన్నాయి.",
        "options": ("మొదటిది", "రెండవది", "మూడవది"),
        "question": {2: "వీటిలో ఏ సమయం మీకు సరిపోతుంది: మొదటిదా లేక రెండవదా? లేదా వీటిలో ఏదీ వద్దు అని చెప్పండి.",
                     3: "వీటిలో ఏ సమయం మీకు సరిపోతుంది: మొదటిదా, రెండవదా లేక మూడవదా? లేదా వీటిలో ఏదీ వద్దు అని చెప్పండి."},
        "closing": "ధన్యవాదాలు. క్లినిక్ ఈ సమయాన్ని మీతో నిర్ధారిస్తుంది. నమస్కారం.",
    },
    "ml": {
        "purpose_label": "അപ്പോയിന്റ്മെന്റ് ബുക്കിംഗ്",
        "head": "{doctor}-ന്റെ അടുത്ത് നിങ്ങൾക്കായി ഈ സമയങ്ങൾ ഒഴിവുണ്ട്.",
        "options": ("ഒന്നാമത്തേത്", "രണ്ടാമത്തേത്", "മൂന്നാമത്തേത്"),
        "question": {2: "ഇവയിൽ ഏത് സമയമാണ് നിങ്ങൾക്ക് സൗകര്യം: ഒന്നാമത്തേതോ രണ്ടാമത്തേതോ? അല്ലെങ്കിൽ ഇവയൊന്നും വേണ്ട എന്ന് പറയുക.",
                     3: "ഇവയിൽ ഏത് സമയമാണ് നിങ്ങൾക്ക് സൗകര്യം: ഒന്നാമത്തേതോ, രണ്ടാമത്തേതോ, മൂന്നാമത്തേതോ? അല്ലെങ്കിൽ ഇവയൊന്നും വേണ്ട എന്ന് പറയുക."},
        "closing": "നന്ദി. ക്ലിനിക്ക് ഈ സമയം നിങ്ങളുമായി ഉറപ്പിക്കും. നമസ്കാരം.",
    },
}
BOOKING_LANGUAGES = frozenset(_WORDS)


# ---- clinic hours and free slots ----


@dataclass(frozen=True)
class Hours:
    weekdays: frozenset[int]  # Monday = 0
    ranges: tuple[tuple[dt.time, dt.time], ...]
    slot_minutes: int


def parse_hours(spec: str, slot_minutes: int) -> Hours:
    """'Mon-Sat 09:30-13:00,16:00-19:00' -> Hours. ValueError when it can't be read."""
    days_part, _, ranges_part = spec.strip().partition(" ")
    weekdays: set[int] = set()
    for part in days_part.lower().split(","):
        first, _, last = part.partition("-")
        a = _DAY_NAMES.index(first.strip()[:3])
        b = _DAY_NAMES.index(last.strip()[:3]) if last else a
        if b < a:
            raise ValueError("days must run forwards, e.g. Mon-Sat")
        weekdays.update(range(a, b + 1))
    ranges = []
    for part in ranges_part.replace(" ", "").split(","):
        start, _, end = part.partition("-")
        s, e = dt.time.fromisoformat(start), dt.time.fromisoformat(end)
        if e <= s:
            raise ValueError("each range must end after it starts")
        ranges.append((s, e))
    if not weekdays or not ranges or not 5 <= slot_minutes <= 240:
        raise ValueError("no days, no hours or a bad slot length")
    return Hours(frozenset(weekdays), tuple(ranges), slot_minutes)


def _plus(t: dt.time, minutes: int) -> dt.time:
    return (dt.datetime.combine(dt.date.min, t) + dt.timedelta(minutes=minutes)).time()


def free_slots(
    *, doctor_code: str, patient_code: str, earliest: dt.date, booked: list[Appointment], hours: Hours, days_ahead: int,
    language: str,
) -> list[TimeSlot]:
    """The first free slot on each of the first days that have one (up to three days): free for the
    doctor AND the patient, inside clinic hours, and sayable in the call's language."""
    taken = [a for a in booked if a.doctor.id == doctor_code or a.patient.id == patient_code]
    words = language if language in BOOKING_LANGUAGES else "en"
    found: list[TimeSlot] = []
    for offset in range(days_ahead + 1):
        day = earliest + dt.timedelta(days=offset)
        if day.weekday() not in hours.weekdays:
            continue
        slot = next(_slots_on(day, hours, taken, words), None)
        if slot:
            found.append(slot)
            if len(found) == MAX_SLOTS:
                break
    return found


def _slots_on(day: dt.date, hours: Hours, taken: list[Appointment], language: str):
    for start, end in hours.ranges:
        t = start
        while _minutes(t) + hours.slot_minutes <= _minutes(end):
            slot = TimeSlot(date=day, start=t, end=_plus(t, hours.slot_minutes))
            try:
                time_words(t, language)
            except NotSayable:
                slot = None
            if slot and not any(a.overlaps(slot) for a in taken):
                yield slot
            t = _plus(t, hours.slot_minutes)


def _minutes(t: dt.time) -> int:
    return t.hour * 60 + t.minute


def booking_args(language: str, *, doctor: str, slots: list[TimeSlot], clinic_name: str, patient_name: str) -> dict[str, str]:
    """custom_args for the thin-script agent: the doctor's name and the slots in words, nothing else."""
    words = _WORDS[language]
    end = "।" if language in ("hi", "bn") else "."
    parts = [words["head"].format(doctor=doctor.strip())]
    for label, slot in zip(words["options"], slots, strict=False):
        parts.append(f"{label}: {when_words(slot.date, slot.start, language)}{end}")
    args = {
        "name": patient_name,
        "clinic_name": clinic_name or "Samvad",
        "purpose_label": words["purpose_label"],
        "message": " ".join(parts),
        "question": words["question"][len(slots)],
        "closing": words["closing"],
    }
    return {key: (args.get(key) or NOT_USED) for key in THIN_SCRIPT_VARIABLES}


def slot_json(slots: list[TimeSlot], doctor_code: str) -> list[dict[str, Any]]:
    return [
        {"index": i, "date": s.date.isoformat(), "start": f"{s.start:%H:%M}", "end": f"{s.end:%H:%M}", "doctor_code": doctor_code}
        for i, s in enumerate(slots, start=1)
    ]


# ---- planning a call ----


@dataclass
class BookingPlan:
    patient_id: str
    patient_name: str
    language: str
    phone: str | None
    doctor_code: str | None
    doctor_name: str | None
    slots: list[TimeSlot] = field(default_factory=list)
    custom_args: dict[str, str] = field(default_factory=dict)
    problem: str | None = None  # why this call can't be placed (shown to staff before they press Call)
    replaces_appointment_id: str | None = None  # appointments.id (uuid)
    replaces_appointment_code: str | None = None  # APT-####
    follow_up_call_id: str | None = None


async def plan_booking(
    *,
    patient_id: str | None,
    appointment_code: str | None,
    follow_up_call_id: str | None,
    doctor_code: str | None,
    staff: Any,
    store: Any,
    doctors: Any,
    calendar: Any,
    now: dt.datetime | None = None,
    settings: Settings | None = None,
) -> BookingPlan:
    """What a booking call would offer. Raises 404/422 for a bad request; returns a plan with
    `problem` set when the call can't go ahead (staff see why)."""
    s = settings or get_settings()
    replaces = follow_up = None
    default_doctor: str | None = None
    earliest_from: dt.date | None = None
    if appointment_code:
        replaces = await store.appointment_by_code(appointment_code)
        if replaces is None or not replaces.get("patient_id"):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found, or not linked to a patient")
        patient_id, default_doctor = replaces["patient_id"], replaces.get("doctor_code")
    if follow_up_call_id:
        follow_up = await store.call_by_id(follow_up_call_id)
        if follow_up is None or follow_up.get("purpose") != "follow_up":
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Follow-up call not found")
        patient_id = patient_id or follow_up.get("patient_id")
        if follow_up.get("follow_up_date"):
            earliest_from = dt.date.fromisoformat(follow_up["follow_up_date"])
        if follow_up.get("appointment_id"):
            visit = await store.appointment_by_id(follow_up["appointment_id"])
            replaces = replaces or visit
            default_doctor = default_doctor or (visit or {}).get("doctor_code")
    if not patient_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Say which patient to call")

    # As the signed-in member of staff: RLS lets only clinic staff read these.
    prefs = await staff.preferences(patient_id)
    patient = await staff.patient(patient_id)
    if patient is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    language = (prefs or {}).get("call_language") or ""
    plan = BookingPlan(
        patient_id=patient_id, patient_name=patient.get("full_name") or "", language=language,
        phone=(prefs or {}).get("call_phone"), doctor_code=None, doctor_name=None,
        replaces_appointment_id=(replaces or {}).get("id"), replaces_appointment_code=(replaces or {}).get("appointment_id"),
        follow_up_call_id=follow_up_call_id if follow_up else None,
    )

    if not doctor_code:
        if not default_doctor and follow_up and follow_up.get("doctor_name"):
            named = [d for d in await doctors.list_active() if d["name"] == follow_up["doctor_name"]]
            default_doctor = named[0]["code"] if named else None
        if not default_doctor:
            last = await store.last_doctor(patient_id)
            default_doctor = (last or {}).get("doctor_code")
        doctor_code = default_doctor
    doctor = await doctors.get(doctor_code) if doctor_code else None
    if doctor is None:
        plan.problem = "Choose the doctor to book with"
        return plan
    plan.doctor_code, plan.doctor_name = doctor["code"], doctor["name"]

    if not prefs or not prefs.get("opted_in"):
        plan.problem = "The patient has not opted in to phone calls: call them by hand"
    elif "booking" not in (prefs.get("purposes") or []):
        plan.problem = "The patient has not agreed to booking calls: call them by hand, or record that opt-in first"
    elif language not in BOOKING_LANGUAGES:
        plan.problem = "No booking-call wording in the patient's call language yet: call them by hand"
    if plan.problem:
        return plan

    try:
        hours = parse_hours(s.voice_booking_hours, s.voice_booking_slot_minutes)
    except ValueError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, f"VOICE_BOOKING_HOURS can't be read: {exc}") from exc
    tomorrow = (now or _now()).astimezone(calendar.timezone).date() + dt.timedelta(days=1)
    earliest = max(tomorrow, earliest_from or tomorrow)
    last = earliest + dt.timedelta(days=s.voice_booking_days_ahead)
    booked = await appointment_service.booked_between(earliest, last, calendar)
    plan.slots = free_slots(
        doctor_code=doctor["code"], patient_code=f"SMV-{patient['patient_number']}", earliest=earliest, booked=booked,
        hours=hours, days_ahead=s.voice_booking_days_ahead, language=language,
    )
    if len(plan.slots) < MIN_SLOTS:
        plan.problem = (
            f"{doctor['name']} has fewer than {MIN_SLOTS} free slots in the next {s.voice_booking_days_ahead} days: "
            "call the patient by hand"
        )
        return plan
    plan.custom_args = booking_args(language, doctor=doctor["name"], slots=plan.slots, clinic_name=s.clinic_name,
                                    patient_name=plan.patient_name)
    return plan


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def call_request(plan: BookingPlan, *, request_id: uuid.UUID, requested_by: str) -> Any:
    from app.services.voice_call_service import CallRequest  # imports this module's neighbours

    return CallRequest(
        purpose="booking",
        idempotency_key=f"C:{request_id}",
        language=plan.language,
        phone=plan.phone or "",
        custom_args=plan.custom_args,
        patient_id=plan.patient_id,
        requested_by=requested_by,
        doctor_name=plan.doctor_name,
    )


def offer_row(call_id: str, plan: BookingPlan) -> dict[str, Any]:
    return {
        "call_id": call_id,
        "slots": slot_json(plan.slots, plan.doctor_code or ""),
        "doctor_code": plan.doctor_code,
        "doctor_name": plan.doctor_name,
        "replaces_appointment_id": plan.replaces_appointment_id,
        "follow_up_call_id": plan.follow_up_call_id,
        "state": "offered",
    }


# ---- confirming a proposed booking ----


async def confirm_offer(
    call_id: str,
    *,
    slot_index: int | None,
    cancel_old: bool,
    user_id: str,
    user_email: str,
    staff: Any,
    store: Any,
    calendar: Any,
    appointments: Any,
    patients: Any,
    doctors: Any,
) -> dict[str, Any]:
    """Book the chosen slot after a member of staff pressed Confirm. The slot is re-checked against
    the calendar at this moment (appointment_service.book_appointment); 409 if it was taken."""
    offer = await staff.offer(call_id)
    if offer is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Booking request not found")
    if offer.get("state") not in OPEN_STATES:
        raise HTTPException(status.HTTP_409_CONFLICT, "This booking request was already dealt with")
    index = slot_index or offer.get("chosen_index")
    slots = offer.get("slots") or []
    if not index or not 1 <= index <= len(slots):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick the slot to book")
    slot = slots[index - 1]
    call = offer.get("voice_calls") or {}
    if not call.get("patient_id"):
        raise HTTPException(status.HTTP_409_CONFLICT, "The patient for this call no longer exists")

    try:
        booked = await appointment_service.book_appointment(
            BookingIn(
                date=dt.date.fromisoformat(slot["date"]), start=dt.time.fromisoformat(slot["start"]),
                end=dt.time.fromisoformat(slot["end"]), patient_id=uuid.UUID(call["patient_id"]),
                doctor_id=slot["doctor_code"] or offer["doctor_code"],
                notes="Booked after a Samvad booking call; confirmed by clinic staff.",
            ),
            user_id=user_id, user_email=user_email, calendar=calendar, repo=appointments, patients=patients, doctors=doctors,
        )
    except HTTPException as exc:
        if exc.status_code == status.HTTP_409_CONFLICT:
            raise HTTPException(status.HTTP_409_CONFLICT, f"That slot is no longer free ({exc.detail}). Pick another or call the patient.") from exc
        raise

    notes: list[str] = []
    if offer.get("follow_up_call_id"):
        # The new visit is the follow-up: it gets the follow-up reminder call the day before.
        try:
            await appointment_service.update_status(booked.id, "followUp", calendar=calendar, repo=appointments)
        except HTTPException as exc:
            notes.append(f"Booked, but not marked as a follow-up: {exc.detail}")
    old_cancelled = False
    if cancel_old and offer.get("replaces_appointment_id"):
        old = await store.appointment_by_id(offer["replaces_appointment_id"])
        if old and old.get("status") not in ("cancelled", "closed"):
            try:
                await appointment_service.update_status(old["appointment_id"], "cancelled", calendar=calendar, repo=appointments)
                old_cancelled = True
            except HTTPException as exc:
                notes.append(f"{old['appointment_id']} was not cancelled ({exc.detail}): cancel it on the Consultations page")

    new_row = await store.appointment_by_code(booked.id)
    now = dt.datetime.now(dt.UTC).isoformat()
    await staff.update_offer(call_id, {
        "state": "confirmed", "confirmed_index": index, "booked_appointment_id": (new_row or {}).get("id"),
        "confirmed_by": user_id, "confirmed_at": now,
    })
    await staff.review_call(call_id, {"needs_review": False, "reviewed_by": user_id, "reviewed_at": now})
    # "Your appointment is confirmed" (never raises; off unless SMS_ENABLED).
    await booking_sms.send_confirmed({**call, "id": call_id}, booked, store)
    return {"appointment": booked, "old_cancelled": old_cancelled, "notes": notes}


async def close_offer(call_id: str, *, user_id: str, staff: Any) -> None:
    """Staff dealt with it by hand (called the patient, or nothing to do)."""
    offer = await staff.offer(call_id)
    if offer is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Booking request not found")
    if offer.get("state") not in OPEN_STATES:
        raise HTTPException(status.HTTP_409_CONFLICT, "This booking request was already dealt with")
    now = dt.datetime.now(dt.UTC).isoformat()
    await staff.update_offer(call_id, {"state": "closed", "confirmed_by": user_id, "confirmed_at": now})
    await staff.review_call(call_id, {"needs_review": False, "reviewed_by": user_id, "reviewed_at": now})
