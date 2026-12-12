"""Saved Interpreter sessions (supabase/migrations/20261218090000_interpreter_sessions.sql), read and
updated as the signed-in staff member: RLS lets any clinic staff member read one, and only the person
who recorded it save its summary.
"""

from typing import Any

from app.repositories.supabase_rest import SupabaseTable

COLUMNS = (
    "id,patient_id,doctor_id,doctor_name,recorded_by,doctor_language,patient_language,deaf,started_at,ended_at,"
    "turns,audio_path,summary,summary_status,summary_at,findings,patient:patients(full_name,patient_number,age,sex)"
)


class InterpreterSessionRepository(SupabaseTable):
    table = "interpreter_sessions"
    label = "interpreter sessions"

    async def get(self, session_id: str) -> dict[str, Any] | None:
        rows = await self._request("GET", params={"id": f"eq.{session_id}", "select": COLUMNS})
        return rows[0] if rows else None

    async def save_summary(
        self, session_id: str, *, summary: str | None, summary_status: str, findings: dict[str, Any] | None, at: str
    ) -> dict[str, Any] | None:
        rows = await self._request(
            "PATCH",
            params={"id": f"eq.{session_id}", "select": "id,summary,summary_status,summary_at"},
            json={"summary": summary, "summary_status": summary_status, "findings": findings, "summary_at": at},
        )
        return rows[0] if rows else None
