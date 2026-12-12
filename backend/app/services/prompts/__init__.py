"""System prompt templates for the Samvad Assistant, one per use case.

    chat         the Samvad Assistant page: questions about the schedule, patients and meetings
    report       drafting a consultation report from the consultation record
    translation  translating a saved report into the patient's language
    interpreter  live doctor-patient interpreting, one utterance at a time (Interpreter page)
    session_summary  the AI summary of a saved Interpreter session (patient record)

Each template is built the same way: role, inputs, private reasoning steps, rules, output
format, and then the shared guardrails (prompts/guardrails.py) last, so the security rules
are written once and read last. Untrusted text goes into requests through guardrails.fence().
Each template lives in its own module so it can be reviewed without touching the agent loop
(services/samvad_agent_service.py); Bedrock caches it.
"""

from enum import StrEnum

from app.services.prompts import chat, interpreter, report, session_summary, translation
from app.services.prompts.guardrails import GUARDRAILS


class UseCase(StrEnum):
    CHAT = "chat"
    REPORT = "report"
    TRANSLATION = "translation"
    INTERPRETER = "interpreter"
    SESSION_SUMMARY = "session_summary"


TEMPLATES: dict[UseCase, str] = {
    UseCase.CHAT: chat.SYSTEM_PROMPT,
    UseCase.REPORT: report.SYSTEM_PROMPT,
    UseCase.TRANSLATION: translation.SYSTEM_PROMPT,
    UseCase.INTERPRETER: interpreter.SYSTEM_PROMPT,
    UseCase.SESSION_SUMMARY: session_summary.SYSTEM_PROMPT,
}


def system_prompt(use_case: UseCase) -> str:
    """The use case's template followed by the shared guardrails."""
    return f"{TEMPLATES[use_case]}\n{GUARDRAILS}"
