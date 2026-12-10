"""Phone-call tables in Supabase (supabase/migrations/20261210120000_voice_calls.sql).

Two ways in:
* VoiceServiceStore uses the Supabase SECRET key (service_role, bypasses RLS). Only the scheduler
  tick, the call dispatcher and the Vyora webhook use it, because they have no signed-in user.
  It writes only the voice tables; it reads opted-in patients' names, their APPROVED
  prescriptions (coded medicine fields for medicine reminders; the follow-up date, the doctor's
  follow-up instructions and their approved translation for follow-up calls) and their upcoming
  appointments (date, time, doctor, status).
* StaffVoiceRepository acts as the signed-in clinic staff member (their token, RLS applies): the
  call log, the agents list and the phone-call opt-in.
"""

import datetime as dt
from typing import Any

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.repositories.supabase_rest import SupabaseTable, _db_error, _http

CALL_LOG_COLUMNS = (
    "id,patient_id,purpose,language,to_phone_last4,mode,status,blocked_reason,vyora_status,dialed_at,completed_at,"
    "duration_seconds,billed_credits_estimate,outcome,needs_review,error,created_at,requested_by,custom_args,recording_url,"
    "appointment_id,follow_up_date,follow_up_time,doctor_name,outcome_source,outcome_confidence,outcome_evidence,outcome_note,"
    "reviewed_at,patients(full_name,patient_number)"
)
AGENT_COLUMNS = "id,language,vyora_locale,vyora_agent_id,role,script_version,wording_reviewed,active"
PREFERENCE_COLUMNS = (
    "patient_id,opted_in,opted_in_at,opted_in_by,opt_in_method,opt_in_text_version,opt_in_text,purposes,call_phone,call_language,"
    "preferred_time,opted_out_at,opt_out_source,updated_at"
)


def _service_headers(key: str) -> dict[str, str]:
    """New secret keys (sb_secret_...) go in `apikey` only; a legacy service_role JWT also as Bearer."""
    headers = {"apikey": key}
    if key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


class VoiceServiceStore:
    def __init__(self, key: str, http: httpx.AsyncClient = _http):
        s = get_settings()
        self.base = f"{s.supabase_url}/rest/v1"
        self.headers = _service_headers(key)
        self.http = http

    @classmethod
    def from_settings(cls) -> "VoiceServiceStore":
        s = get_settings()
        if not s.supabase_secret_key or not s.supabase_url:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Phone calls need SUPABASE_SECRET_KEY on the server")
        return cls(s.supabase_secret_key)

    async def _request(self, method: str, table: str, *, params: dict, json: Any = None, prefer: str = "return=representation") -> Any:
        try:
            r = await self.http.request(
                method, f"{self.base}/{table}", params=params, json=json, headers={**self.headers, "Prefer": prefer}
            )
        except httpx.HTTPError as exc:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Could not reach the database") from exc
        if r.status_code >= 400:
            raise _db_error(r, "phone calls")
        return r.json() if r.content else None

    # ---- calls ----

    async def insert_call(self, row: dict[str, Any]) -> dict[str, Any] | None:
        """Insert a call; None if its idempotency key is already taken (the call exists)."""
        try:
            rows = await self._request("POST", "voice_calls", params={"select": "*"}, json=row)
        except HTTPException as exc:
            if exc.status_code == status.HTTP_409_CONFLICT:
                return None
            raise
        return rows[0]

    async def call_by_key(self, key: str) -> dict[str, Any] | None:
        rows = await self._request("GET", "voice_calls", params={"idempotency_key": f"eq.{key}", "select": "*"})
        return rows[0] if rows else None

    async def call_by_vyora_id(self, vyora_call_id: str) -> dict[str, Any] | None:
        rows = await self._request("GET", "voice_calls", params={"vyora_call_id": f"eq.{vyora_call_id}", "select": "*"})
        return rows[0] if rows else None

    async def update_call(self, call_id: str, values: dict[str, Any], *, only_if_status: tuple[str, ...] = ()) -> dict[str, Any] | None:
        """Update one call; with only_if_status, only while it is in one of them (None otherwise)."""
        params = {"id": f"eq.{call_id}", "select": "*"}
        if only_if_status:
            params["status"] = f"in.({','.join(only_if_status)})"
        rows = await self._request("PATCH", "voice_calls", params=params, json=values)
        return rows[0] if rows else None

    async def calls_since(self, since: dt.datetime) -> list[dict[str, Any]]:
        """Every call created since `since` (for the daily caps and the one-call-a-day rule)."""
        params = {
            "created_at": f"gte.{since.isoformat()}",
            "select": "id,idempotency_key,patient_id,purpose,mode,status,billed_credits_estimate,completed_at",
            "limit": "2000",
        }
        return await self._request("GET", "voice_calls", params=params) or []

    async def open_live_calls(self, dialed_before: dt.datetime) -> list[dict[str, Any]]:
        """Live calls still waiting for their outcome, dialled before `dialed_before`."""
        params = {
            "mode": "eq.live",
            "status": "in.(dialing,registered,ongoing)",
            "dialed_at": f"lt.{dialed_before.isoformat()}",
            "select": "*",
            "limit": "50",
        }
        return await self._request("GET", "voice_calls", params=params) or []

    # ---- agents, preferences, patients ----

    async def agent_for(self, language: str, role: str) -> dict[str, Any] | None:
        params = {"language": f"eq.{language}", "role": f"eq.{role}", "select": "*"}
        rows = await self._request("GET", "voice_agents", params=params)
        return rows[0] if rows else None

    async def preferences(self, patient_id: str) -> dict[str, Any] | None:
        rows = await self._request("GET", "patient_call_preferences", params={"patient_id": f"eq.{patient_id}", "select": "*"})
        return rows[0] if rows else None

    async def opt_out(self, patient_id: str, source: str) -> None:
        """Stop all calls to a patient at once (the database stamps when)."""
        await self._request(
            "PATCH",
            "patient_call_preferences",
            params={"patient_id": f"eq.{patient_id}", "opted_in": "is.true"},
            json={"opted_in": False, "opt_out_source": source},
            prefer="return=minimal",
        )

    # ---- medicine reminders (Phase A) ----

    async def reminder_patients(self) -> list[dict[str, Any]]:
        """Patients opted in to medicine-reminder calls, with their name."""
        params = {
            "opted_in": "is.true",
            "purposes": "cs.{medicine_reminder}",
            "select": "patient_id,call_phone,call_language,preferred_time,patients(full_name)",
            "limit": "1000",
        }
        return await self._request("GET", "patient_call_preferences", params=params) or []

    async def approved_prescriptions(self, patient_ids: list[str]) -> list[dict[str, Any]]:
        """APPROVED prescriptions of these patients with their medicines (coded fields only), newest first."""
        if not patient_ids:
            return []
        params = {
            "status": "eq.approved",
            "appointments.patient_id": f"in.({','.join(patient_ids)})",
            "select": (
                "id,version,approved_at,follow_up_date,appointments!inner(patient_id),"
                "prescription_medicines(position,name,dosage,frequency,duration_value,duration_unit,route)"
            ),
            "order": "approved_at.desc",
            "limit": "2000",
        }
        return await self._request("GET", "prescriptions", params=params) or []

    # ---- follow-up calls (B) ----

    async def follow_up_patients(self) -> list[dict[str, Any]]:
        """Patients opted in to follow-up calls, with their name."""
        params = {
            "opted_in": "is.true",
            "purposes": "cs.{follow_up}",
            "select": "patient_id,call_phone,call_language,preferred_time,patients(full_name)",
            "limit": "1000",
        }
        return await self._request("GET", "patient_call_preferences", params=params) or []

    async def upcoming_appointments(self, patient_ids: list[str], since: dt.date) -> list[dict[str, Any]]:
        """These patients' appointments from `since` on (any status; the planner decides)."""
        if not patient_ids:
            return []
        params = {
            "patient_id": f"in.({','.join(patient_ids)})",
            "appointment_date": f"gte.{since.isoformat()}",
            "select": "id,patient_id,appointment_date,start_time,doctor_name,status",
            "order": "appointment_date,start_time",
            "limit": "2000",
        }
        return await self._request("GET", "appointments", params=params) or []

    async def follow_up_prescriptions(self, patient_ids: list[str]) -> list[dict[str, Any]]:
        """APPROVED prescriptions of these patients: follow-up date and the doctor's follow-up instructions."""
        if not patient_ids:
            return []
        params = {
            "status": "eq.approved",
            "appointments.patient_id": f"in.({','.join(patient_ids)})",
            "select": (
                "id,version,approved_at,follow_up_date,follow_up_instructions,"
                "appointments!inner(id,patient_id,doctor_name),prescription_translations(language,follow_up_instructions)"
            ),
            "order": "approved_at.desc",
            "limit": "2000",
        }
        return await self._request("GET", "prescriptions", params=params) or []

    async def calls_by_keys(self, keys: list[str]) -> list[dict[str, Any]]:
        if not keys:
            return []
        quoted = ",".join(f'"{k}"' for k in keys)
        params = {"idempotency_key": f"in.({quoted})", "select": "id,idempotency_key,status,completed_at"}
        return await self._request("GET", "voice_calls", params=params) or []

    # ---- reading answers ----

    async def calls_to_read(self, completed_since: dt.datetime, limit: int = 10) -> list[dict[str, Any]]:
        """Answered calls with a transcript whose outcome nobody has read yet."""
        params = {
            "status": "eq.completed",
            "outcome": "is.null",
            "outcome_source": "is.null",
            "transcript": "not.is.null",
            "completed_at": f"gte.{completed_since.isoformat()}",
            "purpose": "in.(follow_up,medicine_reminder)",
            "select": "id,patient_id,purpose,language,custom_args,transcript",
            "order": "completed_at",
            "limit": str(limit),
        }
        return await self._request("GET", "voice_calls", params=params) or []

    async def mark_answer(self, call_id: str, values: dict[str, Any]) -> dict[str, Any] | None:
        """Store a reading, only if nobody (staff included) has set the outcome meanwhile."""
        params = {"id": f"eq.{call_id}", "outcome_source": "is.null", "outcome": "is.null", "select": "id"}
        rows = await self._request("PATCH", "voice_calls", params=params, json=values)
        return rows[0] if rows else None

    # ---- webhook inbox ----

    async def inbox_add(self, vyora_call_id: str | None, event: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        """Store a delivery; None if this call+event was already stored (a duplicate)."""
        rows = await self._request(
            "POST",
            "vyora_webhook_events",
            params={"on_conflict": "vyora_call_id,event", "select": "*"},
            json={"vyora_call_id": vyora_call_id, "event": event, "payload": payload},
            prefer="resolution=ignore-duplicates,return=representation",
        )
        return rows[0] if rows else None

    async def inbox_unprocessed(self, received_before: dt.datetime, limit: int = 50) -> list[dict[str, Any]]:
        params = {
            "processed_at": "is.null",
            "received_at": f"lt.{received_before.isoformat()}",
            "select": "*",
            "order": "received_at",
            "limit": str(limit),
        }
        return await self._request("GET", "vyora_webhook_events", params=params) or []

    async def inbox_done(self, event_id: int, error: str | None = None) -> None:
        await self._request(
            "PATCH",
            "vyora_webhook_events",
            params={"id": f"eq.{event_id}"},
            json={"processed_at": dt.datetime.now(dt.UTC).isoformat(), "error": error[:500] if error else None},
            prefer="return=minimal",
        )


class StaffVoiceRepository(SupabaseTable):
    """As the signed-in clinic staff member (RLS)."""

    table = "voice_calls"
    label = "phone calls"

    def __init__(self, token: str, http: httpx.AsyncClient = _http):
        super().__init__(token, http)
        self.base = f"{get_settings().supabase_url}/rest/v1"

    async def _on(self, method: str, table: str, *, params: dict, json: Any = None, prefer: str = "return=representation") -> Any:
        try:
            r = await self.http.request(
                method, f"{self.base}/{table}", params=params, json=json, headers={**self.headers, "Prefer": prefer}
            )
        except httpx.HTTPError as exc:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Could not reach the database") from exc
        if r.status_code >= 400:
            raise _db_error(r, self.label)
        return r.json() if r.content else None

    async def calls(self, *, limit: int, offset: int, patient_id: str | None = None) -> list[dict[str, Any]]:
        params = {"select": CALL_LOG_COLUMNS, "order": "created_at.desc", "limit": str(limit), "offset": str(offset)}
        if patient_id:
            params["patient_id"] = f"eq.{patient_id}"
        return await self._on("GET", "voice_calls", params=params) or []

    async def follow_ups(self, *, limit: int) -> list[dict[str, Any]]:
        params = {"purpose": "eq.follow_up", "select": CALL_LOG_COLUMNS, "order": "created_at.desc", "limit": str(limit)}
        return await self._on("GET", "voice_calls", params=params) or []

    async def review_call(self, call_id: str, values: dict[str, Any]) -> dict[str, Any] | None:
        """Staff check (or correct) a call's outcome; RLS requires reviewed_by to be the caller."""
        rows = await self._on("PATCH", "voice_calls", params={"id": f"eq.{call_id}", "select": CALL_LOG_COLUMNS}, json=values)
        return rows[0] if rows else None

    async def calls_since(self, since: dt.datetime) -> list[dict[str, Any]]:
        params = {"created_at": f"gte.{since.isoformat()}", "select": "mode,status,billed_credits_estimate", "limit": "2000"}
        return await self._on("GET", "voice_calls", params=params) or []

    async def agents(self) -> list[dict[str, Any]]:
        params = {"select": AGENT_COLUMNS, "order": "language,role"}
        return await self._on("GET", "voice_agents", params=params) or []

    async def save_agent(self, row: dict[str, Any]) -> dict[str, Any]:
        """Map a language (and role) to a Vyora agent: insert, or change the existing mapping.
        Changing the agent id resets wording_reviewed (database trigger)."""
        rows = await self._on(
            "POST",
            "voice_agents",
            params={"on_conflict": "language,role", "select": AGENT_COLUMNS},
            json=row,
            prefer="resolution=merge-duplicates,return=representation",
        )
        return rows[0]

    async def switch_agent(self, agent_id: str, active: bool) -> dict[str, Any] | None:
        rows = await self._on("PATCH", "voice_agents", params={"id": f"eq.{agent_id}", "select": AGENT_COLUMNS}, json={"active": active})
        return rows[0] if rows else None

    async def patient(self, patient_id: str) -> dict[str, Any] | None:
        rows = await self._on("GET", "patients", params={"id": f"eq.{patient_id}", "select": "id,full_name,phone,language"})
        return rows[0] if rows else None

    async def preferences(self, patient_id: str) -> dict[str, Any] | None:
        rows = await self._on("GET", "patient_call_preferences", params={"patient_id": f"eq.{patient_id}", "select": PREFERENCE_COLUMNS})
        return rows[0] if rows else None

    async def save_preferences(self, row: dict[str, Any]) -> dict[str, Any]:
        """Insert or update the patient's row (the database stamps who and when)."""
        rows = await self._on(
            "POST",
            "patient_call_preferences",
            params={"on_conflict": "patient_id", "select": PREFERENCE_COLUMNS},
            json=row,
            prefer="resolution=merge-duplicates,return=representation",
        )
        return rows[0]
