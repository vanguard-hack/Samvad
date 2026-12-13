"""Saved Interpreter sessions: the AI summary (only from what was said, fixed sections) and the PDF."""

import asyncio
import datetime as dt
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_session
from app.main import app
from app.repositories.interpreter_session_repository import InterpreterSessionRepository
from app.services import interpreter_session_pdf, interpreter_session_service as svc

SESSION_ID = "6b1f0a52-3c1e-4c55-9a43-1f2e3d4c5b6a"
TURNS = [
    {"speaker": "doctor", "language": "en", "target": "hi", "text": "What brings you in today?", "translation": "आज आप किस वजह से आए हैं?", "engine": "claude", "sure": True, "at": 1765530000000},
    {"speaker": "patient", "language": "hi", "target": "en", "text": "मुझे 3 दिन से बुखार है, sugar भी high है।", "translation": "I have had a fever for 3 days, sugar is also high.", "engine": "claude", "sure": True, "at": 1765530020000},
    {"speaker": "doctor", "language": "en", "target": "hi", "text": "Take Paracetamol 650 mg twice a day for 3 days.", "translation": "Paracetamol 650 mg दिन में 2 बार 3 दिन तक लें।", "engine": "sarvam", "sure": False, "at": 1765530040000},
]
SESSION = {
    "id": SESSION_ID, "patient_id": "p1", "doctor_id": "d1", "doctor_name": "Dr. Kavita Menon", "recorded_by": "user-1",
    "doctor_language": "en", "patient_language": "hi", "deaf": False,
    "started_at": "2026-12-12T09:00:00Z", "ended_at": "2026-12-12T09:07:30Z", "turns": TURNS, "audio_path": "user-1/x.webm",
    "summary": None, "summary_status": "pending", "summary_at": None,
    "patient": {"full_name": "Lakshmi Rao", "patient_number": 1003, "age": 54, "sex": "F"},
}
FORM = {
    "reason": "Fever for 3 days and high sugar.",
    "patient_said": ["Fever for 3 days.", "Sugar is high."],
    "doctor_said": ["Advised Paracetamol."],
    "medicines": ["Paracetamol 650 mg twice a day for 3 days."],
    "follow_up": [],
    "to_check": ["The last translation was by the backup translator."],
    "prescribed": [{"text": "Paracetamol 650 mg twice a day for 3 days", "turn": 3}],
    "critical_remarks": [],
}
SURE = [*TURNS[:2], {**TURNS[2], "sure": True}]  # the doctor's last turn, speaker confirmed


def run(coro):
    return asyncio.run(coro)


# ---- the summary text ----

def test_transcript_has_every_turn_with_its_translation():
    text = svc.transcript(SESSION)
    assert "1. Doctor (English): What brings you in today?" in text
    assert "2. Patient (Hindi): मुझे 3 दिन से बुखार है" in text
    assert "Translation into English: I have had a fever for 3 days" in text


def test_summary_has_a_heading_per_section_and_leaves_empty_ones_out():
    out = svc.format_summary(FORM)
    assert out.startswith("Reason for visit\nFever for 3 days and high sugar.")
    assert "Medicines, doses and numbers mentioned\n- Paracetamol 650 mg twice a day for 3 days." in out
    assert "Follow-up" not in out  # nothing was said about it
    assert out.count("\n\n") == 4  # five sections


class FakeRepo:
    def __init__(self, session, saves=True):
        self.session, self.saves, self.saved = session, saves, None

    async def get(self, session_id):
        return self.session if session_id == SESSION_ID else None

    async def save_summary(self, session_id, *, summary, summary_status, findings, at):
        self.saved = (summary, summary_status)
        self.findings = findings
        return {"id": session_id} if self.saves else None


@pytest.fixture
def repo(monkeypatch):
    holder = {"repo": FakeRepo(SESSION)}
    monkeypatch.setattr(svc, "InterpreterSessionRepository", lambda token: holder["repo"])
    return holder


def test_writes_and_saves_the_summary(repo, monkeypatch):
    repo["repo"] = FakeRepo({**SESSION, "turns": SURE})

    async def claude(session, text):
        assert "Paracetamol 650 mg" in text
        return FORM

    monkeypatch.setattr(svc, "_ask_claude", claude)
    out = run(svc.write_summary(SESSION_ID, "token"))
    assert out["summaryStatus"] == "ready" and out["summary"].startswith("Reason for visit")
    assert repo["repo"].saved[1] == "ready"
    assert out["findings"] == {"medicines": [{"text": "Paracetamol 650 mg twice a day for 3 days", "turn": 3, "at": 1765530040000}], "remarks": []}
    assert repo["repo"].findings == out["findings"]


# ---- the findings: prescribed medicines and critical remarks ----

def test_findings_come_only_from_turns_the_doctor_certainly_spoke():
    form = {
        "prescribed": [
            {"text": "Paracetamol 650 mg twice a day for 3 days", "turn": 3},  # speaker guessed: dropped
            {"text": "Sugar tablet", "turn": 2},  # the patient's words: never a prescription
        ],
        "critical_remarks": [{"text": "Fever for 3 days", "turn": 1}],  # turn 1 has no 3: a number made up
    }
    assert svc.pick_findings(form, SESSION) == {"medicines": [], "remarks": []}
    assert svc.pick_findings(form, {**SESSION, "turns": SURE})["medicines"] == [
        {"text": "Paracetamol 650 mg twice a day for 3 days", "turn": 3, "at": 1765530040000}
    ]


def test_findings_numbers_must_be_in_the_turn():
    turns = [{"speaker": "doctor", "language": "hi", "target": "en", "text": "मेटफॉर्मिन ५०० mg रोज़ 2 बार", "translation": "Metformin 500 mg twice daily",
              "sure": True, "at": 1}]
    session = {**SESSION, "turns": turns}
    keep = svc.pick_findings({"prescribed": [{"text": "Metformin 500 mg twice daily", "turn": 1}], "critical_remarks": []}, session)
    assert len(keep["medicines"]) == 1  # ५०० is 500
    changed = svc.pick_findings({"prescribed": [{"text": "Metformin 850 mg twice daily", "turn": 1}], "critical_remarks": []}, session)
    assert changed["medicines"] == []


@pytest.mark.parametrize("bad", [None, "x", [{"text": "", "turn": 1}], [{"text": "X", "turn": 0}], [{"text": "X", "turn": 9}], [{"text": "X", "turn": True}], ["X"]])
def test_findings_ignore_malformed_items(bad):
    assert svc.pick_findings({"prescribed": bad, "critical_remarks": bad}, {**SESSION, "turns": SURE}) == {"medicines": [], "remarks": []}


def test_claude_unavailable_is_saved_as_failed(repo, monkeypatch):
    async def claude(session, text):
        return None

    monkeypatch.setattr(svc, "_ask_claude", claude)
    assert run(svc.write_summary(SESSION_ID, "token")) == {"summary": None, "summaryStatus": "failed", "findings": None}
    assert repo["repo"].saved == (None, "failed")


def test_nothing_said_needs_no_summary(repo, monkeypatch):
    repo["repo"] = FakeRepo({**SESSION, "turns": []})

    async def claude(session, text):  # never asked
        raise AssertionError("Claude was asked to summarise nothing")

    monkeypatch.setattr(svc, "_ask_claude", claude)
    assert run(svc.write_summary(SESSION_ID, "token"))["summaryStatus"] == "none"


def test_only_the_recorder_saves_a_summary(repo, monkeypatch):
    repo["repo"] = FakeRepo(SESSION, saves=False)  # RLS updated no row

    async def claude(session, text):
        return {"reason": "X"}

    monkeypatch.setattr(svc, "_ask_claude", claude)
    with pytest.raises(HTTPException) as err:
        run(svc.write_summary(SESSION_ID, "token"))
    assert err.value.status_code == 403


def test_unknown_session_is_404(repo):
    with pytest.raises(HTTPException) as err:
        run(svc.write_summary("00000000-0000-0000-0000-000000000000", "token"))
    assert err.value.status_code == 404


def test_claude_is_asked_with_the_form_tool(monkeypatch):
    seen = {}

    class Messages:
        async def create(self, **kwargs):
            seen.update(kwargs)
            return SimpleNamespace(stop_reason="tool_use", content=[SimpleNamespace(type="tool_use", input=FORM)])

    class Client:
        messages = Messages()

        def with_options(self, **_):
            return self

    import app.core.bedrock as bedrock_module

    monkeypatch.setattr(bedrock_module, "bedrock", lambda region=None: Client())
    out = run(svc._ask_claude(SESSION, svc.transcript(SESSION)))
    assert out == FORM
    assert seen["tool_choice"] == {"type": "tool", "name": "record_summary"}
    assert "<data" in seen["messages"][0]["content"]  # the conversation is fenced as data


# ---- the PDF ----

def test_pdf_has_summary_and_every_script():
    out = interpreter_session_pdf.render({**SESSION, "summary": svc.format_summary(FORM), "summary_status": "ready"},
                                         generated_at=dt.datetime(2026, 12, 12, 10, tzinfo=dt.UTC))
    assert out.startswith(b"%PDF")


@pytest.mark.parametrize("state", ["pending", "failed", "none"])
def test_pdf_without_a_summary(state):
    assert interpreter_session_pdf.render({**SESSION, "summary": None, "summary_status": state}).startswith(b"%PDF")


def test_pdf_for_a_deaf_patient_and_a_long_session():
    long = [{**TURNS[0], "text": TURNS[0]["text"] * 15} for _ in range(80)]
    out = interpreter_session_pdf.render({**SESSION, "deaf": True, "patient_language": None, "turns": long})
    assert out.startswith(b"%PDF")


# ---- the endpoints ----

client = TestClient(app)


@pytest.fixture
def signed_in(monkeypatch):
    async def get(self, session_id):
        return SESSION if session_id == SESSION_ID else None

    monkeypatch.setattr(InterpreterSessionRepository, "get", get)
    app.dependency_overrides[current_session] = lambda: ("user-1", "token")
    yield
    app.dependency_overrides.clear()


def test_pdf_endpoint(signed_in):
    r = client.get(f"/api/interpreter/sessions/{SESSION_ID}/pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    assert 'filename="samvad-interpreter-SMV-1003-2026-12-12.pdf"' in r.headers["content-disposition"]
    assert client.get("/api/interpreter/sessions/00000000-0000-0000-0000-000000000000/pdf").status_code == 404
    assert client.get("/api/interpreter/sessions/not-a-uuid/pdf").status_code == 422


def test_summary_endpoint(signed_in, monkeypatch):
    async def write(session_id, token):
        assert token == "token"
        return {"summary": "Reason for visit\nX", "summaryStatus": "ready"}

    monkeypatch.setattr(svc, "write_summary", write)
    r = client.post(f"/api/interpreter/sessions/{SESSION_ID}/summary")
    assert r.status_code == 200 and r.json()["summaryStatus"] == "ready"


def test_endpoints_need_sign_in():
    assert client.post(f"/api/interpreter/sessions/{SESSION_ID}/summary").status_code == 401
    assert client.get(f"/api/interpreter/sessions/{SESSION_ID}/pdf").status_code == 401


def test_claude_unavailable_keeps_the_offline_summary(repo, monkeypatch):
    box = {"medicines": [{"text": "Paracetamol, 650 mg", "turn": 0, "at": None}], "remarks": []}
    repo["repo"] = FakeRepo({**SESSION, "turns": SURE, "summary": "Reason for visit\nFever", "summary_status": "ready", "findings": box})

    async def claude(session, text):
        return None

    monkeypatch.setattr(svc, "_ask_claude", claude)
    out = run(svc.write_summary(SESSION_ID, "token"))
    assert out == {"summary": "Reason for visit\nFever", "summaryStatus": "ready", "findings": box}
    assert repo["repo"].saved is None  # the box's summary is not overwritten


def test_summary_list_sent_as_a_string_is_not_split_into_letters():
    out = svc.format_summary({**FORM, "patient_said": "Fever for 3 days\n- Headache"})
    assert "- Fever for 3 days\n- Headache" in out
    assert "\n- F\n" not in out
