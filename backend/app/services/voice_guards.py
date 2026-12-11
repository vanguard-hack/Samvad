"""The checks every call must pass before Samvad may dial (docs/voice-agent/PLAN.md, section 5.2).

Pure functions: no network, no database, so each rule is tested directly. The first failing
check is recorded on the call as its blocked_reason. Idempotency (one call per key) is enforced
by the database's unique index, before these checks run. Dry run comes after them, so a dry-run
row shows whether the call would really have been placed.
"""

import datetime as dt
from dataclasses import dataclass
from typing import Any
from zoneinfo import ZoneInfo

from app.core.config import Settings
from app.services.voice_wording import VYORA_LOCALES

IST = ZoneInfo("Asia/Kolkata")
# Statuses that count as "called" for the one-call-a-day-per-patient rule. no_answer and failed
# don't: the (Phase A) retry rule decides about those.
COUNTS_AS_CALLED = frozenset({"dry_run", "dialing", "registered", "ongoing", "completed", "voicemail"})
OPEN_STATUSES = frozenset({"dialing", "registered", "ongoing"})


@dataclass(frozen=True)
class GuardInput:
    purpose: str
    language: str
    phone: str  # E.164
    now: dt.datetime  # timezone-aware
    preferences: dict[str, Any] | None  # the patient's patient_call_preferences row
    agent: dict[str, Any] | None  # the voice_agents row that would place the call
    source_problem: str | None  # e.g. "The prescription was reopened"; None when still valid
    patient_calls_today: int
    live_calls_today: int
    live_credits_today: int
    expected_credits: int


def first_problem(g: GuardInput, s: Settings) -> str | None:
    """Why this call must not be placed, or None if it may be."""
    if not s.voice_enabled:
        return "Phone calls are switched off (VOICE_ENABLED)"
    if not s.vyora_api_key:
        # Fail closed: without a key the whole feature is off, dry runs included.
        return "Phone calls are off: VYORA_API_KEY is not set"

    if g.purpose == "test":
        if not s.voice_test_allowlist:
            return "Test calls need VYORA_TEST_NUMBERS"
    else:
        p = g.preferences
        if not p or not p.get("opted_in"):
            return "The patient has not opted in to phone calls"
        if g.purpose not in (p.get("purposes") or []):
            return "The patient has not agreed to this kind of call"
        if p.get("call_phone") != g.phone:
            return "The number is not the one the patient opted in with"
        if p.get("call_language") != g.language:
            return "The language is not the one the patient chose for calls"

    if g.language not in VYORA_LOCALES:
        return "Vyora has no voice for this language; staff must call"
    if not g.agent or not g.agent.get("active"):
        return f"No active Vyora agent for language '{g.language}'"
    if g.agent.get("language") != g.language or g.agent.get("vyora_locale") != VYORA_LOCALES[g.language]:
        # Never a stand-in voice: the agent must be the one for exactly this language.
        return f"The Vyora agent on file is not a '{g.language}' agent"
    # No wording_reviewed gate: removed at the user's request (2026-12-11). Unreviewed wording
    # reaches patients; voice_agents.wording_reviewed is kept as a record only.

    if g.source_problem:
        return g.source_problem

    start, end = _clock(s.voice_window_start, dt.time(9, 30)), _clock(s.voice_window_end, dt.time(20, 30))
    local = g.now.astimezone(IST).time()
    if not start <= local <= end:
        return f"Outside calling hours ({start:%H:%M}-{end:%H:%M} IST)"

    if g.purpose != "test" and g.patient_calls_today >= 1:
        return "This patient has already had a call today"
    if g.live_calls_today >= s.voice_daily_call_cap:
        return f"Daily call cap reached ({s.voice_daily_call_cap} calls)"
    if g.live_credits_today + g.expected_credits > s.voice_daily_credit_cap:
        return f"Daily credit cap reached ({s.voice_daily_credit_cap} credits)"

    if s.voice_test_allowlist and g.phone not in s.voice_test_allowlist:
        return "The number is not on the test allowlist (VYORA_TEST_NUMBERS)"
    return None


def ist_day_start(now: dt.datetime) -> dt.datetime:
    """Midnight IST of `now`'s day, as an aware datetime (caps and the per-patient rule count from here)."""
    local = now.astimezone(IST)
    return dt.datetime.combine(local.date(), dt.time.min, tzinfo=IST)


def _clock(value: str, default: dt.time) -> dt.time:
    try:
        return dt.time.fromisoformat(value)
    except ValueError:
        return default
