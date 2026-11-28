"""System prompt templates for the Samvad Assistant, one per use case.

    chat         the Samvad Assistant page: questions about the schedule, patients and meetings
    report       drafting a consultation report from the consultation record
    translation  translating a saved report into the patient's language

Each template is built the same way: role, inputs, private reasoning steps, rules, output
format, and then the shared guardrails (prompts/guardrails.py) last, so the security rules
are written once and read last. Untrusted text goes into requests through guardrails.fence().
Each template lives in its own module so it can be reviewed without touching the agent loop
(services/samvad_agent_service.py); Bedrock caches it.
"""

from enum import StrEnum

from app.services.prompts import chat, report, translation
from app.services.prompts.guardrails import GUARDRAILS


class UseCase(StrEnum):
    CHAT = "chat"
    REPORT = "report"
    TRANSLATION = "translation"


TEMPLATES: dict[UseCase, str] = {
    UseCase.CHAT: chat.SYSTEM_PROMPT,
    UseCase.REPORT: report.SYSTEM_PROMPT,
    UseCase.TRANSLATION: translation.SYSTEM_PROMPT,
}


def system_prompt(use_case: UseCase) -> str:
    """The use case's template followed by the shared guardrails."""
    return f"{TEMPLATES[use_case]}\n{GUARDRAILS}"
