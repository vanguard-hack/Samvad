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
    "reviewed_at,prescription_id,off_script_quote,patients(full_name,patient_number)"
)
# One call in full (the call's own panel): the log columns plus the transcript and Vyora's analysis.
CALL_DETAIL_COLUMNS = CALL_LOG_COLUMNS.replace(
    ",patients(", ",vyora_call_id,vyora_agent_id,transcript,analysis,updated_at,patients(", 1
)
AGENT_COLUMNS ="id,language,vyora_locale,vyora_agent_id,role,script_version,wording_reviewed,active"
APPOINTMENT_COLUMNS = "id,appointment_id,patient_id,doctor_code,doctor_name,appointment_date,start_time,status"
OFFER_COLUMNS = (
    "call_id,slots,chosen_index,confirmed_index,state,doctor_code,doctor_name,replaces_appointment_id,follow_up_call_id,"
    "booked_appointment_id,confirmed_at,created_at,"
    # Two keys point at voice_calls (the booking call, and the follow-up call that led to it): name the
    # one meant, or PostgREST answers 300 "ambiguous" instead of rows.
    f"voice_calls!voice_slot_offers_call_id_fkey({CALL_LOG_COLUMNS})"
)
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
        if not r.is_success:  # 3xx too: PostgREST answers 300 for an ambiguous embed, never with rows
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

    # ---- booking calls (C) ----

    async def call_by_id(self, call_id: str) -> dict[str, Any] | None:
        params = {"id": f"eq.{call_id}", "select": "id,patient_id,purpose,appointment_id,follow_up_date,doctor_name"}
        rows = await self._request("GET", "voice_calls", params=params)
        return rows[0] if rows else None

    async def appointment_by_code(self, code: str) -> dict[str, Any] | None:
        params = {"appointment_id": f"eq.{code}", "select": APPOINTMENT_COLUMNS}
        rows = await self._request("GET", "appointments", params=params)
        return rows[0] if rows else None

    async def appointment_by_id(self, appointment_id: str) -> dict[str, Any] | None:
        rows = await self._request("GET", "appointments", params={"id": f"eq.{appointment_id}", "select": APPOINTMENT_COLUMNS})
        return rows[0] if rows else None

    async def last_doctor(self, patient_id: str) -> dict[str, Any] | None:
        """The patient's most recent appointment that wasn't cancelled (for its doctor)."""
        params = {
            "patient_id": f"eq.{patient_id}",
            "status": "neq.cancelled",
            "select": APPOINTMENT_COLUMNS,
            "order": "appointment_date.desc,start_time.desc",
            "limit": "1",
        }
        rows = await self._request("GET", "appointments", params=params)
        return rows[0] if rows else None

    async def insert_offer(self, row: dict[str, Any]) -> None:
        await self._request("POST", "voice_slot_offers", params={}, json=row, prefer="return=minimal")

    async def offer_for(self, call_id: str) -> dict[str, Any] | None:
        rows = await self._request("GET", "voice_slot_offers", params={"call_id": f"eq.{call_id}", "select": "call_id,slots,state,doctor_name"})
        return rows[0] if rows else None

    async def offer_answer(self, call_id: str, values: dict[str, Any]) -> None:
        """The patient's choice, read from the transcript, while staff haven't dealt with the request yet."""
        params = {"call_id": f"eq.{call_id}", "state": "eq.offered"}
        await self._request("PATCH", "voice_slot_offers", params=params, json=values, prefer="return=minimal")

    # ---- prescription read-back (D) ----

    async def latest_prescription(self, patient_id: str) -> dict[str, Any] | None:
        """The patient's most recent prescription, ANY status (a draft or reopened one must stop a
        read-back, not let an older approved one be read instead), with its medicines' coded fields."""
        params = {
            "appointments.patient_id": f"eq.{patient_id}",
            "select": (
                "id,version,status,approved_at,created_at,"
                "appointments!inner(patient_id,doctor_name,appointment_date,start_time),"
                # instructions only to say that there are some: their text is never read on the call
                "prescription_medicines(position,name,dosage,frequency,duration_value,duration_unit,instructions)"
            ),
            "limit": "200",
        }
        rows = await self._request("GET", "prescriptions", params=params) or []
        if not rows:
            return None

        def visit(r: dict[str, Any]) -> tuple[str, str, str]:
            a = r.get("appointments") or {}
            return (a.get("appointment_date") or "", a.get("start_time") or "", r.get("created_at") or "")

        return max(rows, key=visit)

    async def insert_questions(self, rows: list[dict[str, Any]]) -> None:
        """Questions the patient asked on a call (verbatim); a repeat of the same call+question is ignored."""
        if rows:
            await self._request(
                "POST", "patient_call_questions", params={"on_conflict": "call_id,question"}, json=rows,
                prefer="resolution=ignore-duplicates,return=minimal",
            )

    # ---- reading answers ----

    async def calls_to_read(self, completed_since: dt.datetime, limit: int = 10) -> list[dict[str, Any]]:
        """Answered calls with a transcript whose outcome nobody has read yet."""
        params = {
            "status": "eq.completed",
            "outcome": "is.null",
            "outcome_source": "is.null",
            "transcript": "not.is.null",
            "completed_at": f"gte.{completed_since.isoformat()}",
            "purpose": "in.(follow_up,medicine_reminder,booking,prescription_readback)",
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
        if not r.is_success:  # 3xx too: PostgREST answers 300 for an ambiguous embed, never with rows
            raise _db_error(r, self.label)
        return r.json() if r.content else None

    async def calls(self, *, limit: int, offset: int, patient_id: str | None = None) -> list[dict[str, Any]]:
        params = {"select": CALL_LOG_COLUMNS, "order": "created_at.desc", "limit": str(limit), "offset": str(offset)}
        if patient_id:
            params["patient_id"] = f"eq.{patient_id}"
        return await self._on("GET", "voice_calls", params=params) or []

    async def call(self, call_id: str) -> dict[str, Any] | None:
        rows = await self._on("GET", "voice_calls", params={"id": f"eq.{call_id}", "select": CALL_DETAIL_COLUMNS})
        return rows[0] if rows else None

    async def follow_ups(self, *, limit: int) -> list[dict[str, Any]]:
        params = {"purpose": "eq.follow_up", "select": CALL_LOG_COLUMNS, "order": "created_at.desc", "limit": str(limit)}
        return await self._on("GET", "voice_calls", params=params) or []

    async def review_call(self, call_id: str, values: dict[str, Any]) -> dict[str, Any] | None:
        """Staff check (or correct) a call's outcome; RLS requires reviewed_by to be the caller."""
        rows = await self._on("PATCH", "voice_calls", params={"id": f"eq.{call_id}", "select": CALL_LOG_COLUMNS}, json=values)
        return rows[0] if rows else None

    async def offers(self, *, open_only: bool, limit: int = 100) -> list[dict[str, Any]]:
        params = {"select": OFFER_COLUMNS, "order": "created_at.desc", "limit": str(limit)}
        if open_only:
            params["state"] = "in.(offered,proposed,manual)"
        return await self._on("GET", "voice_slot_offers", params=params) or []

    async def offer(self, call_id: str) -> dict[str, Any] | None:
        rows = await self._on("GET", "voice_slot_offers", params={"call_id": f"eq.{call_id}", "select": OFFER_COLUMNS})
        return rows[0] if rows else None

    async def update_offer(self, call_id: str, values: dict[str, Any]) -> None:
        """Confirm or close a booking request (RLS: clinic staff, in their own name, while still open)."""
        params = {"call_id": f"eq.{call_id}", "state": "in.(offered,proposed,manual)"}
        await self._on("PATCH", "voice_slot_offers", params=params, json=values, prefer="return=minimal")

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
        params = {"id": f"eq.{patient_id}", "select": "id,full_name,phone,language,patient_number,age"}
        rows = await self._on("GET", "patients", params=params)
        return rows[0] if rows else None

    async def questions(self, patient_id: str, *, limit: int = 50) -> list[dict[str, Any]]:
        params = {
            "patient_id": f"eq.{patient_id}", "order": "created_at.desc", "limit": str(limit),
            "select": "id,call_id,question,english,excerpt,language,status,answered_at,created_at,voice_calls(purpose,completed_at)",
        }
        return await self._on("GET", "patient_call_questions", params=params) or []

    async def answer_question(self, question_id: str, values: dict[str, Any]) -> dict[str, Any] | None:
        """Mark a question answered (RLS: clinic staff, in their own name, while it is open)."""
        params = {"id": f"eq.{question_id}", "status": "eq.open", "select": "id,status,answered_at"}
        rows = await self._on("PATCH", "patient_call_questions", params=params, json=values)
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
