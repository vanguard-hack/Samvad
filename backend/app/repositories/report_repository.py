"""Consultation reports in Supabase, read and written as the signed-in doctor (RLS applies).

Tables: consultation_reports, consultation_report_links (earlier appointments a
report refers to) and consultation_report_files (uploads; the bytes live in the
private "report-files" storage bucket, written here with the doctor's own token).
"""

from typing import Any
from urllib.parse import quote

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.repositories.supabase_rest import SupabaseTable, _db_error, _http

REPORT_BUCKET = "report-files"
SUMMARY_COLUMNS = "appointment_id,status,chief_complaint,follow_up_date"
FILE_COLUMNS = "id,report_id,storage_path,file_name,content_type,size_bytes,created_at"
PATIENT_RECORD_COLUMNS = (
    "id,patient_number,full_name,age,sex,language,allergies,conditions,medicines,clinic,reason,visits,last_visit"
)


def _in(values: list[str]) -> str:
    """A PostgREST `in` filter value; the values are uuids or APT-#### ids (no quoting needed)."""
    return f"in.({','.join(values)})"


class ReportRepository(SupabaseTable):
    table = "consultation_reports"
    label = "reports"

    async def get_by_appointment(self, appointment_uuid: str) -> dict[str, Any] | None:
        rows = await self._request("GET", params={"appointment_id": f"eq.{appointment_uuid}", "select": "*"})
        return rows[0] if rows else None

    async def for_appointments(self, appointment_uuids: list[str], columns: str = SUMMARY_COLUMNS) -> list[dict[str, Any]]:
        """The reports of these appointments (only the doctor's own, by RLS)."""
        if not appointment_uuids:
            return []
        return await self._request("GET", params={"appointment_id": _in(appointment_uuids), "select": columns}) or []

    async def insert(self, values: dict[str, Any]) -> dict[str, Any]:
        rows = await self._request("POST", params={"select": "*"}, json=values)
        return rows[0]

    async def update(self, report_id: str, values: dict[str, Any]) -> dict[str, Any]:
        rows = await self._request("PATCH", params={"id": f"eq.{report_id}", "select": "*"}, json=values)
        if not rows:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Report not found")
        return rows[0]


class ReportLinkRepository(SupabaseTable):
    table = "consultation_report_links"
    label = "report links"

    async def appointment_ids(self, report_id: str) -> list[str]:
        rows = await self._request("GET", params={"report_id": f"eq.{report_id}", "select": "appointment_id"})
        return [r["appointment_id"] for r in rows or []]

    async def replace(self, report_id: str, appointment_uuids: list[str]) -> None:
        await self._request("DELETE", params={"report_id": f"eq.{report_id}"}, prefer="return=minimal")
        if appointment_uuids:
            await self._request(
                "POST",
                params={},
                json=[{"report_id": report_id, "appointment_id": a} for a in appointment_uuids],
                prefer="return=minimal",
            )


class ReportTranslationRepository(SupabaseTable):
    """The report in the patient's language: one row per report and language."""

    table = "consultation_report_translations"
    label = "report translations"

    async def get(self, report_id: str, language: str) -> dict[str, Any] | None:
        params = {"report_id": f"eq.{report_id}", "language": f"eq.{language}", "select": "*"}
        rows = await self._request("GET", params=params)
        return rows[0] if rows else None

    async def upsert(self, report_id: str, language: str, values: dict[str, Any]) -> dict[str, Any]:
        rows = await self._request(
            "POST",
            params={"on_conflict": "report_id,language", "select": "*"},
            json={"report_id": report_id, "language": language, **values},
            prefer="resolution=merge-duplicates,return=representation",
        )
        return rows[0]

    async def delete(self, report_id: str, language: str) -> None:
        params = {"report_id": f"eq.{report_id}", "language": f"eq.{language}"}
        await self._request("DELETE", params=params, prefer="return=minimal")


class ReportFileRepository(SupabaseTable):
    table = "consultation_report_files"
    label = "report files"

    async def list(self, report_id: str) -> list[dict[str, Any]]:
        params = {"report_id": f"eq.{report_id}", "select": FILE_COLUMNS, "order": "created_at"}
        return await self._request("GET", params=params) or []

    async def get(self, report_id: str, file_id: str) -> dict[str, Any] | None:
        params = {"id": f"eq.{file_id}", "report_id": f"eq.{report_id}", "select": FILE_COLUMNS}
        rows = await self._request("GET", params=params)
        return rows[0] if rows else None

    async def insert(self, values: dict[str, Any]) -> dict[str, Any]:
        rows = await self._request("POST", params={"select": FILE_COLUMNS}, json=values)
        return rows[0]

    async def delete(self, file_id: str) -> None:
        await self._request("DELETE", params={"id": f"eq.{file_id}"}, prefer="return=minimal")


class AppointmentRecords(SupabaseTable):
    """Appointment rows by database id or patient, for reports and patient history."""

    table = "appointments"
    label = "appointments"

    async def by_codes(self, appointment_ids: list[str]) -> list[dict[str, Any]]:
        if not appointment_ids:
            return []
        return await self._request("GET", params={"appointment_id": _in(appointment_ids), "select": "*"}) or []

    async def by_uuids(self, uuids: list[str]) -> list[dict[str, Any]]:
        if not uuids:
            return []
        params = {"id": _in(uuids), "select": "*", "order": "appointment_date.desc,start_time.desc"}
        return await self._request("GET", params=params) or []

    async def for_patient(self, patient_uuid: str, limit: int = 100) -> list[dict[str, Any]]:
        params = {
            "patient_id": f"eq.{patient_uuid}",
            "select": "*",
            "order": "appointment_date.desc,start_time.desc",
            "limit": str(limit),
        }
        return await self._request("GET", params=params) or []


class PatientRecords(SupabaseTable):
    table = "patients"
    label = "patients"

    async def get(self, patient_uuid: str) -> dict[str, Any] | None:
        rows = await self._request("GET", params={"id": f"eq.{patient_uuid}", "select": PATIENT_RECORD_COLUMNS})
        return rows[0] if rows else None

    async def by_number(self, patient_number: int) -> dict[str, Any] | None:
        params = {"patient_number": f"eq.{patient_number}", "select": PATIENT_RECORD_COLUMNS}
        rows = await self._request("GET", params=params)
        return rows[0] if rows else None


class ReportStorage:
    """The private "report-files" bucket over the Storage REST API, as the signed-in doctor."""

    def __init__(self, token: str, http: httpx.AsyncClient = _http):
        s = get_settings()
        self.base = f"{s.supabase_url}/storage/v1"
        self.headers = {"apikey": s.supabase_publishable_key, "Authorization": f"Bearer {token}"}
        self.http = http

    def _object(self, path: str) -> str:
        return f"{self.base}/object/{REPORT_BUCKET}/{quote(path)}"

    async def upload(self, path: str, data: bytes, content_type: str) -> None:
        headers = {**self.headers, "Content-Type": content_type, "x-upsert": "false"}
        r = await self._send("POST", self._object(path), content=data, headers=headers)
        if r.status_code >= 400:
            raise _storage_error(r)

    async def signed_url(self, path: str, expires_in: int) -> str:
        url = f"{self.base}/object/sign/{REPORT_BUCKET}/{quote(path)}"
        r = await self._send("POST", url, json={"expiresIn": expires_in}, headers=self.headers)
        if r.status_code >= 400:
            raise _storage_error(r)
        signed = r.json().get("signedURL") or r.json().get("signedUrl") or ""
        return f"{self.base}{signed}" if signed.startswith("/") else signed

    async def remove(self, paths: list[str]) -> None:
        if not paths:
            return
        r = await self._send("DELETE", f"{self.base}/object/{REPORT_BUCKET}", json={"prefixes": paths}, headers=self.headers)
        if r.status_code >= 400:
            raise _storage_error(r)

    async def _send(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        try:
            return await self.http.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Could not reach file storage") from exc


def _storage_error(r: httpx.Response) -> HTTPException:
    if r.status_code == 413:
        return HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "The file is too large")
    if r.status_code in (400, 404) and "Bucket not found" in r.text:
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "File storage is not set up, apply the Supabase migrations")
    if r.status_code == 409:
        return HTTPException(status.HTTP_409_CONFLICT, "A file with that name already exists")
    return _db_error(r, "report files")
