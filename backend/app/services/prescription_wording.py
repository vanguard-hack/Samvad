"""Fixed wording for prescriptions: the coded parts in English, Hindi, Kannada and Tamil.

Frequency, duration and route are codes the doctor picks, so they print from this table and
are never machine translated. Review changes with a native speaker: patients act on them.
"""

from app.schemas.prescriptions import MedicineFields

FREQUENCY: dict[str, dict[str, str]] = {
    "once": {"en": "Once only", "hi": "केवल एक बार", "kn": "ಒಮ್ಮೆ ಮಾತ್ರ", "ta": "ஒரு முறை மட்டும்"},
    "onceDaily": {"en": "Once a day", "hi": "दिन में 1 बार", "kn": "ದಿನಕ್ಕೆ 1 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 1 முறை"},
    "twiceDaily": {"en": "2 times a day", "hi": "दिन में 2 बार", "kn": "ದಿನಕ್ಕೆ 2 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 2 முறை"},
    "threeTimesDaily": {"en": "3 times a day", "hi": "दिन में 3 बार", "kn": "ದಿನಕ್ಕೆ 3 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 3 முறை"},
    "fourTimesDaily": {"en": "4 times a day", "hi": "दिन में 4 बार", "kn": "ದಿನಕ್ಕೆ 4 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 4 முறை"},
    "every4Hours": {"en": "Every 4 hours", "hi": "हर 4 घंटे में", "kn": "ಪ್ರತಿ 4 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "4 மணி நேரத்திற்கு ஒரு முறை"},
    "every6Hours": {"en": "Every 6 hours", "hi": "हर 6 घंटे में", "kn": "ಪ್ರತಿ 6 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "6 மணி நேரத்திற்கு ஒரு முறை"},
    "every8Hours": {"en": "Every 8 hours", "hi": "हर 8 घंटे में", "kn": "ಪ್ರತಿ 8 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "8 மணி நேரத்திற்கு ஒரு முறை"},
    "every12Hours": {"en": "Every 12 hours", "hi": "हर 12 घंटे में", "kn": "ಪ್ರತಿ 12 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "12 மணி நேரத்திற்கு ஒரு முறை"},
    "morning": {"en": "Every morning", "hi": "रोज़ सुबह", "kn": "ಪ್ರತಿದಿನ ಬೆಳಿಗ್ಗೆ", "ta": "தினமும் காலை"},
    "bedtime": {"en": "Every night at bedtime", "hi": "रोज़ रात सोते समय", "kn": "ಪ್ರತಿದಿನ ರಾತ್ರಿ ಮಲಗುವಾಗ", "ta": "தினமும் இரவு தூங்கும் முன்"},
    "alternateDays": {"en": "Every other day", "hi": "एक दिन छोड़कर", "kn": "ಒಂದು ದಿನ ಬಿಟ್ಟು ಒಂದು ದಿನ", "ta": "ஒரு நாள் விட்டு ஒரு நாள்"},
    "weekly": {"en": "Once a week", "hi": "हफ़्ते में 1 बार", "kn": "ವಾರಕ್ಕೆ 1 ಬಾರಿ", "ta": "வாரத்திற்கு 1 முறை"},
    "asNeeded": {"en": "Only when needed", "hi": "केवल ज़रूरत होने पर", "kn": "ಅಗತ್ಯವಿದ್ದಾಗ ಮಾತ್ರ", "ta": "தேவைப்படும் போது மட்டும்"},
}
ROUTE: dict[str, dict[str, str]] = {
    "oral": {"en": "By mouth", "hi": "मुँह से", "kn": "ಬಾಯಿಯ ಮೂಲಕ", "ta": "வாய் வழியாக"},
    "sublingual": {"en": "Under the tongue", "hi": "जीभ के नीचे", "kn": "ನಾಲಿಗೆಯ ಕೆಳಗೆ", "ta": "நாக்கின் கீழ்"},
    "topical": {"en": "On the skin", "hi": "त्वचा पर", "kn": "ಚರ್ಮದ ಮೇಲೆ", "ta": "தோலின் மேல்"},
    "inhalation": {"en": "Inhaled", "hi": "साँस से खींचकर", "kn": "ಉಸಿರಿನ ಮೂಲಕ", "ta": "மூச்சு வழியாக உள்ளிழுத்து"},
    "nasal": {"en": "In the nose", "hi": "नाक में", "kn": "ಮೂಗಿನಲ್ಲಿ", "ta": "மூக்கில்"},
    "eye": {"en": "In the eye", "hi": "आँख में", "kn": "ಕಣ್ಣಿನಲ್ಲಿ", "ta": "கண்ணில்"},
    "ear": {"en": "In the ear", "hi": "कान में", "kn": "ಕಿವಿಯಲ್ಲಿ", "ta": "காதில்"},
    "intravenous": {"en": "Injection into a vein", "hi": "नस में इंजेक्शन", "kn": "ರಕ್ತನಾಳಕ್ಕೆ ಚುಚ್ಚುಮದ್ದು", "ta": "நரம்பு வழி ஊசி"},
    "intramuscular": {"en": "Injection into a muscle", "hi": "मांसपेशी में इंजेक्शन", "kn": "ಸ್ನಾಯುವಿಗೆ ಚುಚ್ಚುಮದ್ದು", "ta": "தசை வழி ஊசி"},
    "subcutaneous": {"en": "Injection under the skin", "hi": "त्वचा के नीचे इंजेक्शन", "kn": "ಚರ್ಮದ ಕೆಳಗೆ ಚುಚ್ಚುಮದ್ದು", "ta": "தோலுக்கு அடியில் ஊசி"},
    "rectal": {"en": "Into the rectum", "hi": "गुदा मार्ग से", "kn": "ಗುದದ್ವಾರದ ಮೂಲಕ", "ta": "மலக்குடல் வழியாக"},
    "vaginal": {"en": "Into the vagina", "hi": "योनि मार्ग से", "kn": "ಯೋನಿಯ ಮೂಲಕ", "ta": "யோனி வழியாக"},
}
_UNITS: dict[str, dict[str, tuple[str, str]]] = {  # (one, many)
    "days": {"en": ("day", "days"), "hi": ("दिन", "दिन"), "kn": ("ದಿನ", "ದಿನಗಳು"), "ta": ("நாள்", "நாட்கள்")},
    "weeks": {"en": ("week", "weeks"), "hi": ("हफ़्ता", "हफ़्ते"), "kn": ("ವಾರ", "ವಾರಗಳು"), "ta": ("வாரம்", "வாரங்கள்")},
    "months": {"en": ("month", "months"), "hi": ("महीना", "महीने"), "kn": ("ತಿಂಗಳು", "ತಿಂಗಳುಗಳು"), "ta": ("மாதம்", "மாதங்கள்")},
}
_OPEN: dict[str, dict[str, str]] = {
    "singleDose": {"en": "Single dose", "hi": "केवल एक खुराक", "kn": "ಒಂದೇ ಡೋಸ್", "ta": "ஒரே ஒரு டோஸ்"},
    "untilReview": {"en": "Until the next review", "hi": "अगली जाँच तक", "kn": "ಮುಂದಿನ ತಪಾಸಣೆಯವರೆಗೆ", "ta": "அடுத்த பரிசோதனை வரை"},
    "longTerm": {"en": "Long term", "hi": "लंबे समय तक", "kn": "ದೀರ್ಘಕಾಲ", "ta": "நீண்ட காலம்"},
}
LABELS: dict[str, dict[str, str]] = {
    "hi": {
        "language": "हिन्दी (Hindi)", "title": "पर्चा", "medicine": "दवा", "dosage": "खुराक", "frequency": "कितनी बार", "duration": "कितने समय तक",
        "route": "कैसे लें", "instructions": "निर्देश", "medicines": "दवाइयाँ", "doctor_notes": "डॉक्टर के नोट्स", "follow_up": "फ़ॉलो-अप", "note": "नोट",
    },
    "kn": {
        "language": "ಕನ್ನಡ (Kannada)", "title": "ಔಷಧಿ ಚೀಟಿ", "medicine": "ಔಷಧಿ", "dosage": "ಪ್ರಮಾಣ", "frequency": "ಎಷ್ಟು ಬಾರಿ", "duration": "ಎಷ್ಟು ಕಾಲ",
        "route": "ತೆಗೆದುಕೊಳ್ಳುವ ವಿಧಾನ", "instructions": "ಸೂಚನೆಗಳು", "medicines": "ಔಷಧಿಗಳು", "doctor_notes": "ವೈದ್ಯರ ಟಿಪ್ಪಣಿಗಳು", "follow_up": "ಫಾಲೋ-ಅಪ್", "note": "ಟಿಪ್ಪಣಿ",
    },
    "ta": {
        "language": "தமிழ் (Tamil)", "title": "மருந்துச் சீட்டு", "medicine": "மருந்து", "dosage": "அளவு", "frequency": "எத்தனை முறை", "duration": "எவ்வளவு காலம்",
        "route": "எடுக்கும் முறை", "instructions": "அறிவுறுத்தல்கள்", "medicines": "மருந்துகள்", "doctor_notes": "மருத்துவரின் குறிப்புகள்", "follow_up": "தொடர் பரிசோதனை", "note": "குறிப்பு",
    },
}


def frequency(m: MedicineFields, language: str) -> str:
    """Fixed wording; for 'other' the doctor's own words (English only: translations are stored)."""
    return m.frequency_other or "" if m.frequency == "other" else FREQUENCY[m.frequency][language]


def route(m: MedicineFields, language: str) -> str:
    return m.route_other or "" if m.route == "other" else ROUTE[m.route][language]


def duration(m: MedicineFields, language: str) -> str:
    if m.duration_unit in _OPEN:
        return _OPEN[m.duration_unit][language]
    one, many = _UNITS[m.duration_unit][language]
    return f"{m.duration_value} {one if m.duration_value == 1 else many}"
