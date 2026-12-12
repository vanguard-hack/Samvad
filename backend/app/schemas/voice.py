"""Phone-call schemas (camelCase JSON, like the other schemas). See docs/voice-agent/PLAN.md."""

import datetime as dt
import uuid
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
    # Read-back calls: the prescription read; and an agent line that went beyond its message (quoted).
    prescription_id: str | None = None
    off_script_quote: str | None = None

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


# ---- booking calls (C) ----


class BookingCallIn(CamelModel):
    """Who to call: a patient, an appointment to move (APT-####) or a follow-up call whose answer was
    "wants a different time". `doctor_id` overrides the patient's last doctor."""

    patient_id: uuid.UUID | None = None
    appointment_id: str | None = Field(default=None, pattern=r"^APT-\d{4,}$")
    follow_up_call_id: uuid.UUID | None = None
    doctor_id: str | None = Field(default=None, pattern=r"^DOC-\d{2,}$")
    # Starting a call: a fresh id per press of "Call", so a double click places one call.
    request_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _someone(self) -> "BookingCallIn":
        if not (self.patient_id or self.appointment_id or self.follow_up_call_id):
            raise ValueError("give patientId, appointmentId or followUpCallId")
        return self


class ReadbackCallIn(CamelModel):
    """Who to call with their prescription: a patient, or the reminder call where they raised a question."""

    patient_id: uuid.UUID | None = None
    source_call_id: uuid.UUID | None = None
    request_id: uuid.UUID | None = None  # starting a call: a fresh id per press, so a double click is one call

    @model_validator(mode="after")
    def _someone(self) -> "ReadbackCallIn":
        if not (self.patient_id or self.source_call_id):
            raise ValueError("give patientId or sourceCallId")
        return self


class ReadbackPlanOut(CamelModel):
    patient_id: str
    patient_name: str
    language: str
    prescription_id: str | None = None
    prescription_version: int | None = None
    doctor_name: str | None = None
    approved_on: dt.date | None = None
    medicine_count: int = 0
    # Exactly what the call would say; the identity question (the expected answer is never shown here).
    message: str | None = None
    identity_question: str | None = None
    question: str | None = None
    problem: str | None = None


class ExcerptLine(CamelModel):
    who: str
    text: str


class AnalysisField(CamelModel):
    name: str
    value: str


class VoiceCallDetail(VoiceCall):
    """One call with everything kept about it: the transcript and Vyora's own (unverified) analysis."""

    vyora_call_id: str | None = None
    vyora_agent_id: str | None = None
    # None: placed by the scheduler; otherwise a staff member started it.
    started_by: Literal["scheduler", "staff"] = "scheduler"
    # Who said what, in order: the patient's words verbatim (Critical Rule 6).
    transcript: list[ExcerptLine] = []
    # Vyora's post-call analysis: unverified.
    summary: str | None = None
    classification: str | None = None
    analysis_fields: list[AnalysisField] = []
    updated_at: dt.datetime | None = None


class PatientQuestion(CamelModel):
    """A question the patient asked on a call: verbatim, with the transcript around it."""

    id: str
    call_id: str
    call_purpose: str | None = None
    asked_at: dt.datetime | None = None
    question: str
    english: str | None = None  # the assistant's rendering: unverified
    language: str
    excerpt: list[ExcerptLine] = []
    status: Literal["open", "answered"]
    answered_at: dt.datetime | None = None


class BookingSlot(CamelModel):
    index: int
    date: dt.date
    start: str
    end: str


class BookingPlanOut(CamelModel):
    patient_id: str
    patient_name: str
    language: str
    doctor_id: str | None = None
    doctor_name: str | None = None
    slots: list[BookingSlot] = []
    # Exactly what the call would say (the doctor's name and the times in words).
    message: str | None = None
    question: str | None = None
    problem: str | None = None
    replaces_appointment: str | None = None  # APT-####


class BookingCallOut(CamelModel):
    call: "VoiceCall"
    slots: list[BookingSlot]


class BookingOffer(CamelModel):
    call: "VoiceCall"
    slots: list[BookingSlot]
    # The patient's pick as read from the transcript (unverified), and the one staff confirmed.
    chosen_index: int | None = None
    confirmed_index: int | None = None
    state: Literal["offered", "proposed", "manual", "confirmed", "closed"]
    doctor_id: str | None = None
    doctor_name: str | None = None
    replaces_appointment: str | None = None  # APT-####
    follow_up_call_id: str | None = None
    created_at: dt.datetime


class OfferConfirmIn(CamelModel):
    slot_index: int | None = Field(default=None, ge=1, le=3)
    cancel_old: bool = True


class OfferConfirmOut(CamelModel):
    appointment_id: str  # APT-####
    date: dt.date
    start: str
    doctor_name: str
    old_cancelled: bool
    notes: list[str] = []
