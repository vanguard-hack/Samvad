"""Phase A: one daily medicine-reminder call per opted-in patient (docs/voice-agent/PLAN.md 4.3, D5, D10).

Read only from the patient's LATEST APPROVED prescription (Critical Rule 1); an older prescription is
never read, so a medicine the doctor stopped at a later visit is never mentioned. Reopening a
prescription (status back to draft) stops its reminders at once, because only approved ones are read.

What a day's call lists, by frequency code (day 0 = the day it was approved):
  daily codes (onceDaily ... every12Hours, morning, bedtime)  every day of the course
  alternateDays                                               days 0, 2, 4 ...
  weekly                                                      days 0, 7, 14 ...
  once, asNeeded, other                                       never (no schedule, or free text)
Reminders run from day 1 (the patient was at the clinic on day 0) to the end of each medicine's
course, never past the follow-up date for "until review", and never more than VOICE_REMINDER_MAX_DAYS
(14 by default) after approval, which is also the only limit for "long term".

Medicine names and dosages are read as the doctor wrote them; frequency and route come from the fixed,
reviewed wording in prescription_wording.py. Free text (instructions, notes, 'other') is never read.
The sentence templates below for hi/kn/ta/bn/mr/te/ml are unreviewed DRAFTS and reach patients as they are (the
wording_reviewed gate was removed at the user's request).
"""

import calendar
import datetime as dt
from dataclasses import dataclass
from typing import Any

from app.core.config import Settings, get_settings
from app.services import prescription_wording as pw
from app.services.voice_call_service import CallRequest
from app.services.voice_guards import IST, ist_day_start
from app.services.voice_wording import NOT_USED, THIN_SCRIPT_VARIABLES

DAILY_CODES = frozenset({
    "onceDaily", "twiceDaily", "threeTimesDaily", "fourTimesDaily", "every4Hours", "every6Hours", "every8Hours",
    "every12Hours", "morning", "bedtime",
})
MAX_MEDICINES_PER_CALL = 6  # more than this is too long to follow on a call: staff call instead
DEFAULT_CALL_TIME = dt.time(10, 0)
RETRY_AFTER = dt.timedelta(minutes=30)

# The sentence around the medicines. en is reviewed; the others are drafts (see the module docstring).
_REMINDER: dict[str, dict[str, str]] = {
    "en": {
        "purpose_label": "a medicine reminder",
        "head": "Today, please take these medicines.",
        "tail": "Please take them as the doctor advised.",
        "question": "Have you been taking these medicines as the doctor advised?",
        "closing": "Thank you. If you have any questions, please call the clinic. Goodbye.",
    },
    "hi": {
        "purpose_label": "दवा की याद",
        "head": "आज आपको ये दवाइयाँ लेनी हैं।",
        "tail": "कृपया इन्हें डॉक्टर के बताए अनुसार लें।",
        "question": "क्या आप ये दवाइयाँ डॉक्टर के बताए अनुसार ले रहे हैं?",
        "closing": "धन्यवाद। कोई सवाल हो तो कृपया क्लिनिक को फ़ोन करें। नमस्ते।",
    },
    "kn": {
        "purpose_label": "ಔಷಧಿ ನೆನಪಿಸುವಿಕೆ",
        "head": "ಇಂದು ನೀವು ಈ ಔಷಧಿಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳಬೇಕು.",
        "tail": "ದಯವಿಟ್ಟು ವೈದ್ಯರು ಹೇಳಿದಂತೆ ತೆಗೆದುಕೊಳ್ಳಿ.",
        "question": "ಈ ಔಷಧಿಗಳನ್ನು ವೈದ್ಯರು ಹೇಳಿದಂತೆ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೀರಾ?",
        "closing": "ಧನ್ಯವಾದಗಳು. ಏನಾದರೂ ಪ್ರಶ್ನೆ ಇದ್ದರೆ ದಯವಿಟ್ಟು ಕ್ಲಿನಿಕ್‌ಗೆ ಕರೆ ಮಾಡಿ. ನಮಸ್ಕಾರ.",
    },
    "ta": {
        "purpose_label": "மருந்து நினைவூட்டல்",
        "head": "இன்று நீங்கள் இந்த மருந்துகளை எடுத்துக்கொள்ள வேண்டும்.",
        "tail": "மருத்துவர் சொன்னபடி எடுத்துக்கொள்ளுங்கள்.",
        "question": "இந்த மருந்துகளை மருத்துவர் சொன்னபடி எடுத்துக்கொள்கிறீர்களா?",
        "closing": "நன்றி. ஏதாவது கேள்வி இருந்தால் கிளினிக்கை அழையுங்கள். வணக்கம்.",
    },
    "bn": {
        "purpose_label": "ওষুধের রিমাইন্ডার",
        "head": "আজ আপনাকে এই ওষুধগুলি নিতে হবে।",
        "tail": "অনুগ্রহ করে ডাক্তারের পরামর্শ মতো এগুলি নিন।",
        "question": "আপনি কি ডাক্তারের পরামর্শ মতো এই ওষুধগুলি নিচ্ছেন?",
        "closing": "ধন্যবাদ। কোনো প্রশ্ন থাকলে অনুগ্রহ করে ক্লিনিকে ফোন করুন। নমস্কার।",
    },
    "mr": {
        "purpose_label": "औषधांच्या आठवणी",
        "head": "आज तुम्हाला ही औषधे घ्यायची आहेत.",
        "tail": "कृपया डॉक्टरांनी सांगितल्याप्रमाणे ती घ्या.",
        "question": "तुम्ही ही औषधे डॉक्टरांनी सांगितल्याप्रमाणे घेत आहात का?",
        "closing": "धन्यवाद. काही प्रश्न असल्यास कृपया क्लिनिकला फोन करा. नमस्कार.",
    },
    "te": {
        "purpose_label": "మందుల రిమైండర్",
        "head": "ఈ రోజు మీరు ఈ మందులు తీసుకోవాలి.",
        "tail": "దయచేసి డాక్టర్ చెప్పినట్లు వాటిని తీసుకోండి.",
        "question": "మీరు ఈ మందులను డాక్టర్ చెప్పినట్లు తీసుకుంటున్నారా?",
        "closing": "ధన్యవాదాలు. ఏవైనా ప్రశ్నలు ఉంటే దయచేసి క్లినిక్‌కు కాల్ చేయండి. నమస్కారం.",
    },
    "ml": {
        "purpose_label": "മരുന്ന് ഓർമ്മപ്പെടുത്തൽ",
        "head": "ഇന്ന് നിങ്ങൾ ഈ മരുന്നുകൾ കഴിക്കണം.",
        "tail": "ദയവായി ഡോക്ടർ പറഞ്ഞതുപോലെ അവ കഴിക്കുക.",
        "question": "ഡോക്ടർ പറഞ്ഞതുപോലെ നിങ്ങൾ ഈ മരുന്നുകൾ കഴിക്കുന്നുണ്ടോ?",
        "closing": "നന്ദി. എന്തെങ്കിലും സംശയമുണ്ടെങ്കിൽ ദയവായി ക്ലിനിക്കിലേക്ക് വിളിക്കുക. നമസ്കാരം.",
    },
}
REMINDER_LANGUAGES = frozenset(_REMINDER)


@dataclass(frozen=True)
class Medicine:
    position: int
    name: str
    dosage: str
    frequency: str
    duration_value: int | None
    duration_unit: str
    route: str


@dataclass(frozen=True)
class ApprovedPrescription:
    id: str
    version: int
    approved_on: dt.date  # IST date of approval: day 0
    follow_up_date: dt.date | None
    medicines: tuple[Medicine, ...]


def _add_months(day: dt.date, months: int) -> dt.date:
    month = day.month - 1 + months
    year = day.year + month // 12
    month = month % 12 + 1
    return dt.date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def course_end(m: Medicine, rx: ApprovedPrescription, max_days: int) -> dt.date | None:
    """The first day the medicine is no longer taken (exclusive), or None if it is never reminded."""
    cap = rx.approved_on + dt.timedelta(days=max_days + 1)
    start = rx.approved_on
    if m.duration_unit == "days" and m.duration_value:
        end = start + dt.timedelta(days=m.duration_value)
    elif m.duration_unit == "weeks" and m.duration_value:
        end = start + dt.timedelta(weeks=m.duration_value)
    elif m.duration_unit == "months" and m.duration_value:
        end = _add_months(start, m.duration_value)
    elif m.duration_unit == "untilReview":
        end = rx.follow_up_date or cap
    elif m.duration_unit == "longTerm":
        end = cap
    else:  # singleDose, or anything unknown
        return None
    return min(end, cap)


def doses_on(rx: ApprovedPrescription, day: dt.date, max_days: int) -> list[Medicine]:
    """The medicines a call on `day` lists, in prescription order."""
    offset = (day - rx.approved_on).days
    if offset < 1:
        return []
    due = []
    for m in sorted(rx.medicines, key=lambda m: m.position):
        end = course_end(m, rx, max_days)
        if end is None or day >= end:
            continue
        if m.frequency in DAILY_CODES or (m.frequency == "alternateDays" and offset % 2 == 0) or (
            m.frequency == "weekly" and offset % 7 == 0
        ):
            due.append(m)
    return due


def _medicine_line(m: Medicine, language: str) -> str:
    parts = [m.name.strip(), m.dosage.strip(), pw.FREQUENCY[m.frequency][language]]
    if m.route in pw.ROUTE:  # 'other' is free text: not read
        parts.append(pw.ROUTE[m.route][language])
    end = "।" if language in ("hi", "bn") else "."
    return ", ".join(p for p in parts if p) + end


def reminder_args(language: str, medicines: list[Medicine], *, clinic_name: str, patient_name: str) -> dict[str, str]:
    """custom_args for the thin-script agent. Raises KeyError for a language without wording."""
    words = _REMINDER[language]
    message = " ".join([words["head"], *(_medicine_line(m, language) for m in medicines), words["tail"]])
    args = {
        "name": patient_name,
        "clinic_name": clinic_name or "Samvad",
        "purpose_label": words["purpose_label"],
        "message": message,
        "question": words["question"],
        "closing": words["closing"],
    }
    return {key: (args.get(key) or NOT_USED) for key in THIN_SCRIPT_VARIABLES}


def parse_prescription(row: dict[str, Any]) -> ApprovedPrescription:
    approved_at = dt.datetime.fromisoformat(row["approved_at"])
    follow_up = row.get("follow_up_date")
    return ApprovedPrescription(
        id=row["id"],
        version=int(row["version"]),
        approved_on=approved_at.astimezone(IST).date(),
        follow_up_date=dt.date.fromisoformat(follow_up) if follow_up else None,
        medicines=tuple(
            Medicine(
                position=int(m["position"]),
                name=m["name"],
                dosage=m["dosage"],
                frequency=m["frequency"],
                duration_value=m.get("duration_value"),
                duration_unit=m["duration_unit"],
                route=m["route"],
            )
            for m in row.get("prescription_medicines") or []
        ),
    )


def _when(row: dict[str, Any]) -> dt.datetime:
    return dt.datetime.fromisoformat(row["approved_at"])


def _clock(value: Any) -> dt.time:
    try:
        return dt.time.fromisoformat(str(value)) if value else DEFAULT_CALL_TIME
    except ValueError:
        return DEFAULT_CALL_TIME


def _in_window(now_ist: dt.datetime, s: Settings) -> bool:
    start, end = _clock(s.voice_window_start), _clock(s.voice_window_end)
    return start <= now_ist.time().replace(tzinfo=None) <= end


async def plan_medicine_reminders(store: Any, now: dt.datetime, *, settings: Settings | None = None) -> list[CallRequest]:
    """Today's due reminder calls (planner for the tick). A call is due once the patient's preferred
    time has passed; it is planned once a day (its key is the day), plus one retry after no answer."""
    s = settings or get_settings()
    now_ist = now.astimezone(IST)
    if not _in_window(now_ist, s):
        return []  # nothing is planned outside calling hours, so no day's key is used up by a block
    today = now_ist.date()
    patients = [
        p for p in await store.reminder_patients()
        if _clock(p.get("preferred_time")) <= now_ist.time().replace(tzinfo=None)
    ]
    if not patients:
        return []

    since = await store.calls_since(ist_day_start(now))
    calls_today = {c["idempotency_key"]: c for c in since if c.get("idempotency_key")}
    # Follow-up wins: the follow-up planner runs first in the same tick.
    follow_up_today = {c.get("patient_id") for c in since if c.get("purpose") == "follow_up" and c.get("status") != "blocked"}
    latest: dict[str, dict[str, Any]] = {}
    for row in await store.approved_prescriptions([p["patient_id"] for p in patients]):
        patient_id = (row.get("appointments") or {}).get("patient_id")
        if patient_id and (patient_id not in latest or _when(row) > _when(latest[patient_id])):
            latest[patient_id] = row

    requests = []
    for p in patients:
        row = latest.get(p["patient_id"])
        if row is None:
            continue
        rx = parse_prescription(row)
        key = f"A:{rx.id}:v{rx.version}:{today.isoformat()}"
        earlier = calls_today.get(key)
        if earlier is not None:
            # D10: one retry, 30 minutes after a call nobody answered.
            finished = earlier.get("completed_at")
            if earlier.get("status") != "no_answer" or f"{key}:retry" in calls_today or not finished:
                continue
            if dt.datetime.fromisoformat(finished) + RETRY_AFTER > now:
                continue
            key = f"{key}:retry"
        medicines = doses_on(rx, today, s.voice_reminder_max_days)
        if not medicines:
            continue
        language = p.get("call_language") or ""
        problem = None
        if p["patient_id"] in follow_up_today:
            problem = "Skipped: this patient gets a follow-up call today"
        elif language not in REMINDER_LANGUAGES:
            problem = "No medicine-reminder wording in this language yet"
        elif len(medicines) > MAX_MEDICINES_PER_CALL:
            problem = f"{len(medicines)} medicines are due today, too many for one call: the clinic should call instead"
        args = {} if problem else reminder_args(
            language, medicines, clinic_name=s.clinic_name, patient_name=(p.get("patients") or {}).get("full_name") or ""
        )
        requests.append(
            CallRequest(
                purpose="medicine_reminder",
                idempotency_key=key,
                language=language,
                phone=p["call_phone"],
                custom_args=args,
                patient_id=p["patient_id"],
                source_version=rx.version,
                source_problem=problem,
            )
        )
    return requests
