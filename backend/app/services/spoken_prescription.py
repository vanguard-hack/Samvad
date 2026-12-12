"""Prescription fields as they are SPOKEN on phone calls: numbers in words, never digits.

The printed prescription's fixed wording (prescription_wording.py) uses digits ("2 times a day");
Indic TTS misreads digits, and the agent is told numbers arrive as words. So:
  * SPOKEN_FREQUENCY: the same fixed wording with its numbers in words (en/hi/kn/ta/bn/mr/te/ml);
  * dose_words (English only): the doctor's typed dose, converted ONLY when it is one number and one
    known unit ("500 mg", "0.5 ml", "1/2 tablet"). Anything else ("1-0-1", "500 mg + 125 mg",
    "as directed") raises NotReadable: the call is not placed and staff call instead. A dose is never
    guessed, rounded or partly read;
  * duration_words (English only): "for five days", "until your next review".
Medicine names are read as the doctor wrote them, except that a number in a name ("Dolo 650") is said
in words; a name with a fraction or ratio in it ("500/125") is NotReadable.
"""

import re
from decimal import Decimal, InvalidOperation

from app.services import prescription_wording as pw


class NotReadable(ValueError):
    """A field that can't be said safely in words: the whole call goes to staff instead."""


_DIGIT_WORDS = {
    "en": {"1": "one", "2": "two", "3": "three", "4": "four", "6": "six", "8": "eight", "12": "twelve"},
    "hi": {"1": "एक", "2": "दो", "3": "तीन", "4": "चार", "6": "छह", "8": "आठ", "12": "बारह"},
    "kn": {"1": "ಒಂದು", "2": "ಎರಡು", "3": "ಮೂರು", "4": "ನಾಲ್ಕು", "6": "ಆರು", "8": "ಎಂಟು", "12": "ಹನ್ನೆರಡು"},
    "ta": {"1": "ஒரு", "2": "இரண்டு", "3": "மூன்று", "4": "நான்கு", "6": "ஆறு", "8": "எட்டு", "12": "பன்னிரண்டு"},
    "bn": {"1": "এক", "2": "দুই", "3": "তিন", "4": "চার", "6": "ছয়", "8": "আট", "12": "বারো"},
    "mr": {"1": "एक", "2": "दोन", "3": "तीन", "4": "चार", "6": "सहा", "8": "आठ", "12": "बारा"},
    "te": {"1": "ఒక", "2": "రెండు", "3": "మూడు", "4": "నాలుగు", "6": "ఆరు", "8": "ఎనిమిది", "12": "పన్నెండు"},
    "ml": {"1": "ഒരു", "2": "രണ്ട്", "3": "മൂന്ന്", "4": "നാല്", "6": "ആറ്", "8": "എട്ട്", "12": "പന്ത്രണ്ട്"},
}


def _spoken(text: str, language: str) -> str:
    return re.sub(r"\d+", lambda m: _DIGIT_WORDS[language][m.group()], text)


# The fixed frequency wording, numbers in words, lower-case for the middle of a sentence (en).
SPOKEN_FREQUENCY: dict[str, dict[str, str]] = {
    code: {lang: (_spoken(text, lang).lower() if lang == "en" else _spoken(text, lang)) for lang, text in by_lang.items()}
    for code, by_lang in pw.FREQUENCY.items()
}

# ---- English numbers ----

_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
         "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS = {2: "twenty", 3: "thirty", 4: "forty", 5: "fifty", 6: "sixty", 7: "seventy", 8: "eighty", 9: "ninety"}
MAX_NUMBER = 99_999


def number_words(n: int) -> str:
    """0-99,999 in English words ("two thousand five hundred")."""
    if not 0 <= n <= MAX_NUMBER:
        raise NotReadable(f"{n} is too large to read out")
    if n < 20:
        return _ONES[n]
    if n < 100:
        tens, ones = divmod(n, 10)
        return _TENS[tens] + (f"-{_ONES[ones]}" if ones else "")
    if n < 1000:
        hundreds, rest = divmod(n, 100)
        return f"{_ONES[hundreds]} hundred" + (f" {number_words(rest)}" if rest else "")
    thousands, rest = divmod(n, 1000)
    return f"{number_words(thousands)} thousand" + (f" {number_words(rest)}" if rest else "")


def _amount(text: str) -> tuple[str, bool]:
    """(words, is exactly one) for '500', '0.5', '1.25' or '1/2'. NotReadable for anything else."""
    fractions = {"1/2": "half a", "1/4": "a quarter", "3/4": "three quarters of a"}
    if text in fractions:
        return fractions[text], True
    if "/" in text:
        raise NotReadable(f"the fraction {text}")
    try:
        value = Decimal(text)
    except InvalidOperation as exc:
        raise NotReadable(f"the amount {text}") from exc
    whole, _, decimals = text.partition(".")
    if len(decimals) > 3 or not whole:
        raise NotReadable(f"the amount {text}")
    words = number_words(int(whole))
    if decimals:
        words += " point " + " ".join(_ONES[int(d)] for d in decimals)
    return words, value == 1


# unit as typed (lower-case) -> (one, many)
_UNITS: dict[str, tuple[str, str]] = {}
for forms, spoken in (
    (("mg", "mgs", "milligram", "milligrams"), ("milligram", "milligrams")),
    (("mcg", "µg", "ug", "microgram", "micrograms"), ("microgram", "micrograms")),
    (("g", "gm", "gms", "gram", "grams"), ("gram", "grams")),
    (("ml", "mls", "millilitre", "millilitres", "milliliter", "milliliters"), ("millilitre", "millilitres")),
    (("iu", "i.u."), ("international unit", "international units")),
    (("unit", "units", "u"), ("unit", "units")),
    (("tab", "tabs", "tablet", "tablets"), ("tablet", "tablets")),
    (("cap", "caps", "capsule", "capsules"), ("capsule", "capsules")),
    (("puff", "puffs"), ("puff", "puffs")),
    (("drop", "drops"), ("drop", "drops")),
    (("sachet", "sachets"), ("sachet", "sachets")),
    (("tsp", "teaspoon", "teaspoons"), ("teaspoon", "teaspoons")),
    (("tbsp", "tablespoon", "tablespoons"), ("tablespoon", "tablespoons")),
    (("spray", "sprays"), ("spray", "sprays")),
):
    for form in forms:
        _UNITS[form] = spoken

_DOSE = re.compile(r"^\s*(\d+(?:\.\d+)?|\d+/\d+)\s*([a-zµ.]+)\s*$", re.IGNORECASE)


def dose_words(dosage: str) -> str:
    """'500 mg' -> 'five hundred milligrams'; '1/2 tab' -> 'half a tablet'. NotReadable otherwise."""
    match = _DOSE.match(dosage or "")
    if not match:
        raise NotReadable(f"the dose \"{dosage}\"")
    unit = _UNITS.get(match.group(2).lower())
    if unit is None:
        raise NotReadable(f"the unit in \"{dosage}\"")
    words, one = _amount(match.group(1))
    if words.endswith(" a") or words.endswith(" of a") or words == "a quarter":
        # Fractions: "half a tablet", "three quarters of a tablet", "a quarter tablet" -> "a quarter of a tablet".
        return f"{words} {unit[0]}" if words != "a quarter" else f"a quarter of a {unit[0]}"
    return f"{words} {unit[0] if one else unit[1]}"


_NAME_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def name_words(name: str) -> str:
    """'Dolo 650' -> 'Dolo six hundred fifty'; '5%' -> 'five percent'. NotReadable for '500/125' and the like."""
    if re.search(r"\d\s*[/:]\s*\d|\d[.,]\d+[.,]", name):
        raise NotReadable(f"the numbers in the medicine name \"{name}\"")
    spoken = _NAME_NUMBER.sub(lambda m: _amount(m.group())[0], name).replace("%", " percent")
    return re.sub(r"\s+", " ", spoken).strip()


def duration_words(unit: str, value: int | None) -> str:
    """English: 'for five days', 'as a single dose', 'until your next review', 'long term'."""
    if unit == "singleDose":
        return "as a single dose"
    if unit == "untilReview":
        return "until your next review"
    if unit == "longTerm":
        return "long term, until the doctor changes it"
    names = {"days": ("day", "days"), "weeks": ("week", "weeks"), "months": ("month", "months")}
    if unit not in names or not value or value < 1:
        raise NotReadable(f"the duration {value} {unit}")
    one, many = names[unit]
    return f"for {number_words(value)} {one if value == 1 else many}"
