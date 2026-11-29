"""Prescriptions in Supabase, read and written as the signed-in doctor (RLS applies).

Writes go through the database functions save_prescription and save_prescription_translation,
so a prescription and its medicines change together or not at all.
"""

from typing import Any

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.repositories.report_repository import _in
from app.repositories.supabase_rest import SupabaseTable, _db_error, _http

SELECT = (
    "*,prescription_translations(*),"
    "prescription_medicines(*,prescription_medicine_translations(*))"
)


class PrescriptionRepository(SupabaseTable):
    table = "prescriptions"
    label = "prescriptions"

    def __init__(self, token: str, http: httpx.AsyncClient = _http):
        super().__init__(token, http)
        self.rpc = f"{get_settings().supabase_url}/rest/v1/rpc"

    async def get(self, appointment_uuid: str) -> dict[str, Any] | None:
        """The appointment's prescription with its medicines and translations, or None."""
        params = {"appointment_id": f"eq.{appointment_uuid}", "select": SELECT, "prescription_medicines.order": "position"}
        rows = await self._request("GET", params=params)
        return rows[0] if rows else None

    async def statuses(self, appointment_uuids: list[str]) -> dict[str, str]:
        """appointment uuid -> prescription status, for the appointments that have one."""
        if not appointment_uuids:
            return {}
        rows = await self._request("GET", params={"appointment_id": _in(appointment_uuids), "select": "appointment_id,status"})
        return {r["appointment_id"]: r["status"] for r in rows or []}

    async def save(self, appointment_uuid: str, version: int | None, doc: dict[str, Any]) -> None:
        await self._call("save_prescription", {"p_appointment_id": appointment_uuid, "p_version": version, "p_doc": doc})

    async def save_translation(self, appointment_uuid: str, version: int, language: str, doc: dict[str, Any]) -> None:
        await self._call(
            "save_prescription_translation",
            {"p_appointment_id": appointment_uuid, "p_version": version, "p_language": language, "p_doc": doc},
        )

    async def set_status(self, prescription_id: str, version: int, values: dict[str, Any]) -> None:
        """Change the status of exactly this version; 409 if it has changed since."""
        params = {"id": f"eq.{prescription_id}", "version": f"eq.{version}", "select": "id"}
        rows = await self._request("PATCH", params=params, json=values)
        if not rows:
            raise HTTPException(status.HTTP_409_CONFLICT, "This prescription was changed elsewhere. Reload it and try again")

    async def _call(self, function: str, args: dict[str, Any]) -> None:
        try:
            r = await self.http.post(f"{self.rpc}/{function}", json=args, headers=self.headers)
        except httpx.HTTPError as exc:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Could not reach the database") from exc
        if r.status_code >= 400:
            raise _db_error(r, self.label)
