"""Feature B: follow-up visit reminder calls (docs/voice-agent/PLAN.md, "Phase B as built").

Two sources, both read fresh on every tick:
  booked     an appointment with status 'followUp' (the patient linked): one call the DAY BEFORE it,
             at the patient's preferred time (10:00 IST if none). Saying the date, time and doctor.
  not booked the follow-up date on the patient's LATEST APPROVED prescription (Critical Rule 1), when
             no appointment is booked from today on: one call 3 days before that date (or the first
             day after the visit, if the date is closer than that). Saying the date only: no time exists.
Each call is planned once (its key names the visit), plus one retry 30 minutes after no answer.
A day with a follow-up call has no medicine-reminder call (medicine_reminders skips it): follow-up wins.

What the call says comes from the wording below and from the doctor, never from an AI:
  * the date and time in words (Indic TTS misreads digits). hi/kn/ta say quarter hours only
    (:00 :15 :30 :45); any other minute is not said in those languages and the call is blocked for staff;
  * the doctor's name as written on the appointment;
  * the doctor's own follow-up instructions from the approved prescription, read as written
    (in the patient's language only from the prescription's approved translation). Over 300 characters,
    or with no approved text in the call's language, the call says instead that the instructions are
    on the prescription.
en wording is final; hi/kn/ta/bn/mr/te/ml are unreviewed DRAFTS and reach patients as they are (the
wording_reviewed gate was removed at the user's request).
"""

import datetime as dt
from dataclasses import dataclass
from typing import Any

from app.core.config import Settings, get_settings
from app.services.medicine_reminders import RETRY_AFTER, _clock, _in_window
from app.services.voice_call_service import CallRequest
from app.services.voice_guards import IST
from app.services.voice_wording import NOT_USED, THIN_SCRIPT_VARIABLES

DAYS_BEFORE_UNBOOKED = 3
MAX_INSTRUCTIONS_READ = 300
# Appointment statuses that count as "booked" (cancelled and closed don't).
BOOKED_STATUSES = ("scheduled", "followUp", "active", "needsReview")

_ONES_EN = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
            "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS_EN = {20: "twenty", 30: "thirty", 40: "forty", 50: "fifty"}
_ORDINAL_EN = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh",
               "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth",
               "twentieth", "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth",
               "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first"]

# Weekdays Monday first, months January first.
_WEEKDAYS = {
    "en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    "hi": ["सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार"],
    "kn": ["ಸೋಮವಾರ", "ಮಂಗಳವಾರ", "ಬುಧವಾರ", "ಗುರುವಾರ", "ಶುಕ್ರವಾರ", "ಶನಿವಾರ", "ಭಾನುವಾರ"],
    "ta": ["திங்கள்கிழமை", "செவ்வாய்க்கிழமை", "புதன்கிழமை", "வியாழக்கிழமை", "வெள்ளிக்கிழமை", "சனிக்கிழமை", "ஞாயிற்றுக்கிழமை"],
    "bn": ["সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার", "রবিবার"],
    "mr": ["सोमवार", "मंगळवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार"],
    "te": ["సోమవారం", "మంగళవారం", "బుధవారం", "గురువారం", "శుక్రవారం", "శనివారం", "ఆదివారం"],
    "ml": ["തിങ്കളാഴ്ച", "ചൊവ്വാഴ്ച", "ബുധനാഴ്ച", "വ്യാഴാഴ്ച", "വെള്ളിയാഴ്ച", "ശനിയാഴ്ച", "ഞായറാഴ്ച"],
}
_MONTHS = {
    "en": ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November",
           "December"],
    "hi": ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
    "kn": ["ಜನವರಿ", "ಫೆಬ್ರವರಿ", "ಮಾರ್ಚ್", "ಏಪ್ರಿಲ್", "ಮೇ", "ಜೂನ್", "ಜುಲೈ", "ಆಗಸ್ಟ್", "ಸೆಪ್ಟೆಂಬರ್", "ಅಕ್ಟೋಬರ್", "ನವೆಂಬರ್", "ಡಿಸೆಂಬರ್"],
    "ta": ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"],
    "bn": ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"],
    "mr": ["जानेवारी", "फेब्रुवारी", "मार्च", "एप्रिल", "मे", "जून", "जुलै", "ऑगस्ट", "सप्टेंबर", "ऑक्टोबर", "नोव्हेंबर", "डिसेंबर"],
    "te": ["జనవరి", "ఫిబ్రవరి", "మార్చి", "ఏప్రిల్", "మే", "జూన్", "జూలై", "ఆగస్టు", "సెప్టెంబర్", "అక్టోబర్", "నవంబర్", "డిసెంబర్"],
    "ml": ["ജനുവരി", "ഫെബ്രുവരി", "മാർച്ച്", "ഏപ്രിൽ", "മേയ്", "ജൂൺ", "ജൂലൈ", "ഓഗസ്റ്റ്", "സെപ്റ്റംബർ", "ഒക്ടോബർ", "നവംബർ", "ഡിസംബർ"],
}
# Day of the month, 1-31 (index 0 unused): hi/mr cardinal, kn/ta/te/ml ordinal, bn the date form (pōlā, dōsrā...).
_DAY = {
    "hi": ["", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ", "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह",
           "सोलह", "सत्रह", "अठारह", "उन्नीस", "बीस", "इक्कीस", "बाईस", "तेईस", "चौबीस", "पच्चीस", "छब्बीस", "सत्ताईस",
           "अट्ठाईस", "उनतीस", "तीस", "इकतीस"],
    "kn": ["", "ಒಂದನೇ", "ಎರಡನೇ", "ಮೂರನೇ", "ನಾಲ್ಕನೇ", "ಐದನೇ", "ಆರನೇ", "ಏಳನೇ", "ಎಂಟನೇ", "ಒಂಬತ್ತನೇ", "ಹತ್ತನೇ", "ಹನ್ನೊಂದನೇ",
           "ಹನ್ನೆರಡನೇ", "ಹದಿಮೂರನೇ", "ಹದಿನಾಲ್ಕನೇ", "ಹದಿನೈದನೇ", "ಹದಿನಾರನೇ", "ಹದಿನೇಳನೇ", "ಹದಿನೆಂಟನೇ", "ಹತ್ತೊಂಬತ್ತನೇ", "ಇಪ್ಪತ್ತನೇ",
           "ಇಪ್ಪತ್ತೊಂದನೇ", "ಇಪ್ಪತ್ತೆರಡನೇ", "ಇಪ್ಪತ್ತಮೂರನೇ", "ಇಪ್ಪತ್ತನಾಲ್ಕನೇ", "ಇಪ್ಪತ್ತೈದನೇ", "ಇಪ್ಪತ್ತಾರನೇ", "ಇಪ್ಪತ್ತೇಳನೇ",
           "ಇಪ್ಪತ್ತೆಂಟನೇ", "ಇಪ್ಪತ್ತೊಂಬತ್ತನೇ", "ಮೂವತ್ತನೇ", "ಮೂವತ್ತೊಂದನೇ"],
    "ta": ["", "ஒன்றாம்", "இரண்டாம்", "மூன்றாம்", "நான்காம்", "ஐந்தாம்", "ஆறாம்", "ஏழாம்", "எட்டாம்", "ஒன்பதாம்", "பத்தாம்",
           "பதினொன்றாம்", "பன்னிரண்டாம்", "பதிமூன்றாம்", "பதினான்காம்", "பதினைந்தாம்", "பதினாறாம்", "பதினேழாம்", "பதினெட்டாம்",
           "பத்தொன்பதாம்", "இருபதாம்", "இருபத்தொன்றாம்", "இருபத்திரண்டாம்", "இருபத்திமூன்றாம்", "இருபத்திநான்காம்",
           "இருபத்தைந்தாம்", "இருபத்தாறாம்", "இருபத்தேழாம்", "இருபத்தெட்டாம்", "இருபத்தொன்பதாம்", "முப்பதாம்", "முப்பத்தொன்றாம்"],
    "bn": ["", "পয়লা", "দোসরা", "তেসরা", "চৌঠা", "পাঁচই", "ছয়ই", "সাতই", "আটই", "নয়ই", "দশই", "এগারোই", "বারোই", "তেরোই",
           "চোদ্দই", "পনেরোই", "ষোলোই", "সতেরোই", "আঠারোই", "উনিশে", "বিশে", "একুশে", "বাইশে", "তেইশে", "চব্বিশে", "পঁচিশে",
           "ছাব্বিশে", "সাতাশে", "আঠাশে", "উনত্রিশে", "তিরিশে", "একত্রিশে"],
    "mr": ["", "एक", "दोन", "तीन", "चार", "पाच", "सहा", "सात", "आठ", "नऊ", "दहा", "अकरा", "बारा", "तेरा", "चौदा", "पंधरा",
           "सोळा", "सतरा", "अठरा", "एकोणीस", "वीस", "एकवीस", "बावीस", "तेवीस", "चोवीस", "पंचवीस", "सव्वीस", "सत्तावीस",
           "अठ्ठावीस", "एकोणतीस", "तीस", "एकतीस"],
    "te": ["", "ఒకటవ", "రెండవ", "మూడవ", "నాలుగవ", "ఐదవ", "ఆరవ", "ఏడవ", "ఎనిమిదవ", "తొమ్మిదవ", "పదవ", "పదకొండవ", "పన్నెండవ",
           "పదమూడవ", "పద్నాలుగవ", "పదిహేనవ", "పదహారవ", "పదిహేడవ", "పద్దెనిమిదవ", "పందొమ్మిదవ", "ఇరవయ్యవ", "ఇరవై ఒకటవ",
           "ఇరవై రెండవ", "ఇరవై మూడవ", "ఇరవై నాలుగవ", "ఇరవై ఐదవ", "ఇరవై ఆరవ", "ఇరవై ఏడవ", "ఇరవై ఎనిమిదవ", "ఇరవై తొమ్మిదవ",
           "ముప్పయ్యవ", "ముప్పై ఒకటవ"],
    "ml": ["", "ഒന്നാം", "രണ്ടാം", "മൂന്നാം", "നാലാം", "അഞ്ചാം", "ആറാം", "ഏഴാം", "എട്ടാം", "ഒൻപതാം", "പത്താം", "പതിനൊന്നാം",
           "പന്ത്രണ്ടാം", "പതിമൂന്നാം", "പതിനാലാം", "പതിനഞ്ചാം", "പതിനാറാം", "പതിനേഴാം", "പതിനെട്ടാം", "പത്തൊൻപതാം", "ഇരുപതാം",
           "ഇരുപത്തിയൊന്നാം", "ഇരുപത്തിരണ്ടാം", "ഇരുപത്തിമൂന്നാം", "ഇരുപത്തിനാലാം", "ഇരുപത്തിയഞ്ചാം", "ഇരുപത്തിയാറാം",
           "ഇരുപത്തിയേഴാം", "ഇരുപത്തിയെട്ടാം", "ഇരുപത്തിയൊൻപതാം", "മുപ്പതാം", "മുപ്പത്തിയൊന്നാം"],
}
# Clock hours 1-12 (index 0 unused), as said with the hour word.
_HOUR = {
    "hi": ["", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ", "दस", "ग्यारह", "बारह"],
    "kn": ["", "ಒಂದು", "ಎರಡು", "ಮೂರು", "ನಾಲ್ಕು", "ಐದು", "ಆರು", "ಏಳು", "ಎಂಟು", "ಒಂಬತ್ತು", "ಹತ್ತು", "ಹನ್ನೊಂದು", "ಹನ್ನೆರಡು"],
    "ta": ["", "ஒரு", "இரண்டு", "மூன்று", "நான்கு", "ஐந்து", "ஆறு", "ஏழு", "எட்டு", "ஒன்பது", "பத்து", "பதினொரு", "பன்னிரண்டு"],
    # bn: the hour with "at" (-টায়/-টোয়/-টেয়): "দশটায়" = at ten.
    "bn": ["", "একটায়", "দুটোয়", "তিনটেয়", "চারটেয়", "পাঁচটায়", "ছটায়", "সাতটায়", "আটটায়", "নটায়", "দশটায়", "এগারোটায়",
           "বারোটায়"],
    "mr": ["", "एक", "दोन", "तीन", "चार", "पाच", "सहा", "सात", "आठ", "नऊ", "दहा", "अकरा", "बारा"],
    # te: 1 is "ఒంటి" before గంట (ఒంటి గంటకు); the rest take గంటలకు.
    "te": ["", "ఒంటి", "రెండు", "మూడు", "నాలుగు", "ఐదు", "ఆరు", "ఏడు", "ఎనిమిది", "తొమ్మిది", "పది", "పదకొండు", "పన్నెండు"],
    # ml: 1 is "ഒരു" before മണി (ഒരു മണിക്ക്).
    "ml": ["", "ഒരു", "രണ്ട്", "മൂന്ന്", "നാല്", "അഞ്ച്", "ആറ്", "ഏഴ്", "എട്ട്", "ഒൻപത്", "പത്ത്", "പതിനൊന്ന്", "പന്ത്രണ്ട്"],
}
# Part of the day: before 12, 12-15, 16-19, 20 on (bn: 18-19 is সন্ধ্যা, see _period).
_PERIOD = {
    "en": ["in the morning", "in the afternoon", "in the evening", "at night"],
    "hi": ["सुबह", "दोपहर", "शाम", "रात"],
    "kn": ["ಬೆಳಿಗ್ಗೆ", "ಮಧ್ಯಾಹ್ನ", "ಸಂಜೆ", "ರಾತ್ರಿ"],
    "ta": ["காலை", "மதியம்", "மாலை", "இரவு"],
    "bn": ["সকাল", "দুপুর", "বিকেল", "রাত"],
    "mr": ["सकाळी", "दुपारी", "संध्याकाळी", "रात्री"],
    "te": ["ఉదయం", "మధ్యాహ్నం", "సాయంత్రం", "రాత్రి"],
    "ml": ["രാവിലെ", "ഉച്ചയ്ക്ക്", "വൈകുന്നേരം", "രാത്രി"],
}
# Quarter-hour minutes 15, 30, 45 for kn, ta, te and ml.
_MINUTES = {
    "kn": {15: "ಹದಿನೈದು", 30: "ಮೂವತ್ತು", 45: "ನಲವತ್ತೈದು"},
    "ta": {15: "பதினைந்து", 30: "முப்பது", 45: "நாற்பத்தைந்து"},
    "te": {15: "పదిహేను", 30: "ముప్పై", 45: "నలభై ఐదు"},
    "ml": {15: "പതിനഞ്ച്", 30: "മുപ്പത്", 45: "നാൽപ്പത്തിയഞ്ച്"},
}

_WORDS: dict[str, dict[str, str]] = {
    "en": {
        "purpose_label": "a reminder about your follow-up visit",
        "booked": "Your follow-up visit with {doctor} is on {when}.",
        "not_booked": "{doctor} asked you to come back for a follow-up visit on {when}. No time has been booked for you yet.",
        "instructions": "The doctor's instructions for this visit: {text}",
        "instructions_on_paper": "The doctor has written instructions for this visit on your prescription. Please read them before you come.",
        "question_booked": "Will you be able to come at that time?",
        "question_not_booked": "Will you be able to come on that day?",
        "closing": "Thank you. If you cannot come then, the clinic will contact you about another time. Goodbye.",
    },
    "hi": {
        "purpose_label": "फ़ॉलो-अप मुलाक़ात की याद",
        "booked": "{doctor} के साथ आपकी फ़ॉलो-अप मुलाक़ात {when} है।",
        "not_booked": "{doctor} ने आपको {when} को फ़ॉलो-अप के लिए दोबारा आने को कहा है। अभी आपके लिए कोई समय बुक नहीं हुआ है।",
        "instructions": "इस मुलाक़ात के लिए डॉक्टर के निर्देश: {text}",
        "instructions_on_paper": "डॉक्टर ने इस मुलाक़ात के लिए निर्देश आपके पर्चे पर लिखे हैं। कृपया आने से पहले उन्हें पढ़ लें।",
        "question_booked": "क्या आप उस समय आ पाएँगे?",
        "question_not_booked": "क्या आप उस दिन आ पाएँगे?",
        "closing": "धन्यवाद। अगर आप तब नहीं आ सकते, तो क्लिनिक आपसे दूसरे समय के लिए संपर्क करेगा। नमस्ते।",
    },
    "kn": {
        "purpose_label": "ಮುಂದಿನ ಭೇಟಿಯ ನೆನಪಿಸುವಿಕೆ",
        "booked": "{doctor} ಅವರೊಂದಿಗೆ ನಿಮ್ಮ ಮುಂದಿನ ಭೇಟಿ {when} ಇದೆ.",
        "not_booked": "{doctor} ಅವರು ನಿಮ್ಮನ್ನು {when} ಮತ್ತೆ ಬರಲು ಹೇಳಿದ್ದಾರೆ. ನಿಮಗಾಗಿ ಇನ್ನೂ ಯಾವುದೇ ಸಮಯ ಬುಕ್ ಆಗಿಲ್ಲ.",
        "instructions": "ಈ ಭೇಟಿಗಾಗಿ ವೈದ್ಯರ ಸೂಚನೆಗಳು: {text}",
        "instructions_on_paper": "ಈ ಭೇಟಿಗಾಗಿ ವೈದ್ಯರು ನಿಮ್ಮ ಪ್ರಿಸ್ಕ್ರಿಪ್ಷನ್‌ನಲ್ಲಿ ಸೂಚನೆಗಳನ್ನು ಬರೆದಿದ್ದಾರೆ. ಬರುವ ಮೊದಲು ದಯವಿಟ್ಟು ಅವುಗಳನ್ನು ಓದಿ.",
        "question_booked": "ಆ ಸಮಯಕ್ಕೆ ನೀವು ಬರಲು ಸಾಧ್ಯವೇ?",
        "question_not_booked": "ಆ ದಿನ ನೀವು ಬರಲು ಸಾಧ್ಯವೇ?",
        "closing": "ಧನ್ಯವಾದಗಳು. ನೀವು ಆಗ ಬರಲು ಆಗದಿದ್ದರೆ, ಕ್ಲಿನಿಕ್ ಬೇರೆ ಸಮಯಕ್ಕಾಗಿ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತದೆ. ನಮಸ್ಕಾರ.",
    },
    "ta": {
        "purpose_label": "மறு பரிசோதனை நினைவூட்டல்",
        "booked": "{doctor} அவர்களுடன் உங்கள் மறு பரிசோதனை {when} உள்ளது.",
        "not_booked": "{doctor} அவர்கள் உங்களை {when} மீண்டும் வரச் சொல்லியுள்ளார். உங்களுக்கு இன்னும் நேரம் பதிவு செய்யப்படவில்லை.",
        "instructions": "இந்த வருகைக்கான மருத்துவரின் அறிவுரைகள்: {text}",
        "instructions_on_paper": "இந்த வருகைக்கான அறிவுரைகளை மருத்துவர் உங்கள் மருந்துச் சீட்டில் எழுதியுள்ளார். வருவதற்கு முன் அவற்றைப் படியுங்கள்.",
        "question_booked": "அந்த நேரத்தில் உங்களால் வர முடியுமா?",
        "question_not_booked": "அந்த நாளில் உங்களால் வர முடியுமா?",
        "closing": "நன்றி. அப்போது வர முடியாவிட்டால், வேறு நேரத்திற்காக கிளினிக் உங்களைத் தொடர்பு கொள்ளும். வணக்கம்.",
    },
    "bn": {
        "purpose_label": "ফলো-আপ ভিজিটের রিমাইন্ডার",
        "booked": "{doctor}-এর সঙ্গে আপনার ফলো-আপ ভিজিট {when}।",
        "not_booked": "{doctor} আপনাকে {when} ফলো-আপের জন্য আবার আসতে বলেছেন। এখনও আপনার জন্য কোনো সময় বুক করা হয়নি।",
        "instructions": "এই ভিজিটের জন্য ডাক্তারের নির্দেশ: {text}",
        "instructions_on_paper": "ডাক্তার এই ভিজিটের নির্দেশ আপনার প্রেসক্রিপশনে লিখে দিয়েছেন। আসার আগে অনুগ্রহ করে সেগুলি পড়ে নিন।",
        "question_booked": "আপনি কি ওই সময়ে আসতে পারবেন?",
        "question_not_booked": "আপনি কি ওই দিন আসতে পারবেন?",
        "closing": "ধন্যবাদ। আপনি তখন আসতে না পারলে, ক্লিনিক অন্য সময়ের জন্য আপনার সঙ্গে যোগাযোগ করবে। নমস্কার।",
    },
    "mr": {
        "purpose_label": "फॉलो-अप भेटीच्या आठवणी",
        "booked": "{doctor} यांच्यासोबत तुमची फॉलो-अप भेट {when} आहे.",
        "not_booked": "{doctor} यांनी तुम्हाला {when} रोजी फॉलो-अपसाठी पुन्हा यायला सांगितले आहे. तुमच्यासाठी अजून कोणतीही वेळ बुक केलेली नाही.",
        "instructions": "या भेटीसाठी डॉक्टरांच्या सूचना: {text}",
        "instructions_on_paper": "डॉक्टरांनी या भेटीसाठीच्या सूचना तुमच्या प्रिस्क्रिप्शनवर लिहिल्या आहेत. कृपया येण्यापूर्वी त्या वाचा.",
        "question_booked": "तुम्ही त्या वेळी येऊ शकाल का?",
        "question_not_booked": "तुम्ही त्या दिवशी येऊ शकाल का?",
        "closing": "धन्यवाद. तुम्हाला तेव्हा येता आले नाही, तर क्लिनिक दुसऱ्या वेळेसाठी तुमच्याशी संपर्क करेल. नमस्कार.",
    },
    "te": {
        "purpose_label": "ఫాలో-అప్ విజిట్ రిమైండర్",
        "booked": "{doctor} గారితో మీ ఫాలో-అప్ విజిట్ {when} ఉంది.",
        "not_booked": "{doctor} గారు మిమ్మల్ని {when} ఫాలో-అప్ కోసం మళ్ళీ రమ్మని చెప్పారు. మీ కోసం ఇంకా ఏ సమయమూ బుక్ చేయలేదు.",
        "instructions": "ఈ విజిట్ కోసం డాక్టర్ సూచనలు: {text}",
        "instructions_on_paper": "ఈ విజిట్ కోసం డాక్టర్ సూచనలను మీ ప్రిస్క్రిప్షన్‌లో రాశారు. దయచేసి రాకముందు వాటిని చదవండి.",
        "question_booked": "ఆ సమయానికి మీరు రాగలరా?",
        "question_not_booked": "ఆ రోజు మీరు రాగలరా?",
        "closing": "ధన్యవాదాలు. మీరు అప్పుడు రాలేకపోతే, క్లినిక్ వేరే సమయం కోసం మిమ్మల్ని సంప్రదిస్తుంది. నమస్కారం.",
    },
    "ml": {
        "purpose_label": "ഫോളോ-അപ്പ് സന്ദർശനത്തിന്റെ ഓർമ്മപ്പെടുത്തൽ",
        "booked": "{doctor}-നെ കാണാനുള്ള നിങ്ങളുടെ ഫോളോ-അപ്പ് സന്ദർശനം {when} ആണ്.",
        "not_booked": "{doctor} നിങ്ങളോട് {when} ഫോളോ-അപ്പിനായി വീണ്ടും വരാൻ പറഞ്ഞിട്ടുണ്ട്. നിങ്ങൾക്കായി ഇതുവരെ സമയം ബുക്ക് ചെയ്തിട്ടില്ല.",
        "instructions": "ഈ സന്ദർശനത്തിനുള്ള ഡോക്ടറുടെ നിർദ്ദേശങ്ങൾ: {text}",
        "instructions_on_paper": "ഈ സന്ദർശനത്തിനുള്ള നിർദ്ദേശങ്ങൾ ഡോക്ടർ നിങ്ങളുടെ കുറിപ്പടിയിൽ എഴുതിയിട്ടുണ്ട്. വരുന്നതിന് മുമ്പ് ദയവായി അവ വായിക്കുക.",
        "question_booked": "ആ സമയത്ത് നിങ്ങൾക്ക് വരാൻ കഴിയുമോ?",
        "question_not_booked": "ആ ദിവസം നിങ്ങൾക്ക് വരാൻ കഴിയുമോ?",
        "closing": "നന്ദി. അപ്പോൾ വരാൻ കഴിയില്ലെങ്കിൽ, മറ്റൊരു സമയത്തിനായി ക്ലിനിക്ക് നിങ്ങളെ ബന്ധപ്പെടും. നമസ്കാരം.",
    },
}
FOLLOW_UP_LANGUAGES = frozenset(_WORDS)


class NotSayable(ValueError):
    """A time this language's wording can't say in words (all but en: quarter hours only)."""


# ---- dates and times in words ----


def _en_number(n: int) -> str:
    if n < 20:
        return _ONES_EN[n]
    tens, ones = divmod(n, 10)
    return _TENS_EN[tens * 10] + (f"-{_ONES_EN[ones]}" if ones else "")


def date_words(day: dt.date, language: str) -> str:
    weekday, month = _WEEKDAYS[language][day.weekday()], _MONTHS[language][day.month - 1]
    if language == "en":
        return f"{weekday}, the {_ORDINAL_EN[day.day]} of {month}"
    if language == "hi":
        return f"{weekday}, {_DAY['hi'][day.day]} {month}"
    if language in ("bn", "mr"):
        return f"{weekday}, {_DAY[language][day.day]} {month}"
    if language == "kn":
        return f"{weekday}, {month} {_DAY['kn'][day.day]} ತಾರೀಖು"
    if language == "te":
        return f"{weekday}, {month} {_DAY['te'][day.day]} తేదీ"
    if language == "ml":
        return f"{weekday}, {month} {_DAY['ml'][day.day]} തീയതി"
    return f"{weekday}, {month} {_DAY['ta'][day.day]} தேதி"


def _period(hour: int, language: str) -> str:
    if language == "bn" and 18 <= hour < 20:
        return "সন্ধ্যা"
    index = 0 if hour < 12 else 1 if hour < 16 else 2 if hour < 20 else 3
    return _PERIOD[language][index]


def time_words(t: dt.time, language: str) -> str:
    """'at ten thirty in the morning'; raises NotSayable for minutes the other languages can't say."""
    hour12 = t.hour % 12 or 12
    if language == "en":
        if t.hour == 12 and t.minute == 0:
            return "at twelve noon"
        if t.minute == 0:
            clock = f"{_en_number(hour12)} o'clock"
        elif t.minute < 10:
            clock = f"{_en_number(hour12)} oh {_en_number(t.minute)}"
        else:
            clock = f"{_en_number(hour12)} {_en_number(t.minute)}"
        return f"at {clock} {_period(t.hour, 'en')}"
    if t.minute not in (0, 15, 30, 45) or t.second:
        raise NotSayable(f"{t:%H:%M} can't be said in this language's wording yet (quarter hours only)")
    period = _period(t.hour, language)
    if language == "hi":
        hours = _HOUR["hi"]
        if t.minute == 0:
            clock = f"{hours[hour12]} बजे"
        elif t.minute == 15:
            clock = f"सवा {hours[hour12]} बजे"
        elif t.minute == 30:
            clock = {1: "डेढ़ बजे", 2: "ढाई बजे"}.get(hour12, f"साढ़े {hours[hour12]} बजे")
        else:
            clock = f"पौने {hours[hour12 % 12 + 1]} बजे"
        return f"{period} {clock}"
    if language == "bn":
        hours = _HOUR["bn"]
        if t.minute == 0:
            clock = hours[hour12]
        elif t.minute == 15:
            clock = f"সোয়া {hours[hour12]}"
        elif t.minute == 30:
            clock = {1: "দেড়টায়", 2: "আড়াইটায়"}.get(hour12, f"সাড়ে {hours[hour12]}")
        else:
            clock = f"পৌনে {hours[hour12 % 12 + 1]}"
        return f"{period} {clock}"
    if language == "mr":
        hours = _HOUR["mr"]
        if t.minute == 0:
            clock = hours[hour12]
        elif t.minute == 15:
            clock = f"सव्वा{hours[hour12]}"
        elif t.minute == 30:
            clock = {1: "दीड", 2: "अडीच"}.get(hour12, f"साडे{hours[hour12]}")
        else:
            clock = f"पावणे{hours[hour12 % 12 + 1]}"
        return f"{period} {clock} वाजता"
    if language == "te":
        hour = _HOUR["te"][hour12]
        if t.minute == 0:
            return f"{period} {hour} గంటకు" if hour12 == 1 else f"{period} {hour} గంటలకు"
        joint = "గంట" if hour12 == 1 else "గంటల"
        return f"{period} {hour} {joint} {_MINUTES['te'][t.minute]} నిమిషాలకు"
    if language == "ml":
        hour = _HOUR["ml"][hour12]
        return f"{period} {hour} മണിക്ക്" if t.minute == 0 else f"{period} {hour} മണി {_MINUTES['ml'][t.minute]} മിനിറ്റിന്"
    if language == "kn":
        hour = _HOUR["kn"][hour12]
        return f"{period} {hour} ಗಂಟೆಗೆ" if t.minute == 0 else f"{period} {hour} ಗಂಟೆ {_MINUTES['kn'][t.minute]} ನಿಮಿಷಕ್ಕೆ"
    hour = _HOUR["ta"][hour12]
    return f"{period} {hour} மணிக்கு" if t.minute == 0 else f"{period} {hour} மணி {_MINUTES['ta'][t.minute]} நிமிடத்திற்கு"


def when_words(day: dt.date, at: dt.time | None, language: str) -> str:
    if at is None:
        return date_words(day, language)
    if language == "hi":
        return f"{date_words(day, 'hi')} को {time_words(at, 'hi')}"
    if language == "mr":
        return f"{date_words(day, 'mr')} रोजी {time_words(at, 'mr')}"
    return f"{date_words(day, language)}, {time_words(at, language)}"


# ---- the call's custom_args ----


def follow_up_args(
    language: str,
    *,
    day: dt.date,
    at: dt.time | None,
    doctor: str,
    instructions: str | None,
    instructions_elsewhere: bool,
    clinic_name: str,
    patient_name: str,
) -> dict[str, str]:
    """custom_args for the thin-script agent. `instructions` is the doctor's text in this language (read
    as written); `instructions_elsewhere` means there are instructions this call can't read out.
    Raises KeyError for a language without wording and NotSayable for a time it can't say."""
    words = _WORDS[language]
    booked = at is not None
    parts = [words["booked" if booked else "not_booked"].format(doctor=doctor.strip(), when=when_words(day, at, language))]
    text = (instructions or "").strip()
    if text and len(text) <= MAX_INSTRUCTIONS_READ:
        parts.append(words["instructions"].format(text=text))
    elif text or instructions_elsewhere:
        parts.append(words["instructions_on_paper"])
    args = {
        "name": patient_name,
        "clinic_name": clinic_name or "Samvad",
        "purpose_label": words["purpose_label"],
        "message": " ".join(parts),
        "question": words["question_booked" if booked else "question_not_booked"],
        "closing": words["closing"],
    }
    return {key: (args.get(key) or NOT_USED) for key in THIN_SCRIPT_VARIABLES}


# ---- the planner ----


@dataclass(frozen=True)
class Visit:
    patient_id: str
    day: dt.date
    at: dt.time | None  # None: nothing booked, only the prescription's follow-up date
    doctor: str
    key: str
    appointment_id: str | None
    prescription: dict[str, Any] | None  # the latest approved prescription (instructions)
    source_version: int | None


def _instructions(rx: dict[str, Any] | None, language: str) -> tuple[str | None, bool]:
    """(text to read in `language`, whether there are instructions it can't read)."""
    if not rx or not (rx.get("follow_up_instructions") or "").strip():
        return None, False
    if language == "en":
        return rx["follow_up_instructions"], False
    translated = next(
        (t.get("follow_up_instructions") for t in rx.get("prescription_translations") or [] if t.get("language") == language), None
    )
    return (translated, False) if translated and translated.strip() else (None, True)


def _approved(rx: dict[str, Any]) -> dt.datetime:
    return dt.datetime.fromisoformat(rx["approved_at"])


def _approved_on(rx: dict[str, Any]) -> dt.date:
    return _approved(rx).astimezone(IST).date()


async def plan_follow_up_reminders(store: Any, now: dt.datetime, *, settings: Settings | None = None) -> list[CallRequest]:
    """Follow-up calls due now (planner for the tick)."""
    s = settings or get_settings()
    now_ist = now.astimezone(IST)
    if not _in_window(now_ist, s):
        return []
    today = now_ist.date()
    patients = [
        p for p in await store.follow_up_patients()
        if _clock(p.get("preferred_time")) <= now_ist.time().replace(tzinfo=None)
    ]
    if not patients:
        return []
    ids = [p["patient_id"] for p in patients]

    upcoming: dict[str, list[dict[str, Any]]] = {}
    for a in await store.upcoming_appointments(ids, today):
        upcoming.setdefault(a["patient_id"], []).append(a)
    latest: dict[str, dict[str, Any]] = {}
    for rx in await store.follow_up_prescriptions(ids):
        pid = (rx.get("appointments") or {}).get("patient_id")
        if pid and (pid not in latest or _approved(rx) > _approved(latest[pid])):
            latest[pid] = rx

    visits: dict[str, Visit] = {}
    for p in patients:
        pid = p["patient_id"]
        rx = latest.get(pid)
        booked = [a for a in upcoming.get(pid, []) if a.get("status") in BOOKED_STATUSES]
        tomorrow = [
            a for a in booked
            if a.get("status") == "followUp" and dt.date.fromisoformat(a["appointment_date"]) == today + dt.timedelta(days=1)
        ]
        if tomorrow:
            a = min(tomorrow, key=lambda a: a["start_time"])
            at = dt.time.fromisoformat(a["start_time"])
            visits[pid] = Visit(
                patient_id=pid, day=today + dt.timedelta(days=1), at=at, doctor=a["doctor_name"],
                key=f"B:appt:{a['id']}:{a['appointment_date']}T{at:%H:%M}", appointment_id=a["id"],
                # Instructions only from a prescription written at an EARLIER visit.
                prescription=rx if rx and (rx.get("appointments") or {}).get("id") != a["id"] else None,
                source_version=None,
            )
        elif rx and rx.get("follow_up_date") and not booked:
            day = dt.date.fromisoformat(rx["follow_up_date"])
            if 1 <= (day - today).days <= DAYS_BEFORE_UNBOOKED and today > _approved_on(rx):
                visits[pid] = Visit(
                    patient_id=pid, day=day, at=None, doctor=(rx.get("appointments") or {}).get("doctor_name") or "",
                    key=f"B:rx:{rx['id']}:v{rx['version']}:{day.isoformat()}", appointment_id=None, prescription=rx,
                    source_version=int(rx["version"]),
                )
    if not visits:
        return []

    earlier = {c["idempotency_key"]: c for c in await store.calls_by_keys(
        [k for v in visits.values() for k in (v.key, f"{v.key}:retry")]
    )}
    requests = []
    for p in patients:
        visit = visits.get(p["patient_id"])
        if visit is None:
            continue
        key = visit.key
        if (first := earlier.get(key)) is not None:
            # One retry, 30 minutes after a call nobody answered.
            finished = first.get("completed_at")
            if first.get("status") != "no_answer" or f"{key}:retry" in earlier or not finished:
                continue
            if dt.datetime.fromisoformat(finished) + RETRY_AFTER > now:
                continue
            key = f"{key}:retry"
        requests.append(_request(p, visit, key, s))
    return requests


def _request(p: dict[str, Any], visit: Visit, key: str, s: Settings) -> CallRequest:
    language = p.get("call_language") or ""
    problem, args = None, {}
    if language not in FOLLOW_UP_LANGUAGES:
        problem = "No follow-up wording in this language yet: the clinic should call"
    elif not visit.doctor.strip():
        problem = "The doctor's name is missing: the clinic should call"
    else:
        text, elsewhere = _instructions(visit.prescription, language)
        try:
            args = follow_up_args(
                language, day=visit.day, at=visit.at, doctor=visit.doctor, instructions=text, instructions_elsewhere=elsewhere,
                clinic_name=s.clinic_name, patient_name=(p.get("patients") or {}).get("full_name") or "",
            )
        except NotSayable as exc:
            problem = f"{exc}: the clinic should call"
    return CallRequest(
        purpose="follow_up",
        idempotency_key=key,
        language=language,
        phone=p["call_phone"],
        custom_args=args,
        patient_id=p["patient_id"],
        source_version=visit.source_version,
        source_problem=problem,
        appointment_id=visit.appointment_id,
        follow_up_date=visit.day.isoformat(),
        follow_up_time=visit.at.strftime("%H:%M") if visit.at else None,
        doctor_name=visit.doctor.strip()[:80] or None,
    )
