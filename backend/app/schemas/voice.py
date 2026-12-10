"""Phone-call schemas (camelCase JSON, like the other schemas). See docs/voice-agent/PLAN.md."""

import datetime as dt
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.appointments import CamelModel
from app.services.voice_wording import PURPOSES, VYORA_LOCALES, e164

Purpose = Literal["medicine_reminder", "follow_up", "booking", "prescription_readback"]
OptInMethod = Literal["verbal_in_clinic", "written"]


class CallPreferencesIn(CamelModel):
    """Record or change a patient's phone-call opt-in. opted_in false = stop every call."""

    opted_in: bool
    opt_in_method: OptInMethod | None = None
    opt_in_text_version: str | None = Field(default=None, max_length=40)
    opt_in_text: str | None = Field(default=None, max_length=2000, description="The exact wording shown to the patient")
    purposes: list[Purpose] = Field(default_factory=list, max_length=len(PURPOSES))
    call_phone: str | None = Field(default=None, max_length=20, description="10-digit Indian mobile")
    call_language: str | None = Field(default=None, max_length=4)
    preferred_time: dt.time | None = None

    @field_validator("call_phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        return e164(value) if value else None

    @field_validator("call_language")
    @classmethod
    def _language(cls, value: str | None) -> str | None:
        if value and value not in VYORA_LOCALES:
            raise ValueError("Vyora has no voice for this language, so it cannot be used for calls")
        return value or None

    @field_validator("preferred_time")
    @classmethod
    def _time(cls, value: dt.time | None) -> dt.time | None:
        if value and not dt.time(9, 30) <= value <= dt.time(20, 30):
            raise ValueError("Pick a time between 09:30 and 20:30")
        return value

    @model_validator(mode="after")
    def _complete(self) -> "CallPreferencesIn":
        if self.opted_in:
            missing = [
                name for name, value in (
                    ("optInMethod", self.opt_in_method), ("optInTextVersion", self.opt_in_text_version), ("optInText", self.opt_in_text),
                    ("callPhone", self.call_phone), ("callLanguage", self.call_language),
                ) if not value
            ]
            if not self.purposes:
                missing.append("purposes")
            if missing:
                raise ValueError(f"Opting in needs: {', '.join(missing)}")
        self.purposes = list(dict.fromkeys(self.purposes))
        return self


class CallPreferences(CamelModel):
    patient_id: str
    opted_in: bool = False
    opted_in_at: dt.datetime | None = None
    opt_in_method: OptInMethod | None = None
    opt_in_text_version: str | None = None
    opt_in_text: str | None = None
    purposes: list[str] = Field(default_factory=list)
    call_phone: str | None = None
    call_language: str | None = None
    preferred_time: dt.time | None = None
    opted_out_at: dt.datetime | None = None
    opt_out_source: str | None = None


class CallPreferencesView(CamelModel):
    preferences: CallPreferences | None
    # Defaults for a first opt-in, from the patient record.
    patient_phone: str | None
    patient_language: str
    # Languages with an enabled (production) agent; without one, no calls in that language.
    agent_languages: list[str]
    # ...of those, the ones whose wording is reviewed: calls in these can really reach patients.
    callable_languages: list[str]
    opt_in_text_version: str


class VoiceCall(CamelModel):
    id: str
    patient_id: str | None = None
    patient_name: str | None = None
    patient_number: int | None = None
    purpose: str
    language: str
    to_phone_last4: str | None = None
    mode: str
    status: str
    blocked_reason: str | None = None
    vyora_status: str | None = None
    dialed_at: dt.datetime | None = None
    completed_at: dt.datetime | None = None
    duration_seconds: int | None = None
    billed_credits_estimate: int | None = None
    outcome: str | None = None
    needs_review: bool = False
    error: str | None = None
    created_at: dt.datetime
    # What the agent was told to read (dry runs included), so staff can check the wording.
    message: str | None = None
    # Vyora's link to the recording (kept by Vyora up to 60 days); never copied into Samvad.
    recording_url: str | None = None
    # Follow-up calls: the visit the call was about (no time when nothing was booked).
    appointment_id: str | None = None
    follow_up_date: dt.date | None = None
    follow_up_time: str | None = None
    doctor_name: str | None = None
    # Where the outcome came from: vyora, claude (read from the transcript: unverified until
    # reviewed_at) or staff. evidence is the patient's own words, verbatim.
    outcome_source: str | None = None
    outcome_confidence: float | None = None
    outcome_evidence: str | None = None
    outcome_note: str | None = None
    reviewed_at: dt.datetime | None = None

    @field_validator("follow_up_time", mode="before")
    @classmethod
    def _hh_mm(cls, value: object) -> object:
        return value[:5] if isinstance(value, str) else value


# Outcomes staff can set when they check a call (stopping calls is done on the patient's page).
ReviewOutcome = Literal[
    "acknowledged", "confirmed", "not_taken", "wants_reschedule", "question_for_doctor", "wrong_person", "unclear"
]


class CallReviewIn(CamelModel):
    """Staff checked the outcome; give `outcome` only to correct it."""

    outcome: ReviewOutcome | None = None


class VoiceAgentInfo(CamelModel):
    id: str
    language: str
    vyora_locale: str
    vyora_agent_id: str
    role: str
    script_version: str
    wording_reviewed: bool
    active: bool


class VoiceAgentIn(CamelModel):
    """Staff map a language to a Vyora agent (production or staging). A new mapping starts unreviewed."""

    language: str = Field(max_length=4)
    role: Literal["production", "staging"] = "production"
    vyora_agent_id: str = Field(min_length=1, max_length=100)
    active: bool = False

    @field_validator("language")
    @classmethod
    def _language(cls, value: str) -> str:
        if value not in VYORA_LOCALES:
            raise ValueError("Vyora has no voice for this language")
        return value


class VoiceAgentSwitch(CamelModel):
    active: bool


class VoiceStatus(CamelModel):
    enabled: bool
    dry_run: bool
    allowlist_count: int
    daily_call_cap: int
    daily_credit_cap: int
    window: str
    configured: dict[str, bool]
    agents: list[VoiceAgentInfo]
    today_live_calls: int
    today_credits_estimate: int
    today_dry_runs: int
    today_blocked: int


class CallTestIn(CamelModel):
    phone: str = Field(max_length=20, description="10-digit Indian mobile on VYORA_TEST_NUMBERS")
    language: str = Field(max_length=4)
    name: str = Field(default="Test", min_length=1, max_length=40)

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str) -> str:
        return e164(value)
