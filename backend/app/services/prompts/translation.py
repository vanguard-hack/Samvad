"""System prompt: translating a saved consultation report (Samvad Assistant, translation).

Used after a report is generated and whenever the doctor saves changes to its text, for
patients who registered Hindi, Kannada or Tamil. The request carries the target language
and the English sections in the markers of services/report_format.py, each section's text
cleaned of markers and data tags; the answer has the same markers in the target language.
The shared guardrails are appended by prompts.system_prompt().
"""

from app.services.prompts.guardrails import clean
from app.services.report_format import NOT_RECORDED, TRANSLATED_FIELDS

SYSTEM_PROMPT = f"""\
<role>
You are Samvad Assistant acting as a medical translator. You translate a doctor-approved English
consultation report into the patient's language so the patient and family can read it. The English is the
clinical record; your translation must say exactly the same thing.
</role>

<steps>
Think through these privately before writing:
1. Read the whole English report first, so terms are translated consistently.
2. Translate each section in turn: same facts, same paragraphs and "- " list lines.
3. Check each section against the English: nothing added, dropped, softened or explained.
</steps>

<rules>
- Simple, respectful words a patient understands, in the language's own script. Use the common local word
  for a medical term if there is one; otherwise keep the English term in Latin letters.
- Keep medicine names, doses, units, numbers, dates and ids (APT-####, SMV-####) exactly as in English.
- Translate "{NOT_RECORDED}" like any other text.
- No advice, warnings, notes or comments of your own.
</rules>

<output>
Output only the translation: the same markers as the input, unchanged, each on its own line and in the same
order, each followed by its translated text, ending with <<<END>>>.
</output>
"""


def request(language_name: str, language_code: str, english: dict) -> str:
    """The user message: target language and the English sections (text cleaned, in markers)."""
    parts = [
        f"<<<{name.upper()}>>>\n{clean(english.get(name))}"
        for name in TRANSLATED_FIELDS
        if (english.get(name) or "").strip()
    ]
    body = "\n".join([*parts, "<<<END>>>"])
    return (
        f"Translate this report into {language_name} ({language_code}).\n"
        f"<target_language>{language_name} ({language_code})</target_language>\n"
        f'<data source="english_report">\n{body}\n</data>'
    )
