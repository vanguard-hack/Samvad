"""SMS to the patient after a booking call (core/sms.py, Fast2SMS).

Two messages, in the call's language (English where there is no wording for it yet):
  received   once the call's answer is read and the patient clearly picked a slot: their pick, and
             that the clinic will confirm it. The pick is read from the transcript and unverified,
             so this never says "confirmed".
  confirmed  once staff confirm the booking request and the appointment is booked.

Neither repeats: each is sent right after a step that happens only once per call (an answer is
stored only if none was; a request is confirmed only while it is open).

Never raises: an SMS problem never affects the call record or the booking. Sent only with
SMS_ENABLED, only to the number the patient agreed to be called on while they are opted in, and,
while VYORA_TEST_NUMBERS is set, only to those numbers (as with calls). Not clinical: clinic,
doctor, date, time and the appointment number only.
"""

import datetime as dt
import logging
import time
from typing import Any

from app.core import metrics, sms
from app.core.config import get_settings

log = logging.getLogger("samvad.voice")

# Wording to be checked by a native speaker per language, like the call scripts (voice_wording).
_TEXT: dict[str, dict[str, str]] = {
    "en": {
        "received": "{clinic}: Thank you. We have noted your choice: {doctor}, {when}. The clinic will confirm it shortly.",
        "confirmed": "{clinic}: Your appointment is confirmed. {doctor}, {when}. Ref: {ref}.",
    },
    "hi": {
        "received": "{clinic}: धन्यवाद। हमने आपकी पसंद नोट कर ली है: {doctor}, {when}। क्लिनिक जल्द ही इसकी पुष्टि करेगा।",
        "confirmed": "{clinic}: आपका अपॉइंटमेंट पक्का हो गया है। {doctor}, {when}। संदर्भ: {ref}।",
    },
    "ta": {
        "received": "{clinic}: நன்றி. உங்கள் தேர்வைப் பதிவு செய்துள்ளோம்: {doctor}, {when}. கிளினிக் விரைவில் இதை உறுதிப்படுத்தும்.",
        "confirmed": "{clinic}: உங்கள் சந்திப்பு உறுதி செய்யப்பட்டது. {doctor}, {when}. குறிப்பு எண்: {ref}.",
    },
    "kn": {
        "received": "{clinic}: ಧನ್ಯವಾದಗಳು. ನಿಮ್ಮ ಆಯ್ಕೆಯನ್ನು ದಾಖಲಿಸಿಕೊಂಡಿದ್ದೇವೆ: {doctor}, {when}. ಕ್ಲಿನಿಕ್ ಶೀಘ್ರದಲ್ಲೇ ಇದನ್ನು ಖಚಿತಪಡಿಸುತ್ತದೆ.",
        "confirmed": "{clinic}: ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಖಚಿತವಾಗಿದೆ. {doctor}, {when}. ಉಲ್ಲೇಖ: {ref}.",
    },
    "te": {
        "received": "{clinic}: ధన్యవాదాలు. మీ ఎంపికను నమోదు చేసుకున్నాము: {doctor}, {when}. క్లినిక్ త్వరలో దీనిని నిర్ధారిస్తుంది.",
        "confirmed": "{clinic}: మీ అపాయింట్‌మెంట్ నిర్ధారించబడింది. {doctor}, {when}. రిఫరెన్స్: {ref}.",
    },
    "ml": {
        "received": "{clinic}: നന്ദി. നിങ്ങളുടെ തിരഞ്ഞെടുപ്പ് ഞങ്ങൾ രേഖപ്പെടുത്തി: {doctor}, {when}. ക്ലിനിക്ക് ഉടൻ ഇത് സ്ഥിരീകരിക്കും.",
        "confirmed": "{clinic}: നിങ്ങളുടെ അപ്പോയിന്റ്മെന്റ് സ്ഥിരീകരിച്ചു. {doctor}, {when}. റഫറൻസ്: {ref}.",
    },
    "mr": {
        "received": "{clinic}: धन्यवाद. आम्ही तुमची निवड नोंदवली आहे: {doctor}, {when}. क्लिनिक लवकरच याची पुष्टी करेल.",
        "confirmed": "{clinic}: तुमची अपॉइंटमेंट निश्चित झाली आहे. {doctor}, {when}. संदर्भ: {ref}.",
    },
    "bn": {
        "received": "{clinic}: ধন্যবাদ। আমরা আপনার পছন্দ নথিভুক্ত করেছি: {doctor}, {when}। ক্লিনিক শীঘ্রই এটি নিশ্চিত করবে।",
        "confirmed": "{clinic}: আপনার অ্যাপয়েন্টমেন্ট নিশ্চিত হয়েছে। {doctor}, {when}। রেফারেন্স: {ref}।",
    },
}


def when_text(day: dt.date, start: dt.time, language: str) -> str:
    """Written for reading, not speaking: '15 Dec 2026, 10:30 AM' (numeric date outside English)."""
    clock = start.strftime("%I:%M %p").lstrip("0")
    if language == "en":
        return f"{day.day} {day:%b %Y}, {clock}"
    return f"{day:%d-%m-%Y}, {clock}"


def text(kind: str, language: str, *, doctor: str, day: dt.date, start: dt.time, ref: str = "") -> str:
    lang = language if language in _TEXT else "en"
    clinic = (get_settings().clinic_name or "").strip() or "Samvad"
    return _TEXT[lang][kind].format(clinic=clinic, doctor=doctor.strip(), when=when_text(day, start, lang), ref=ref)


async def send_received(call: dict[str, Any], offer: dict[str, Any], chosen: int, store: Any) -> None:
    """The patient picked option `chosen` on the call (read from the transcript)."""
    try:
        slots = offer.get("slots") or []
        if not 1 <= chosen <= len(slots):
            return
        slot = slots[chosen - 1]
        body = text(
            "received", call.get("language") or "en", doctor=offer.get("doctor_name") or "the doctor",
            day=dt.date.fromisoformat(slot["date"]), start=dt.time.fromisoformat(slot["start"]),
        )
    except Exception:  # noqa: BLE001
        log.exception("Booking SMS (received) for call %s not composed", call.get("id"))
        return
    await _deliver("received", call, body, store)


async def send_confirmed(call: dict[str, Any], appointment: Any, store: Any) -> None:
    """Staff confirmed the request; `appointment` is the booked one (appointment_service)."""
    try:
        body = text(
            "confirmed", call.get("language") or "en", doctor=appointment.doctor.name,
            day=appointment.date, start=appointment.start, ref=appointment.id,
        )
    except Exception:  # noqa: BLE001
        log.exception("Booking SMS (confirmed) for call %s not composed", call.get("id"))
        return
    await _deliver("confirmed", call, body, store)


async def _deliver(kind: str, call: dict[str, Any], body: str, store: Any) -> None:
    """`store`: the server's VoiceServiceStore (reads the patient's call preferences)."""
    t0 = time.perf_counter()
    try:
        s = get_settings()
        if not s.sms_enabled or not call.get("patient_id"):
            return
        prefs = await store.preferences(call["patient_id"]) or {}
        phone = prefs.get("call_phone")
        if not prefs.get("opted_in") or not phone:
            log.info("Booking SMS (%s) for call %s skipped: no opted-in number", kind, call.get("id"))
            return
        if s.voice_test_allowlist and phone not in s.voice_test_allowlist:
            log.info("Booking SMS (%s) for call %s skipped: number not on VYORA_TEST_NUMBERS", kind, call.get("id"))
            return
        result = await sms.send(phone, body)
    except Exception:  # noqa: BLE001 — never let an SMS break the call record or a booking
        log.exception("Booking SMS (%s) for call %s failed", kind, call.get("id"))
        return
    if result.ok:
        log.info("Booking SMS (%s) for call %s sent (Fast2SMS %s)", kind, call.get("id"), result.request_id)
    else:
        log.warning("Booking SMS (%s) for call %s not sent: %s", kind, call.get("id"), result.error)
    metrics.record(
        event_type="stage", operation=f"sms_{kind}", provider="fast2sms", duration_ms=(time.perf_counter() - t0) * 1000,
        outcome="ok" if result.ok else "error", error_type=None if result.ok else "sms_not_sent", tags=["voice", "sms"],
    )
