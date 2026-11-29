"""Samvad Assistant chat history: saving, listing, opening, resuming and deleting chats.

The agent (Claude) and Supabase are faked; the repositories are tested against mocked HTTP.
"""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_session, current_user
from app.api.endpoints.samvad_agent import chat_messages, chat_sessions
from app.core import config
from app.main import app
from app.repositories import supabase_rest
from app.repositories.agent_chat_repository import AgentMessageRepository, AgentSessionRepository
from app.schemas.samvad_agent import AgentQueryOut
from app.services.samvad_agent_service import wispr_agent

client = TestClient(app)
USER = "doctor-1"
CHAT = "22222222-2222-4222-8222-222222222222"
APPOINTMENT = {
    "id": "APT-2021", "date": "2027-01-05", "start": "10:00", "end": "10:30", "language": "kn",
    "patient": {"id": "SMV-1001", "name": "Lakshmi Narayan"},
    "doctor": {"id": "DOC-03", "name": "Dr. Farah Siddiqui", "department": "endocrinology"},
}


class FakeSessions:
    def __init__(self):
        self.rows: dict[str, dict] = {}
        self.fail: HTTPException | None = None

    async def ensure(self, session_id, title):
        if self.fail:
            raise self.fail
        self.rows.setdefault(session_id, {"id": session_id, "title": title, "started_at": "2027-01-05T10:00:00+00:00",
                                          "last_message_at": "2027-01-05T10:00:00+00:00"})

    async def list(self, limit, before):
        rows = sorted(self.rows.values(), key=lambda r: r["last_message_at"], reverse=True)
        if before:
            rows = [r for r in rows if r["last_message_at"] < before]
        return [{**r, "assistant_messages": [{"count": 2}]} for r in rows[:limit]]

    async def get(self, session_id):
        return self.rows.get(session_id)

    async def delete(self, session_id):
        return self.rows.pop(session_id, None) is not None


class FakeMessages:
    def __init__(self):
        self.rows: list[dict] = []

    async def add_turn(self, session_id, question, answer, details, language):
        n = len(self.rows)
        self.rows += [
            {"session_id": session_id, "id": n + 1, "role": "user", "text": question, "details": None, "created_at": "2027-01-05T10:00:00+00:00"},
            {"session_id": session_id, "id": n + 2, "role": "assistant", "text": answer, "details": details, "created_at": "2027-01-05T10:00:01+00:00"},
        ]

    async def list(self, session_id, limit=None):
        rows = [r for r in self.rows if r["session_id"] == session_id]
        return rows[-limit:] if limit else rows


@pytest.fixture
def fakes(monkeypatch):
    sessions, messages = FakeSessions(), FakeMessages()
    asked: list[tuple] = []

    async def fake_query(user_id, token, body):
        asked.append((user_id, token, body.query, list(wispr_agent._history((user_id, str(body.session_id))))))
        return AgentQueryOut(
            session_id=body.session_id, response="One appointment.\n\nIt is at 10 AM.", paragraphs=["One appointment.", "It is at 10 AM."],
            appointment_ids=["APT-2021"], appointments=[APPOINTMENT], suggestions=["And tomorrow?"],
        )

    monkeypatch.setattr(wispr_agent, "query", fake_query)
    monkeypatch.setattr(wispr_agent, "_sessions", type(wispr_agent._sessions)())
    app.dependency_overrides[current_user] = lambda: USER
    app.dependency_overrides[current_session] = lambda: (USER, "token")
    app.dependency_overrides[chat_sessions] = lambda: sessions
    app.dependency_overrides[chat_messages] = lambda: messages
    yield SimpleNamespace(sessions=sessions, messages=messages, asked=asked)
    app.dependency_overrides.clear()


def ask(text: str, chat: str = CHAT):
    return client.post("/api/samvad-agent/query", json={"query": text, "session_id": chat, "language": "en"})


# ---- sign-in and validation ----

def test_chat_routes_need_sign_in():
    assert client.get("/api/samvad-agent/chats").status_code == 401
    assert client.get(f"/api/samvad-agent/chats/{CHAT}").status_code == 401
    assert client.delete(f"/api/samvad-agent/chats/{CHAT}").status_code == 401


@pytest.mark.parametrize(
    ("method", "url"),
    [("get", "/api/samvad-agent/chats/not-a-uuid"), ("delete", "/api/samvad-agent/chats/42"),
     ("get", "/api/samvad-agent/chats?limit=0"), ("get", "/api/samvad-agent/chats?limit=101"),
     ("get", "/api/samvad-agent/chats?before=yesterday")],
)
def test_chat_routes_validate_input(fakes, method, url):
    assert getattr(client, method)(url).status_code == 422


# ---- saving ----

def test_each_answer_is_saved_with_its_cards_and_suggestions(fakes):
    r = ask("  What's   on today?  ")

    assert r.status_code == 200 and r.json()["history_saved"] is True
    assert fakes.sessions.rows[CHAT]["title"] == "What's on today?"
    question, answer = fakes.messages.rows
    assert (question["role"], question["text"]) == ("user", "  What's   on today?  ")
    assert answer["text"] == "One appointment.\n\nIt is at 10 AM."
    assert answer["details"]["appointment_ids"] == ["APT-2021"] and answer["details"]["suggestions"] == ["And tomorrow?"]
    assert answer["details"]["appointments"][0]["patientId"] == "SMV-1001"  # the card's snapshot


def test_the_title_is_the_first_question_and_stays(fakes):
    ask("First question " + "x" * 100)
    ask("Second question")
    title = fakes.sessions.rows[CHAT]["title"]
    assert title.startswith("First question") and title.endswith("…") and len(title) == 80


def test_answer_is_returned_even_if_saving_fails(fakes):
    fakes.sessions.fail = HTTPException(503, "Could not reach the database")
    r = ask("What's on today?")
    assert r.status_code == 200 and r.json()["history_saved"] is False and r.json()["paragraphs"]


# ---- resuming ----

def test_a_saved_chat_is_reloaded_into_memory_before_the_next_question(fakes):
    ask("What's on today?")
    wispr_agent._sessions.clear()  # e.g. the server restarted, or the chat was opened from the sidebar

    ask("And tomorrow?")

    memory = fakes.asked[-1][3]
    assert memory == [
        {"role": "user", "content": "What's on today?"},
        {"role": "assistant", "content": "One appointment.\n\nIt is at 10 AM."},
    ]


def test_a_new_chat_starts_empty(fakes):
    ask("Hello")
    assert fakes.asked[0][3] == []


# ---- listing, opening, deleting ----

def test_chats_are_listed_newest_first_and_paged(fakes):
    for i, chat in enumerate(["33333333-3333-4333-8333-333333333333", CHAT]):
        ask(f"Question {i}", chat)
        fakes.sessions.rows[chat]["last_message_at"] = f"2027-01-0{5 + i}T10:00:00+00:00"

    data = client.get("/api/samvad-agent/chats", params={"limit": 1}).json()
    assert [c["id"] for c in data["chats"]] == [CHAT]
    assert data["chats"][0]["title"] == "Question 1" and data["chats"][0]["message_count"] == 2
    assert data["next_before"].startswith("2027-01-06")

    older = client.get("/api/samvad-agent/chats", params={"limit": 1, "before": data["next_before"]}).json()
    assert [c["title"] for c in older["chats"]] == ["Question 0"]


def test_an_untitled_chat_gets_a_default_title(fakes):
    fakes.sessions.rows[CHAT] = {"id": CHAT, "title": None, "started_at": "2027-01-05T10:00:00+00:00", "last_message_at": "2027-01-05T10:00:00+00:00"}
    assert client.get("/api/samvad-agent/chats").json()["chats"][0]["title"] == "New chat"


def test_open_a_chat_with_its_messages(fakes):
    ask("What's on today?")
    fakes.messages.rows[1]["details"]["appointments"].append({"id": "broken"})  # a bad snapshot is skipped

    r = client.get(f"/api/samvad-agent/chats/{CHAT}")

    assert r.status_code == 200
    question, answer = r.json()["messages"]
    assert question["role"] == "user" and question["paragraphs"] == []
    assert answer["paragraphs"] == ["One appointment.", "It is at 10 AM."]
    assert answer["appointment_ids"] == ["APT-2021"] and answer["appointments"][0]["doctorId"] == "DOC-03"
    assert answer["suggestions"] == ["And tomorrow?"]


def test_a_formatted_answer_is_saved_and_reopens_the_same(fakes, monkeypatch):
    blocks = [{"type": "text", "text": "**One** visit."}, {"type": "table", "columns": ["A"], "rows": [["1"]]}]

    async def formatted(user_id, token, body):
        return AgentQueryOut(
            session_id=body.session_id, response="One visit.", paragraphs=["One visit.", "A\n1"], blocks=blocks,
            appointment_ids=[], appointments=[], suggestions=[],
        )

    monkeypatch.setattr(wispr_agent, "query", formatted)
    sent = ask("What's on today?").json()["blocks"]
    saved = fakes.messages.rows[1]["details"]
    assert saved["blocks"] == blocks and saved["paragraphs"] == []
    saved["blocks"].append({"type": "from a newer version"})  # skipped, the rest still shows

    answer = client.get(f"/api/samvad-agent/chats/{CHAT}").json()["messages"][1]
    assert answer["blocks"] == sent and answer["paragraphs"] == ["One visit.", "A\n1"]


def test_missing_chats_are_404(fakes):
    assert client.get(f"/api/samvad-agent/chats/{CHAT}").json() == {"detail": "Chat not found"}
    r = client.delete(f"/api/samvad-agent/chats/{CHAT}")
    assert r.status_code == 404 and r.json()["detail"] == "Chat not found"


def test_delete_a_chat(fakes):
    ask("What's on today?")
    assert client.delete(f"/api/samvad-agent/chats/{CHAT}").status_code == 204
    assert CHAT not in fakes.sessions.rows and not wispr_agent.has_history(USER, CHAT)


# ---- repositories (HTTP mocked) ----

@pytest.fixture
def supabase(monkeypatch):
    monkeypatch.setattr(supabase_rest, "get_settings", lambda: config.Settings(
        sarvam_api_key="", supabase_url="https://db.example.supabase.co", supabase_publishable_key="pk", cors_origins=()
    ))
    seen: list[httpx.Request] = []

    def use(response):
        def handler(request):
            seen.append(request)
            return response(request) if callable(response) else response
        return httpx.AsyncClient(transport=httpx.MockTransport(handler))

    return SimpleNamespace(use=use, seen=seen)


def test_session_repository_requests(supabase):
    repo = AgentSessionRepository(token="t", http=supabase.use(httpx.Response(201)))
    asyncio.run(repo.ensure(CHAT, "x" * 200))
    create = supabase.seen[-1]
    body = json.loads(create.content)
    assert create.url.path == "/rest/v1/assistant_sessions" and create.url.params["on_conflict"] == "id"
    assert create.headers["Prefer"].startswith("resolution=ignore-duplicates")
    assert body["kind"] == "agent" and len(body["title"]) == 120

    repo = AgentSessionRepository(token="t", http=supabase.use(httpx.Response(200, json=[])))
    asyncio.run(repo.list(limit=30, before="2027-01-05T10:00:00+00:00"))
    listing = supabase.seen[-1].url.params
    assert listing["kind"] == "eq.agent" and listing["order"] == "last_message_at.desc" and listing["last_message_at"].startswith("lt.")
    assert asyncio.run(repo.delete(CHAT)) is False  # nothing deleted


def test_message_repository_saves_a_turn_and_reads_the_latest(supabase):
    repo = AgentMessageRepository(token="t", http=supabase.use(httpx.Response(201)))
    asyncio.run(repo.add_turn(CHAT, "q" * 5000, "a", {"paragraphs": ["a"]}, "hi"))
    rows = json.loads(supabase.seen[-1].content)
    assert [r["role"] for r in rows] == ["user", "assistant"] and len(rows[0]["text"]) == 4000
    assert rows[0].keys() == rows[1].keys()  # PostgREST bulk inserts need the same keys in every row
    assert rows[1]["details"] == {"paragraphs": ["a"]} and rows[1]["language"] == "hi"

    repo = AgentMessageRepository(token="t", http=supabase.use(httpx.Response(200, json=[{"id": 2}, {"id": 1}])))
    assert asyncio.run(repo.list(CHAT, limit=20)) == [{"id": 1}, {"id": 2}]  # newest page, back in order
    assert supabase.seen[-1].url.params["order"] == "id.desc"


def test_repository_errors_become_clear_statuses(supabase):
    repo = AgentSessionRepository(token="t", http=supabase.use(httpx.Response(401, json={"code": "PGRST301"})))
    with pytest.raises(HTTPException) as exc:
        asyncio.run(repo.get(CHAT))
    assert exc.value.status_code == 401
