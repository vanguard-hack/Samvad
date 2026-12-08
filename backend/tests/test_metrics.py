"""Performance events (core/metrics.py): what is recorded, as whom, and that no content is."""

import asyncio
import json

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api import dependencies
from app.core import metrics
from app.main import app
from app.services import interpreter_service, speech_service

AUTH = {"Authorization": "Bearer doctor-token"}
BODY = {"text": "Mujhe bukhar hai", "source": "hi", "target": "en", "speaker": "patient"}


@pytest.fixture
def rows(monkeypatch):
    """Events the app writes, captured instead of sent to Supabase."""
    written: list[dict] = []

    async def writer(token, batch):
        written.extend({**r, "_token": token} for r in batch)

    async def verify(token):
        return "doctor-1"

    monkeypatch.setattr(metrics._state, "writer", writer)
    monkeypatch.setattr(metrics, "FLUSH_INTERVAL_S", 0.01)
    monkeypatch.setattr(dependencies, "verify_token", verify)
    return written


def requests(rows):
    return [r for r in rows if r["event_type"] == "request"]


def run_app(fn):
    with TestClient(app) as client:  # the lifespan starts the writer; leaving flushes it
        return fn(client)


def test_monitored_and_crud_routes():
    assert metrics.classify("POST", "/api/interpreter/translate") == ("interpreter", "translate")
    assert metrics.classify("POST", "/api/assistant") == ("voice_orb", "turn")
    assert metrics.classify("POST", "/api/samvad-agent/query") == ("assistant", "query")
    assert metrics.classify("POST", "/api/appointments/APT-1/report/generate") == ("report", "generate")
    assert metrics.classify("GET", "/api/conversations/abc/pdf") == ("conversation", "pdf")
    # Plain CRUD gets no "request" row.
    assert metrics.classify("GET", "/api/appointments/APT-1") is None
    assert metrics.classify("PATCH", "/api/appointments/APT-1") is None
    assert metrics.classify("GET", "/api/samvad-agent/chats") is None
    assert metrics.classify("GET", "/api/health") is None


def test_interpreter_turn_is_recorded_without_its_text(rows, monkeypatch):
    async def claude(*_):
        return "I have a fever"

    monkeypatch.setattr(interpreter_service, "_claude", claude)
    r = run_app(lambda c: c.post("/api/interpreter/translate", json=BODY, headers=AUTH))
    assert r.status_code == 200
    [row] = [x for x in rows if x["event_type"] == "request"]
    assert row["_token"] == "doctor-token"  # written as the doctor: RLS fills doctor_id
    assert (row["feature"], row["operation"], row["outcome"], row["http_status"]) == ("interpreter", "translate", "ok", 200)
    assert row["engine"] == "claude" and row["source_language"] == "hi" and row["target_language"] == "en"
    assert row["input_chars"] == len(BODY["text"]) and row["output_chars"] == len("I have a fever")
    assert row["duration_ms"] >= 0 and row["ttfb_ms"] is not None and row["meta"]["method"] == "POST"
    assert set(row) - {"_token"} == set(metrics.COLUMNS)
    dumped = json.dumps(rows)
    assert "bukhar" not in dumped and "fever" not in dumped  # never content


def test_sarvam_fallback_and_errors_are_marked(rows, monkeypatch):
    async def no_claude(*_):
        return None

    async def sarvam_translate(**_):
        return "fever"

    monkeypatch.setattr(interpreter_service, "_claude", no_claude)
    monkeypatch.setattr(speech_service, "translate", sarvam_translate)
    run_app(lambda c: c.post("/api/interpreter/translate", json=BODY, headers=AUTH))
    assert [(r["outcome"], r["engine"]) for r in requests(rows)] == [("fallback", "sarvam")]
    assert "fallback_translator" in requests(rows)[0]["tags"] and "fallback" in requests(rows)[0]["tags"]

    rows.clear()

    async def broken(**_):
        raise HTTPException(502, "Speech service error")

    monkeypatch.setattr(interpreter_service, "interpret", broken)
    run_app(lambda c: c.post("/api/interpreter/translate", json=BODY, headers=AUTH))
    assert [(r["outcome"], r["http_status"]) for r in requests(rows)] == [("error", 502)]
    assert {"error", "server_error"} <= set(requests(rows)[0]["tags"])


def test_crud_and_unsigned_calls_write_nothing(rows):
    run_app(lambda c: (c.get("/api/health"), c.post("/api/interpreter/translate", json=BODY)))
    assert rows == []  # health is not monitored; without a verified token there is no doctor


def test_recording_is_a_no_op_when_the_writer_is_off():
    assert not metrics.enabled()
    metrics.record(event_type="stage", operation="x", duration_ms=1)  # no context, no writer: nothing happens
    metrics.annotate(engine="claude")


def test_bedrock_calls_record_model_region_and_tokens(rows):
    body = {"stop_reason": "end_turn", "usage": {"input_tokens": 890, "output_tokens": 28, "cache_read_input_tokens": 0}}
    inner = httpx.MockTransport(lambda req: httpx.Response(200, json=body))

    async def go():
        await metrics.start()
        with metrics.new_context("interpreter", "translate"):
            metrics.bind_user("doctor-1", "doctor-token")
            async with httpx.AsyncClient(transport=metrics.TimedTransport("bedrock", inner)) as http:
                url = "https://bedrock-runtime.ap-south-1.amazonaws.com/model/in.anthropic.claude-haiku-4-5-20251001-v1%3A0/invoke"
                r = await http.post(url, json={"messages": []}, headers={"x-stainless-retry-count": "1"})
                assert r.json() == body  # still readable after being timed
        await metrics.stop()

    asyncio.run(go())
    [row] = rows
    assert (row["event_type"], row["provider"], row["operation"]) == ("external_call", "bedrock", "invoke")
    assert row["model"] == "in.anthropic.claude-haiku-4-5-20251001-v1:0" and row["region"] == "ap-south-1"
    assert (row["input_tokens"], row["output_tokens"], row["attempt"]) == (890, 28, 1)
    assert row["meta"] == {"stop_reason": "end_turn"} and row["http_status"] == 200 and row["response_bytes"] > 0


def test_the_real_bedrock_sdk_client_accepts_the_timed_transport(rows):
    """The anthropic SDK is built on httpx2 and rejects httpx objects, so this goes through the real client."""
    import httpx2
    from anthropic import AsyncAnthropicBedrock, DefaultAsyncHttpxClient

    from app.core import bedrock as bedrock_module

    bedrock_module._new_client("ap-south-1")  # what the app builds; raised TypeError with an httpx transport
    reply = {"id": "msg_1", "type": "message", "role": "assistant", "model": "m", "content": [{"type": "text", "text": "ok"}],
             "stop_reason": "end_turn", "stop_sequence": None, "usage": {"input_tokens": 12, "output_tokens": 3}}
    inner = httpx2.MockTransport(lambda req: httpx2.Response(200, json=reply))

    async def go():
        await metrics.start()
        with metrics.new_context("interpreter", "translate"):
            metrics.bind_user("doctor-1", "doctor-token")
            client = AsyncAnthropicBedrock(aws_region="ap-south-1", aws_access_key="test", aws_secret_key="test", max_retries=0,
                                           http_client=DefaultAsyncHttpxClient(transport=metrics.SdkTimedTransport("bedrock", inner)))
            r = await client.messages.create(model="in.anthropic.claude-haiku-4-5-20251001-v1:0", max_tokens=10,
                                             messages=[{"role": "user", "content": "hi"}])
            assert r.content[0].text == "ok"
        await metrics.stop()

    asyncio.run(go())
    [row] = rows
    assert (row["provider"], row["region"], row["input_tokens"], row["output_tokens"]) == ("bedrock", "ap-south-1", 12, 3)


def test_failed_provider_calls_are_recorded_and_raised(rows):
    def refuse(req):
        raise httpx.ConnectTimeout("slow")

    async def go():
        await metrics.start()
        with metrics.new_context("tts", "synthesize"):
            metrics.bind_user("doctor-1", "doctor-token")
            async with metrics.timed_client("sarvam") as http:
                http._transport = metrics.TimedTransport("sarvam", httpx.MockTransport(refuse))
                with pytest.raises(httpx.ConnectTimeout):
                    await http.post("https://api.sarvam.ai/text-to-speech", json={})
        await metrics.stop()

    asyncio.run(go())
    [row] = rows
    assert (row["outcome"], row["error_type"], row["operation"]) == ("timeout", "ConnectTimeout", "POST /text-to-speech")


def test_stage_and_unknown_user(rows):
    async def go():
        await metrics.start()
        with metrics.new_context("assistant", "query"):
            async with metrics.stage("tool:list_meetings", provider="wispr_mcp"):
                pass  # no verified user yet: dropped
            metrics.bind_user("doctor-1", "doctor-token")
            async with metrics.stage("tool:list_meetings", provider="wispr_mcp") as extra:
                extra["output_chars"] = 120
                extra["tool_count"] = 2
        await metrics.stop()

    asyncio.run(go())
    [row] = rows
    assert (row["event_type"], row["operation"], row["provider"], row["outcome"]) == ("stage", "tool:list_meetings", "wispr_mcp", "ok")
    assert row["output_chars"] == 120 and row["meta"] == {"tool_count": 2}


def test_paths_are_templated_so_ids_are_not_stored():
    path = "/calendar/v3/calendars/clinic%40group.calendar.google.com/events/a1b2c3d4e5f6g7h8i9"
    assert metrics._template(path) == "/calendar/v3/calendars/{id}/events/{id}"
    assert metrics._template("/speech-to-text") == "/speech-to-text"


def test_tags_say_what_a_row_is_for_and_where_it_came_from(rows, monkeypatch):
    """Page from the Referer (first segment only), purpose tags reach provider calls, auth miss is a stage."""
    body = {"stop_reason": "end_turn", "usage": {"input_tokens": 900, "output_tokens": 20}}

    async def fake_ask(request):
        # Inside _claude's "translate" tag: a provider call made here carries it.
        metrics.record(event_type="external_call", operation="invoke", provider="bedrock", duration_ms=6000,
                       attempt=1, http_status=200)
        return {"translation": "I have a fever"}

    monkeypatch.setattr(interpreter_service, "_ask", fake_ask)
    headers = {**AUTH, "Referer": "https://samvad.example/interpreter/session-123?x=1"}
    run_app(lambda c: c.post("/api/interpreter/translate", json=BODY, headers=headers))
    by_type = {r["event_type"]: r for r in rows}
    call, request, auth = by_type["external_call"], by_type["request"], by_type["stage"]
    assert {"page:interpreter", "translate", "slow", "retry"} <= set(call["tags"])  # 6 s Bedrock call, a retry
    assert "page:interpreter" in request["tags"] and "session-123" not in json.dumps(rows)
    assert (auth["operation"], auth["provider"]) == ("verify_token", "supabase_auth")
    assert {"auth", "cache_miss"} <= set(auth["tags"])
    for row in rows:
        assert len(row["tags"]) <= metrics.MAX_TAGS
        assert all(t == metrics.clean_tag(t) for t in row["tags"])


def test_tagged_blocks_and_measured_stages(rows):
    async def render():
        await asyncio.sleep(0)
        return b"%PDF-1.7 ..."

    async def go():
        await metrics.start()
        with metrics.new_context("report", "pdf"):
            metrics.bind_user("doctor-1", "doctor-token")
            with metrics.tagged("Draft Report!", "step_2"):
                metrics.record(event_type="external_call", operation="invoke", provider="bedrock", duration_ms=10)
            pdf = await metrics.measured("pdf_render", render(), tags=["pdf"])
            assert pdf.startswith(b"%PDF")
        await metrics.stop()

    asyncio.run(go())
    call, stage = rows
    assert call["tags"] == ["draft_report", "step_2"]  # cleaned; nothing auto-added for a fast, ok call
    assert (stage["operation"], stage["tags"], stage["response_bytes"]) == ("pdf_render", ["pdf"], 12)


def test_page_tag_only_takes_a_plain_first_segment():
    page = lambda ref: metrics._page({"headers": [(b"referer", ref.encode())]})  # noqa: E731
    assert page("https://x/patients/SMV-1003") == "patients"
    assert page("https://x/") == "home"
    assert page("https://x/%3Cscript%3E") is None
    assert metrics._page({"headers": []}) is None
