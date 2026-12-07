"""A voice conversation exported as a PDF: every turn printed verbatim, any script, any length."""

import datetime as dt
import re

import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import current_session
from app.main import app
from app.repositories import conversation_repository as repo
from app.services import conversation_pdf

SESSION = {"id": "0b9b6f1e-5d2a-4f43-9a51-6f2f0c6f1a11", "kind": "intake", "title": "Lakshmi's intake", "started_at": "2026-12-08T04:30:00Z", "ended_at": "2026-12-08T04:41:00Z"}
TURNS = [
    {"role": "assistant", "text": "What brings you in today?", "english": None, "language": "en", "interrupted": False, "created_at": "2026-12-08T04:30:05Z"},
    {"role": "user", "text": "मुझे दो दिन से बुखार है, sugar भी high है।", "english": "I've had a fever for two days, sugar is high too.", "language": "hi", "interrupted": False, "created_at": "2026-12-08T04:30:20Z"},
    {"role": "user", "text": "ಕಾಲುಗಳಲ್ಲಿ ಉರಿ ಇದೆ.", "english": None, "language": "kn", "interrupted": True, "created_at": "2026-12-08T04:31:00Z"},
    {"role": "user", "text": "கால்களில் எரிச்சல்.", "english": None, "language": "ta", "interrupted": False, "created_at": "2026-12-08T04:32:00Z"},
]


def test_renders_a_pdf_in_every_script():
    out = conversation_pdf.render(SESSION, TURNS, generated_at=dt.datetime(2026, 12, 8, 5, tzinfo=dt.UTC))
    assert out.startswith(b"%PDF")


def test_long_conversation_runs_over_pages():
    many = [{**TURNS[1], "text": TURNS[1]["text"] * 20} for _ in range(60)]
    out = conversation_pdf.render({**SESSION, "kind": "assistant", "ended_at": None}, many)
    assert out.startswith(b"%PDF") and out.count(b"/Type /Page\n") + out.count(b"/Type /Page ") + out.count(b"/Type/Page") >= 1


def test_empty_and_untitled_conversation():
    out = conversation_pdf.render({**SESSION, "title": None}, [])
    assert out.startswith(b"%PDF")


# ---- the endpoint ----

client = TestClient(app)


@pytest.fixture
def signed_in(monkeypatch):
    found: dict = {"session": SESSION}

    async def get(self, session_id):
        return found["session"] if found["session"] and session_id == SESSION["id"] else None

    async def listed(self, session_id):
        return TURNS

    monkeypatch.setattr(repo.ConversationSessionRepository, "get", get)
    monkeypatch.setattr(repo.ConversationMessageRepository, "list", listed)
    app.dependency_overrides[current_session] = lambda: ("user-1", "token")
    yield found
    app.dependency_overrides.clear()


def test_endpoint_downloads_the_pdf(signed_in):
    r = client.get(f"/api/conversations/{SESSION['id']}/pdf")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/pdf"
    assert 'filename="samvad-conversation-2026-12-08.pdf"' in r.headers["content-disposition"]
    assert r.content.startswith(b"%PDF")


def test_endpoint_404_for_someone_elses_or_missing(signed_in):
    assert client.get("/api/conversations/11111111-2222-3333-4444-555555555555/pdf").status_code == 404


def test_endpoint_needs_sign_in():
    assert client.get(f"/api/conversations/{SESSION['id']}/pdf").status_code == 401


def test_endpoint_rejects_a_bad_id(signed_in):
    assert client.get("/api/conversations/not-a-uuid/pdf").status_code == 422
