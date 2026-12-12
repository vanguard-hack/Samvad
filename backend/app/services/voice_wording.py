"""What Samvad's phone agent says: language codes and the fixed wording it reads.

The Vyora agents use one "thin" script per language (docs/voice-agent/PLAN.md, section 2): the
agent introduces the call, reads {{message}} word for word, asks {{question}}, reads the answer
back and closes. Samvad writes every one of those texts here, from fixed wording, so the agent
never decides what to tell a patient. Numbers are written as words (Indic TTS misreads digits).

Fixed wording should be reviewed by a native speaker; voice_agents.wording_reviewed records that, but
no longer blocks patient calls (gate removed at the user's request). The test-call sentences below
are drafts: test calls go only to numbers on VYORA_TEST_NUMBERS.
"""

# Samvad language code -> Vyora locale, for every language Vyora has voices for (list_voices,
# 10 Dec 2026). Odia is "od-IN" at Vyora, not the standard "or-IN". Any other Samvad language is
# never called: no stand-in voice.
VYORA_LOCALES: dict[str, str] = {
    "en": "en-IN", "hi": "hi-IN", "bn": "bn-IN", "te": "te-IN", "mr": "mr-IN", "ta": "ta-IN",
    "gu": "gu-IN", "kn": "kn-IN", "or": "od-IN", "ml": "ml-IN", "pa": "pa-IN",
}

# Every per-call variable the thin script declares. Each call sends all of them (Vyora requires
# every declared variable; unused ones get NOT_USED). `name` is the callee's name.
THIN_SCRIPT_VARIABLES = (
    "name", "clinic_name", "purpose_label", "message", "question", "closing", "identity_question", "identity_answer_hint",
)
NOT_USED = "-"

# The opt-in wording staff read to the patient (shown in the app). Change the text -> new version.
OPT_IN_TEXT_VERSION = "2026-12-10-v1"

PURPOSES = ("medicine_reminder", "follow_up", "booking", "prescription_readback")

# Rough call lengths, for the daily credit cap (15 credits per started minute).
EXPECTED_SECONDS = {"test": 60, "medicine_reminder": 90, "follow_up": 60, "booking": 150, "prescription_readback": 180}
CREDITS_PER_MINUTE = 15

_TEST: dict[str, dict[str, str]] = {
    "en": {
        "purpose_label": "a test call",
        "message": "This is a test call from {clinic}. You do not need to do anything.",
        "question": "Can you hear me clearly?",
        "closing": "Thank you. Goodbye.",
    },
    "hi": {
        "purpose_label": "टेस्ट कॉल",
        "message": "यह {clinic} की ओर से एक टेस्ट कॉल है। आपको कुछ करने की ज़रूरत नहीं है।",
        "question": "क्या आपको मेरी आवाज़ साफ़ सुनाई दे रही है?",
        "closing": "धन्यवाद। नमस्ते।",
    },
    "ta": {
        "purpose_label": "சோதனை அழைப்பு",
        "message": "இது {clinic} இலிருந்து ஒரு சோதனை அழைப்பு. நீங்கள் எதுவும் செய்ய வேண்டியதில்லை.",
        "question": "என் குரல் உங்களுக்குத் தெளிவாகக் கேட்கிறதா?",
        "closing": "நன்றி. வணக்கம்.",
    },
    "kn": {
        "purpose_label": "ಪರೀಕ್ಷಾ ಕರೆ",
        "message": "ಇದು {clinic} ನಿಂದ ಒಂದು ಪರೀಕ್ಷಾ ಕರೆ. ನೀವು ಏನೂ ಮಾಡಬೇಕಾಗಿಲ್ಲ.",
        "question": "ನನ್ನ ಧ್ವನಿ ನಿಮಗೆ ಸ್ಪಷ್ಟವಾಗಿ ಕೇಳಿಸುತ್ತಿದೆಯೇ?",
        "closing": "ಧನ್ಯವಾದಗಳು. ನಮಸ್ಕಾರ.",
    },
    "bn": {
        "purpose_label": "টেস্ট কল",
        "message": "এটি {clinic} থেকে একটি টেস্ট কল। আপনাকে কিছু করতে হবে না।",
        "question": "আপনি কি আমার কথা পরিষ্কার শুনতে পাচ্ছেন?",
        "closing": "ধন্যবাদ। নমস্কার।",
    },
    "mr": {
        "purpose_label": "टेस्ट कॉल",
        "message": "हा {clinic} कडून एक टेस्ट कॉल आहे. तुम्हाला काहीही करण्याची गरज नाही.",
        "question": "तुम्हाला माझा आवाज स्पष्ट ऐकू येत आहे का?",
        "closing": "धन्यवाद. नमस्कार.",
    },
    "te": {
        "purpose_label": "టెస్ట్ కాల్",
        "message": "ఇది {clinic} నుండి ఒక టెస్ట్ కాల్. మీరు ఏమీ చేయనవసరం లేదు.",
        "question": "నా మాట మీకు స్పష్టంగా వినిపిస్తోందా?",
        "closing": "ధన్యవాదాలు. నమస్కారం.",
    },
    "ml": {
        "purpose_label": "ടെസ്റ്റ് കോൾ",
        "message": "ഇത് {clinic}-ൽ നിന്നുള്ള ഒരു ടെസ്റ്റ് കോൾ ആണ്. നിങ്ങൾ ഒന്നും ചെയ്യേണ്ടതില്ല.",
        "question": "എന്റെ ശബ്ദം നിങ്ങൾക്ക് വ്യക്തമായി കേൾക്കാമോ?",
        "closing": "നന്ദി. നമസ്കാരം.",
    },
}


def e164(phone: str) -> str:
    """A 10-digit Indian mobile ('9876543210', as stored on patients) -> '+919876543210'."""
    digits = "".join(c for c in phone if c.isdigit())
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if len(digits) != 10 or digits[0] not in "6789":
        raise ValueError("Enter a 10-digit Indian mobile number")
    return f"+91{digits}"


def expected_credits(purpose: str) -> int:
    seconds = EXPECTED_SECONDS.get(purpose, 120)
    return CREDITS_PER_MINUTE * -(-seconds // 60)


def args_for_test_call(language: str, *, clinic_name: str, callee_name: str) -> dict[str, str] | None:
    """custom_args for a test call, or None when there is no wording for the language."""
    words = _TEST.get(language)
    if words is None:
        return None
    clinic = clinic_name or "Samvad"
    return _complete(
        {
            "name": callee_name,
            "clinic_name": clinic,
            "purpose_label": words["purpose_label"],
            "message": words["message"].format(clinic=clinic),
            "question": words["question"],
            "closing": words["closing"],
        }
    )


def _complete(args: dict[str, str]) -> dict[str, str]:
    """Every thin-script variable present, unused ones as NOT_USED, nothing extra."""
    return {key: (args.get(key) or NOT_USED) for key in THIN_SCRIPT_VARIABLES}
