"""Delete a patient and everything about them (supabase/migrations/20261216090000_delete_patient.sql).

1. The database function `delete_patient` removes the rows in one transaction, as the signed-in staff
   member (it checks they are clinic staff), and returns what lives outside the database.
2. Their files (intake voice recordings, consultation-report attachments, interpreter session
   recordings) are removed from Storage.
   With the server's secret key when it is set, because a file is private to the doctor who
   uploaded it; otherwise with the staff member's own token, which removes only their own files.
3. Their appointments' Google Calendar events are deleted.

Steps 2 and 3 run after the rows are gone, so they can't be undone by a failure there: whatever
can't be removed is counted and reported, never silently left.
"""

import logging
from collections.abc import Callable
from typing import Any

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.google_calendar import GoogleCalendar
from app.repositories.supabase_rest import _db_error

log = logging.getLogger("samvad.patients")

AUDIO_BUCKET = "patient-audio"
REPORT_BUCKET = "report-files"
SESSION_BUCKET = "consultation-audio"

_http = httpx.AsyncClient(timeout=20)


async def _delete_rows(patient_id: str, token: str, http: httpx.AsyncClient) -> dict[str, Any]:
    s = get_settings()
    try:
        r = await http.post(
            f"{s.supabase_url}/rest/v1/rpc/delete_patient",
            json={"p_patient_id": patient_id},
            headers={"apikey": s.supabase_publishable_key, "Authorization": f"Bearer {token}"},
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Could not reach the database") from exc
    if not r.is_success:
        if r.status_code == 404 and "delete_patient" in r.text:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Deleting patients is not set up: apply the Supabase migrations")
        raise _db_error(r, "patients")
    return r.json() or {}


async def _remove_files(bucket: str, paths: list[str], token: str, http: httpx.AsyncClient) -> int:
    """Remove files; returns how many are gone (a file that was already missing counts as gone)."""
    paths = [p for p in paths if p]
    if not paths:
        return 0
    s = get_settings()
    key = s.supabase_secret_key or token
    headers = {"apikey": s.supabase_secret_key or s.supabase_publishable_key, "Authorization": f"Bearer {key}"}
    try:
        r = await http.request("DELETE", f"{s.supabase_url}/storage/v1/object/{bucket}", json={"prefixes": paths}, headers=headers)
    except httpx.HTTPError:
        log.warning("Could not reach Storage to remove %d %s files", len(paths), bucket)
        return 0
    if not r.is_success:
        log.warning("Storage refused removing %d %s files: %d", len(paths), bucket, r.status_code)
        return 0
    removed = {o.get("name") for o in (r.json() or []) if isinstance(o, dict)}
    # Storage lists what it removed; a path it doesn't list was either not ours to remove or not there.
    return len(removed)


async def _remove_events(event_ids: list[str], calendar_factory: Callable[[], GoogleCalendar]) -> int:
    if not event_ids:
        return 0
    try:
        calendar = calendar_factory()
    except HTTPException:
        log.warning("Google Calendar is not set up: %d events left", len(event_ids))
        return 0
    removed = 0
    for event_id in event_ids:
        try:
            await calendar.delete_event(event_id)
            removed += 1
        except HTTPException as exc:
            if "deleted in Google Calendar" in str(exc.detail) or "not found" in str(exc.detail):
                removed += 1  # already gone
            else:
                log.warning("Could not delete calendar event: %s", exc.detail)
    return removed


async def delete_patient(
    patient_id: str, *, token: str, calendar_factory: Callable[[], GoogleCalendar], http: httpx.AsyncClient | None = None
) -> dict[str, int]:
    http = http or _http
    gone = await _delete_rows(patient_id, token, http)
    audio = list(gone.get("audio_paths") or [])
    reports = list(gone.get("report_file_paths") or [])
    sessions = list(gone.get("session_audio_paths") or [])
    events = list(gone.get("calendar_event_ids") or [])
    files_removed = (
        await _remove_files(AUDIO_BUCKET, audio, token, http)
        + await _remove_files(REPORT_BUCKET, reports, token, http)
        + await _remove_files(SESSION_BUCKET, sessions, token, http)
    )
    events_removed = await _remove_events(events, calendar_factory)
    return {
        "appointments": int(gone.get("appointments") or 0),
        "calls": int(gone.get("calls") or 0),
        "interpreter_sessions": int(gone.get("interpreter_sessions") or 0),
        "files_removed": files_removed,
        "files_left": max(len(audio) + len(reports) + len(sessions) - files_removed, 0),
        "events_removed": events_removed,
        "events_left": len(events) - events_removed,
    }
