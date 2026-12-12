"""Deleting a patient: rows through the database function, then files and calendar events.

Fakes only (httpx MockTransport for Supabase, a fake calendar): nothing real is touched.
"""

import asyncio
import json
import uuid

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_session
from app.api.endpoints import patients as patients_ep
from app.main import app
from app.services import patient_deletion as pd
from tests.test_voice import settings

PATIENT = str(uuid.uuid4())
GONE = {
    "appointments": 2, "calls": 1,
    "calendar_event_ids": ["ev1", "ev2"],
    "audio_paths": ["doc/p/001-patient-name.wav", "doc/p/002-patient-age.wav"],
    "report_file_paths": ["doc/r/scan.pdf"],
}


def run(coro):
    return asyncio.run(coro)


class Supabase:
    """Records requests; answers the RPC and Storage like the real APIs."""

    def __init__(self, rpc=None, storage_ok=True, removes=None):
        self.requests: list[httpx.Request] = []
        self.rpc = rpc or httpx.Response(200, json=GONE)
        self.storage_ok = storage_ok
        self.removes = removes  # how many of each batch Storage reports as removed (None = all)

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.path.endswith("/rpc/delete_patient"):
            return self.rpc
        if request.url.path.startswith("/storage/v1/object/"):
            if not self.storage_ok:
                return httpx.Response(403, json={"message": "nope"})
            paths = json.loads(request.content)["prefixes"]
            keep = paths if self.removes is None else paths[: self.removes]
            return httpx.Response(200, json=[{"name": p} for p in keep])
        return httpx.Response(404)

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handler))


class Calendar:
    def __init__(self, fail: dict[str, str] | None = None):
        self.deleted: list[str] = []
        self.fail = fail or {}

    async def delete_event(self, event_id):
        if event_id in self.fail:
            raise HTTPException(502, self.fail[event_id])
        self.deleted.append(event_id)


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(pd, "get_settings", lambda: settings(supabase_secret_key="sb_secret_x"))


def delete(supabase, calendar=None):
    cal = calendar or Calendar()
    return run(pd.delete_patient(PATIENT, token="staff-jwt", calendar_factory=lambda: cal, http=supabase.client())), cal


def test_rows_files_and_events_all_go():
    sb = Supabase()
    out, cal = delete(sb)
    assert out == {"appointments": 2, "calls": 1, "interpreter_sessions": 0, "files_removed": 3, "files_left": 0, "events_removed": 2, "events_left": 0}
    rpc, audio, reports = sb.requests
    # The rows go as the signed-in staff member, so the database checks they are clinic staff.
    assert rpc.headers["authorization"] == "Bearer staff-jwt" and json.loads(rpc.content) == {"p_patient_id": PATIENT}
    assert audio.url.path == "/storage/v1/object/patient-audio" and reports.url.path == "/storage/v1/object/report-files"
    # Files are private to whoever uploaded them: the server key removes them whoever deletes.
    assert audio.headers["authorization"] == "Bearer sb_secret_x"
    assert cal.deleted == ["ev1", "ev2"]


def test_without_the_secret_key_files_are_removed_as_the_staff_member(monkeypatch):
    monkeypatch.setattr(pd, "get_settings", lambda: settings(supabase_secret_key=""))
    sb = Supabase(removes=1)  # Storage only removes the ones this staff member uploaded
    out, _ = delete(sb)
    assert sb.requests[1].headers["authorization"] == "Bearer staff-jwt"
    assert out["files_removed"] == 2 and out["files_left"] == 1


def test_what_cannot_be_removed_is_counted_not_hidden():
    sb = Supabase(storage_ok=False)
    out, cal = delete(sb, Calendar(fail={"ev1": "Google Calendar is busy, try again shortly"}))
    assert out["files_left"] == 3 and out["events_removed"] == 1 and out["events_left"] == 1


def test_an_event_already_deleted_in_google_counts_as_removed():
    out, _ = delete(Supabase(), Calendar(fail={"ev2": "The calendar event was deleted in Google Calendar"}))
    assert out["events_removed"] == 2 and out["events_left"] == 0


def test_no_google_calendar_leaves_the_events_counted():
    def not_set_up():
        raise HTTPException(503, "Google sign-in is not configured")

    out = run(pd.delete_patient(PATIENT, token="t", calendar_factory=not_set_up, http=Supabase().client()))
    assert out["events_removed"] == 0 and out["events_left"] == 2


@pytest.mark.parametrize(("response", "code", "detail"), [
    (httpx.Response(403, json={"code": "PT403", "message": "Only clinic staff can delete patients"}), 403, "Only clinic staff"),
    (httpx.Response(404, json={"code": "PT404", "message": "Patient not found"}), 404, "Patient not found"),
    (httpx.Response(404, json={"code": "PGRST202", "message": "Could not find the function public.delete_patient"}), 503, "apply the Supabase migrations"),
])
def test_refusals_delete_nothing_else(response, code, detail):
    sb = Supabase(rpc=response)
    cal = Calendar()
    with pytest.raises(HTTPException) as err:
        run(pd.delete_patient(PATIENT, token="t", calendar_factory=lambda: cal, http=sb.client()))
    assert err.value.status_code == code and detail in err.value.detail
    assert len(sb.requests) == 1 and cal.deleted == []  # no files or events touched


def test_the_endpoint(monkeypatch):
    sb, cal = Supabase(), Calendar()
    monkeypatch.setattr(pd, "_http", sb.client())
    app.dependency_overrides.update({
        current_session: lambda: ("staff-1", "staff-jwt"),
        patients_ep.calendar_factory: lambda: (lambda: cal),
    })
    try:
        r = TestClient(app).delete(f"/api/patients/{PATIENT}")
    finally:
        app.dependency_overrides.clear()
    assert r.status_code == 200 and r.json() == {
        "appointments": 2, "calls": 1, "interpreterSessions": 0, "filesRemoved": 3, "filesLeft": 0, "eventsRemoved": 2, "eventsLeft": 0,
    }
    assert TestClient(app).delete("/api/patients/not-a-uuid").status_code in (401, 422)
