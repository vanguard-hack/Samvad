"""Fixed wording for prescriptions: the coded parts in English, Hindi, Kannada and Tamil, plus
Bengali, Marathi and Telugu (used by phone calls only: no printed labels yet; unreviewed drafts).

Frequency, duration and route are codes the doctor picks, so they print from this table and
are never machine translated. Review changes with a native speaker: patients act on them.
"""

from app.schemas.prescriptions import MedicineFields

FREQUENCY: dict[str, dict[str, str]] = {
    "once": {"en": "Once only", "hi": "केवल एक बार", "kn": "ಒಮ್ಮೆ ಮಾತ್ರ", "ta": "ஒரு முறை மட்டும்", "bn": "শুধু একবার", "mr": "फक्त एकदा", "te": "ఒక్కసారి మాత్రమే", "ml": "ഒരു തവണ മാത്രം"},
    "onceDaily": {"en": "Once a day", "hi": "दिन में 1 बार", "kn": "ದಿನಕ್ಕೆ 1 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 1 முறை", "bn": "দিনে 1 বার", "mr": "दिवसातून 1 वेळा", "te": "రోజుకు 1 సారి", "ml": "ദിവസം 1 തവണ"},
    "twiceDaily": {"en": "2 times a day", "hi": "दिन में 2 बार", "kn": "ದಿನಕ್ಕೆ 2 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 2 முறை", "bn": "দিনে 2 বার", "mr": "दिवसातून 2 वेळा", "te": "రోజుకు 2 సార్లు", "ml": "ദിവസം 2 തവണ"},
    "threeTimesDaily": {"en": "3 times a day", "hi": "दिन में 3 बार", "kn": "ದಿನಕ್ಕೆ 3 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 3 முறை", "bn": "দিনে 3 বার", "mr": "दिवसातून 3 वेळा", "te": "రోజుకు 3 సార్లు", "ml": "ദിവസം 3 തവണ"},
    "fourTimesDaily": {"en": "4 times a day", "hi": "दिन में 4 बार", "kn": "ದಿನಕ್ಕೆ 4 ಬಾರಿ", "ta": "ஒரு நாளைக்கு 4 முறை", "bn": "দিনে 4 বার", "mr": "दिवसातून 4 वेळा", "te": "రోజుకు 4 సార్లు", "ml": "ദിവസം 4 തവണ"},
    "every4Hours": {"en": "Every 4 hours", "hi": "हर 4 घंटे में", "kn": "ಪ್ರತಿ 4 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "4 மணி நேரத்திற்கு ஒரு முறை", "bn": "প্রতি 4 ঘণ্টা অন্তর", "mr": "दर 4 तासांनी", "te": "ప్రతి 4 గంటలకు ఒకసారి", "ml": "ഓരോ 4 മണിക്കൂറിലും"},
    "every6Hours": {"en": "Every 6 hours", "hi": "हर 6 घंटे में", "kn": "ಪ್ರತಿ 6 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "6 மணி நேரத்திற்கு ஒரு முறை", "bn": "প্রতি 6 ঘণ্টা অন্তর", "mr": "दर 6 तासांनी", "te": "ప్రతి 6 గంటలకు ఒకసారి", "ml": "ഓരോ 6 മണിക്കൂറിലും"},
    "every8Hours": {"en": "Every 8 hours", "hi": "हर 8 घंटे में", "kn": "ಪ್ರತಿ 8 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "8 மணி நேரத்திற்கு ஒரு முறை", "bn": "প্রতি 8 ঘণ্টা অন্তর", "mr": "दर 8 तासांनी", "te": "ప్రతి 8 గంటలకు ఒకసారి", "ml": "ഓരോ 8 മണിക്കൂറിലും"},
    "every12Hours": {"en": "Every 12 hours", "hi": "हर 12 घंटे में", "kn": "ಪ್ರತಿ 12 ಗಂಟೆಗೆ ಒಮ್ಮೆ", "ta": "12 மணி நேரத்திற்கு ஒரு முறை", "bn": "প্রতি 12 ঘণ্টা অন্তর", "mr": "दर 12 तासांनी", "te": "ప్రతి 12 గంటలకు ఒకసారి", "ml": "ഓരോ 12 മണിക്കൂറിലും"},
    "morning": {"en": "Every morning", "hi": "रोज़ सुबह", "kn": "ಪ್ರತಿದಿನ ಬೆಳಿಗ್ಗೆ", "ta": "தினமும் காலை", "bn": "প্রতিদিন সকালে", "mr": "रोज सकाळी", "te": "ప్రతిరోజూ ఉదయం", "ml": "എല്ലാ ദിവസവും രാവിലെ"},
    "bedtime": {"en": "Every night at bedtime", "hi": "रोज़ रात सोते समय", "kn": "ಪ್ರತಿದಿನ ರಾತ್ರಿ ಮಲಗುವಾಗ", "ta": "தினமும் இரவு தூங்கும் முன்", "bn": "প্রতিদিন রাতে শোয়ার সময়", "mr": "रोज रात्री झोपताना", "te": "ప్రతిరోజూ రాత్రి పడుకునే ముందు", "ml": "എല്ലാ ദിവസവും രാത്രി ഉറങ്ങുന്നതിന് മുമ്പ്"},
    "alternateDays": {"en": "Every other day", "hi": "एक दिन छोड़कर", "kn": "ಒಂದು ದಿನ ಬಿಟ್ಟು ಒಂದು ದಿನ", "ta": "ஒரு நாள் விட்டு ஒரு நாள்", "bn": "একদিন অন্তর", "mr": "एक दिवसाआड", "te": "రోజు విడిచి రోజు", "ml": "ഒന്നിടവിട്ട ദിവസങ്ങളിൽ"},
    "weekly": {"en": "Once a week", "hi": "हफ़्ते में 1 बार", "kn": "ವಾರಕ್ಕೆ 1 ಬಾರಿ", "ta": "வாரத்திற்கு 1 முறை", "bn": "সপ্তাহে 1 বার", "mr": "आठवड्यातून 1 वेळा", "te": "వారానికి 1 సారి", "ml": "ആഴ്ചയിൽ 1 തവണ"},
    "asNeeded": {"en": "Only when needed", "hi": "केवल ज़रूरत होने पर", "kn": "ಅಗತ್ಯವಿದ್ದಾಗ ಮಾತ್ರ", "ta": "தேவைப்படும் போது மட்டும்", "bn": "শুধু প্রয়োজন হলে", "mr": "फक्त गरज असेल तेव्हा", "te": "అవసరమైనప్పుడు మాత్రమే", "ml": "ആവശ്യമുള്ളപ്പോൾ മാത്രം"},
}
ROUTE: dict[str, dict[str, str]] = {
    "oral": {"en": "By mouth", "hi": "मुँह से", "kn": "ಬಾಯಿಯ ಮೂಲಕ", "ta": "வாய் வழியாக", "bn": "মুখে", "mr": "तोंडाने", "te": "నోటి ద్వారా", "ml": "വായിലൂടെ"},
    "sublingual": {"en": "Under the tongue", "hi": "जीभ के नीचे", "kn": "ನಾಲಿಗೆಯ ಕೆಳಗೆ", "ta": "நாக்கின் கீழ்", "bn": "জিভের নিচে", "mr": "जिभेखाली", "te": "నాలుక కింద", "ml": "നാവിനടിയിൽ"},
    "topical": {"en": "On the skin", "hi": "त्वचा पर", "kn": "ಚರ್ಮದ ಮೇಲೆ", "ta": "தோலின் மேல்", "bn": "ত্বকের উপর", "mr": "त्वचेवर", "te": "చర్మంపై", "ml": "ചർമ്മത്തിൽ"},
    "inhalation": {"en": "Inhaled", "hi": "साँस से खींचकर", "kn": "ಉಸಿರಿನ ಮೂಲಕ", "ta": "மூச்சு வழியாக உள்ளிழுத்து", "bn": "শ্বাসের মাধ্যমে টেনে নিয়ে", "mr": "श्वासाद्वारे ओढून", "te": "శ్వాస ద్వారా పీల్చి", "ml": "ശ്വാസത്തിലൂടെ വലിച്ചെടുത്ത്"},
    "nasal": {"en": "In the nose", "hi": "नाक में", "kn": "ಮೂಗಿನಲ್ಲಿ", "ta": "மூக்கில்", "bn": "নাকে", "mr": "नाकात", "te": "ముక్కులో", "ml": "മൂക്കിൽ"},
    "eye": {"en": "In the eye", "hi": "आँख में", "kn": "ಕಣ್ಣಿನಲ್ಲಿ", "ta": "கண்ணில்", "bn": "চোখে", "mr": "डोळ्यात", "te": "కంటిలో", "ml": "കണ്ണിൽ"},
    "ear": {"en": "In the ear", "hi": "कान में", "kn": "ಕಿವಿಯಲ್ಲಿ", "ta": "காதில்", "bn": "কানে", "mr": "कानात", "te": "చెవిలో", "ml": "ചെവിയിൽ"},
    "intravenous": {"en": "Injection into a vein", "hi": "नस में इंजेक्शन", "kn": "ರಕ್ತನಾಳಕ್ಕೆ ಚುಚ್ಚುಮದ್ದು", "ta": "நரம்பு வழி ஊசி", "bn": "শিরায় ইনজেকশন", "mr": "शिरेत इंजेक्शन", "te": "సిరలోకి ఇంజెక్షన్", "ml": "ഞരമ്പിലേക്ക് കുത്തിവയ്പ്പ്"},
    "intramuscular": {"en": "Injection into a muscle", "hi": "मांसपेशी में इंजेक्शन", "kn": "ಸ್ನಾಯುವಿಗೆ ಚುಚ್ಚುಮದ್ದು", "ta": "தசை வழி ஊசி", "bn": "মাংসপেশিতে ইনজেকশন", "mr": "स्नायूत इंजेक्शन", "te": "కండరంలోకి ఇంజెక్షన్", "ml": "പേശിയിലേക്ക് കുത്തിവയ്പ്പ്"},
    "subcutaneous": {"en": "Injection under the skin", "hi": "त्वचा के नीचे इंजेक्शन", "kn": "ಚರ್ಮದ ಕೆಳಗೆ ಚುಚ್ಚುಮದ್ದು", "ta": "தோலுக்கு அடியில் ஊசி", "bn": "ত্বকের নিচে ইনজেকশন", "mr": "त्वचेखाली इंजेक्शन", "te": "చర్మం కింద ఇంజెక్షన్", "ml": "ചർമ്മത്തിനടിയിൽ കുത്തിവയ്പ്പ്"},
    "rectal": {"en": "Into the rectum", "hi": "गुदा मार्ग से", "kn": "ಗುದದ್ವಾರದ ಮೂಲಕ", "ta": "மலக்குடல் வழியாக", "bn": "মলদ্বার দিয়ে", "mr": "गुदद्वारातून", "te": "మలద్వారం ద్వారా", "ml": "മലദ്വാരത്തിലൂടെ"},
    "vaginal": {"en": "Into the vagina", "hi": "योनि मार्ग से", "kn": "ಯೋನಿಯ ಮೂಲಕ", "ta": "யோனி வழியாக", "bn": "যোনিপথে", "mr": "योनीमार्गे", "te": "యోని ద్వారా", "ml": "യോനിയിലൂടെ"},
}
_UNITS: dict[str, dict[str, tuple[str, str]]] = {  # (one, many)
    "days": {"en": ("day", "days"), "hi": ("दिन", "दिन"), "kn": ("ದಿನ", "ದಿನಗಳು"), "ta": ("நாள்", "நாட்கள்"), "bn": ("দিন", "দিন"), "mr": ("दिवस", "दिवस"), "te": ("రోజు", "రోజులు"), "ml": ("ദിവസം", "ദിവസം")},
    "weeks": {"en": ("week", "weeks"), "hi": ("हफ़्ता", "हफ़्ते"), "kn": ("ವಾರ", "ವಾರಗಳು"), "ta": ("வாரம்", "வாரங்கள்"), "bn": ("সপ্তাহ", "সপ্তাহ"), "mr": ("आठवडा", "आठवडे"), "te": ("వారం", "వారాలు"), "ml": ("ആഴ്ച", "ആഴ്ച")},
    "months": {"en": ("month", "months"), "hi": ("महीना", "महीने"), "kn": ("ತಿಂಗಳು", "ತಿಂಗಳುಗಳು"), "ta": ("மாதம்", "மாதங்கள்"), "bn": ("মাস", "মাস"), "mr": ("महिना", "महिने"), "te": ("నెల", "నెలలు"), "ml": ("മാസം", "മാസം")},
}
_OPEN: dict[str, dict[str, str]] = {
    "singleDose": {"en": "Single dose", "hi": "केवल एक खुराक", "kn": "ಒಂದೇ ಡೋಸ್", "ta": "ஒரே ஒரு டோஸ்", "bn": "শুধু একটি ডোজ", "mr": "फक्त एक डोस", "te": "ఒకే ఒక్క డోస్", "ml": "ഒരൊറ്റ ഡോസ് മാത്രം"},
    "untilReview": {"en": "Until the next review", "hi": "अगली जाँच तक", "kn": "ಮುಂದಿನ ತಪಾಸಣೆಯವರೆಗೆ", "ta": "அடுத்த பரிசோதனை வரை", "bn": "পরের পরীক্ষা পর্যন্ত", "mr": "पुढील तपासणीपर्यंत", "te": "తదుపరి పరీక్ష వరకు", "ml": "അടുത്ത പരിശോധന വരെ"},
    "longTerm": {"en": "Long term", "hi": "लंबे समय तक", "kn": "ದೀರ್ಘಕಾಲ", "ta": "நீண்ட காலம்", "bn": "দীর্ঘ সময় ধরে", "mr": "दीर्घकाळ", "te": "దీర్ఘకాలం", "ml": "ദീർഘകാലം"},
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
