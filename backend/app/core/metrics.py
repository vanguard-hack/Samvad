"""Performance events: how long the AI, speech and other non-CRUD work takes.

Rows go to public.perf_events (supabase/migrations/20261208120000_perf_events.sql):
  - "request": a whole API call of a monitored feature (see RULES; plain CRUD is not recorded),
  - "external_call": each HTTP call to Bedrock, Sarvam or Google Calendar (TimedTransport),
  - "stage": a step timed in code (an assistant tool, a live speech session, ...).
Events of one API call share a request_id.

Never content: no transcript, prompt, reply or patient text, only timings, sizes, models,
token counts, languages and outcomes. Error rows keep the exception's class, not its message.

Recording never slows or breaks a request. Events go to a bounded in-memory queue; a background
task (started with the app, see main.py) writes them in batches to Supabase as the signed-in
doctor (RLS: a doctor can insert only their own rows and read none). If the queue is full, the
user is unknown, or Supabase is unreachable, events are dropped and counted, never retried.
Without the background task (tests, scripts) nothing is queued.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import socket
import time
import uuid
from collections import defaultdict
from collections.abc import Callable, Iterator
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import unquote, urlparse

import httpx

try:  # the anthropic SDK's own httpx fork (anthropic >= 1.x)
    import httpx2
except ImportError:  # pragma: no cover
    httpx2 = None

from app.core.config import get_settings

_TIMEOUTS: tuple[type[BaseException], ...] = (TimeoutError, asyncio.TimeoutError, httpx.TimeoutException) + (
    (httpx2.TimeoutException,) if httpx2 is not None else ()
)

log = logging.getLogger("samvad.metrics")

QUEUE_MAX = 5000
BATCH_MAX = 200
FLUSH_INTERVAL_S = 5.0

# Every column the backend fills; doctor_id is left to the database (auth.uid()).
COLUMNS = (
    "occurred_at", "request_id", "event_type", "feature", "operation", "provider", "model", "region",
    "outcome", "http_status", "error_type", "duration_ms", "ttfb_ms", "attempt",
    "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens",
    "request_bytes", "response_bytes", "input_chars", "output_chars",
    "source_language", "target_language", "engine", "environment", "app_version", "instance", "meta", "tags",
)
_TEXT_LIMITS = {"feature": 40, "operation": 120, "provider": 40, "model": 120, "region": 40, "error_type": 80,
                "source_language": 16, "target_language": 16, "engine": 40}

# Monitored API calls: (method, path pattern, feature, operation). Anything else under /api is CRUD
# (or health) and gets no "request" row; provider calls made inside it are still recorded.
_ID = r"[^/]+"
RULES: tuple[tuple[str, re.Pattern[str], str, str], ...] = tuple(
    (method, re.compile(f"/api{path}"), feature, operation)
    for method, path, feature, operation in (
        ("POST", "/interpreter/translate", "interpreter", "translate"),
        ("POST", "/assistant", "voice_orb", "turn"),
        ("POST", "/samvad-agent/query", "assistant", "query"),
        ("POST", "/stt", "stt", "transcribe"),
        ("POST", "/tts", "tts", "synthesize"),
        ("POST", "/translate", "translate", "translate"),
        ("POST", "/intake/prompt", "intake", "prompt"),
        ("POST", "/intake/parse", "intake", "parse"),
        ("GET", "/doctors", "appointments", "availability"),
        ("POST", "/appointments", "appointments", "book"),
        ("POST", "/fetch-appointments", "appointments", "calendar_sync"),
        ("POST", f"/appointments/{_ID}/report/generate", "report", "generate"),
        ("POST", f"/appointments/{_ID}/report/translate", "report", "translate"),
        ("POST", f"/appointments/{_ID}/report/freeze", "report", "freeze"),
        ("GET", f"/appointments/{_ID}/report/pdf", "report", "pdf"),
        ("POST", f"/appointments/{_ID}/report/files", "report", "file_upload"),
        ("POST", f"/appointments/{_ID}/prescription/generate", "prescription", "generate"),
        ("GET", f"/appointments/{_ID}/prescription/pdf", "prescription", "pdf"),
        ("GET", f"/conversations/{_ID}/pdf", "conversation", "pdf"),
    )
)


def classify(method: str, path: str) -> tuple[str, str] | None:
    """(feature, operation) for a monitored API call, else None."""
    path = path.rstrip("/") or "/"
    for m, pattern, feature, operation in RULES:
        if m == method and pattern.fullmatch(path):
            return feature, operation
    return None


def _area(path: str) -> str:
    """A coarse feature for provider calls made by unmonitored (CRUD) routes: /api/<area>/..."""
    parts = path.split("/")
    return parts[2] if len(parts) > 2 and parts[2] else "other"


# ---------------------------------------------------------------------------
# Request context
# ---------------------------------------------------------------------------
@dataclass
class RequestContext:
    request_id: str
    feature: str
    operation: str | None = None  # set only for monitored calls (they get a "request" row)
    user_id: str | None = None
    token: str | None = None
    fields: dict[str, Any] = field(default_factory=dict)  # extra columns for the "request" row
    meta: dict[str, Any] = field(default_factory=dict)
    tags: list[str] = field(default_factory=list)  # on every row of this call (e.g. the page it came from)


_ctx: ContextVar[RequestContext | None] = ContextVar("samvad_perf_ctx", default=None)


def current() -> RequestContext | None:
    return _ctx.get()


def new_context(feature: str, operation: str | None = None) -> contextlib.AbstractContextManager[RequestContext]:
    """A fresh context (e.g. a WebSocket session, which the HTTP middleware doesn't see)."""

    @contextlib.contextmanager
    def cm() -> Iterator[RequestContext]:
        ctx = RequestContext(request_id=str(uuid.uuid4()), feature=feature, operation=operation)
        reset = _ctx.set(ctx)
        try:
            yield ctx
        finally:
            _ctx.reset(reset)

    return cm()


def bind_user(user_id: str, token: str) -> None:
    """Called once the access token is verified: events are written as this doctor."""
    if ctx := _ctx.get():
        ctx.user_id, ctx.token = user_id, token


# Columns the recorder itself sets; annotate() can't override them.
_RESERVED = {"occurred_at", "request_id", "event_type", "feature", "operation", "duration_ms", "ttfb_ms",
             "http_status", "error_type", "environment", "app_version", "instance", "meta", "provider", "tags"}


def add_tags(*tags: str) -> None:
    """Tag every remaining row of the current call (the request row included)."""
    if ctx := _ctx.get():
        for t in map(clean_tag, tags):
            if t and t not in ctx.tags:
                ctx.tags.append(t)


def annotate(*, only_missing: bool = False, **values: Any) -> None:
    """Extra columns (known names) or meta entries for the current call's "request" row.

    `only_missing`: keep values the feature already set (shared helpers such as Sarvam's
    translator, used directly and as the interpreter's fallback).
    """
    if ctx := _ctx.get():
        for key, value in values.items():
            if value is None:
                continue
            target = ctx.fields if key in COLUMNS and key not in _RESERVED else ctx.meta
            if not (only_missing and key in target):
                target[key] = value


# ---------------------------------------------------------------------------
# Recording
# ---------------------------------------------------------------------------
@dataclass
class _State:
    running: bool = False
    queue: asyncio.Queue[tuple[str, dict]] | None = None
    task: asyncio.Task | None = None
    http: httpx.AsyncClient | None = None
    inflight: list[tuple[str, dict]] = field(default_factory=list)  # taken off the queue, not yet written
    dropped: int = 0
    written: int = 0
    failures: int = 0
    # Tests replace the writer: async (token, rows) -> None.
    writer: Callable[[str, list[dict]], Any] | None = None


_state = _State()
_ENVIRONMENT = os.environ.get("PERF_ENVIRONMENT") or ("production" if os.environ.get("RAILWAY_ENVIRONMENT") else "local")
_VERSION = (os.environ.get("RAILWAY_GIT_COMMIT_SHA") or os.environ.get("APP_VERSION") or "")[:12] or None
_INSTANCE = (os.environ.get("RAILWAY_REPLICA_ID") or socket.gethostname())[:64]


def enabled() -> bool:
    return _state.running


def _row(**values: Any) -> dict:
    row = {c: values.get(c) for c in COLUMNS}
    for key, limit in _TEXT_LIMITS.items():
        if isinstance(row[key], str):
            row[key] = row[key][:limit]
    row["meta"] = values.get("meta") or {}
    row["environment"], row["app_version"], row["instance"] = _ENVIRONMENT, _VERSION, _INSTANCE
    return row


# ---------------------------------------------------------------------------
# Tags: what a row is for, where it came from, and what stands out about it
# ---------------------------------------------------------------------------
# Purpose tags of the code that is running (e.g. "translate" around the interpreter's Claude call),
# inherited by every row recorded inside, provider calls included. Tasks started inside inherit them.
_tags: ContextVar[tuple[str, ...]] = ContextVar("samvad_perf_tags", default=())
_TAG = re.compile(r"[^a-z0-9_:.\-]+")
MAX_TAGS = 16

# Above these a row is tagged "slow" (ms). Keys: (event_type, feature or provider or operation).
SLOW_MS: dict[tuple[str, str], int] = {
    ("request", "interpreter"): 2500,
    ("request", "translate"): 2500,
    ("request", "tts"): 3000,
    ("request", "stt"): 4000,
    ("request", "intake"): 4000,
    ("request", "voice_orb"): 6000,
    ("request", "assistant"): 15000,
    ("request", "report"): 30000,
    ("request", "prescription"): 30000,
    ("external_call", "bedrock"): 5000,
    ("external_call", "sarvam"): 3000,
    ("external_call", "google_calendar"): 2000,
    ("stage", "final_after_speech_end"): 1500,
    ("stage", "connect"): 1500,
    ("stage", "verify_token"): 800,
    ("stage", "mcp_session_open"): 5000,
    ("stage", "pdf_render"): 5000,
}
_SLOW_DEFAULT = {"request": 5000, "external_call": 3000, "stage": 3000}


def clean_tag(tag: str) -> str:
    return _TAG.sub("_", str(tag).strip().lower())[:40].strip("_")


@contextlib.contextmanager
def tagged(*tags: str) -> Iterator[None]:
    """Tag every event recorded inside this block (and in tasks it starts)."""
    reset = _tags.set(_tags.get() + tuple(t for t in map(clean_tag, tags) if t))
    try:
        yield
    finally:
        _tags.reset(reset)


def _auto_tags(event_type: str, row: dict) -> list[str]:
    tags = []
    key = row["operation"] if event_type == "stage" and not str(row["operation"]).startswith("tool:") else (
        row["provider"] if event_type == "external_call" else row["feature"]
    )
    if event_type == "stage" and str(row["operation"]).startswith("tool:"):
        key = "tool"
    limit = SLOW_MS.get((event_type, key), _SLOW_DEFAULT.get(event_type, 5000))
    if row["duration_ms"] >= limit:
        tags.append("slow")
    if row["outcome"] != "ok":
        tags.append(row["outcome"])
    status = row["http_status"]
    if status == 429:
        tags.append("throttled")
    elif status and status >= 500:
        tags.append("server_error")
    elif status and status >= 400:
        tags.append("client_error")
    if row["attempt"]:
        tags.append("retry")
    return tags


def record(*, event_type: str, operation: str, duration_ms: float, started: datetime | None = None,
           feature: str | None = None, outcome: str = "ok", tags: list[str] | tuple[str, ...] | None = None,
           **values: Any) -> None:
    """Queue one event for the current call's doctor. Never raises, never blocks."""
    if not _state.running or _state.queue is None:
        return
    try:
        ctx = _ctx.get()
        if ctx is None or not ctx.token:  # unknown user: RLS would reject it anyway
            _state.dropped += 1
            return
        duration_ms = max(0, round(duration_ms))
        started = started or datetime.now(UTC) - timedelta(milliseconds=duration_ms)
        row = _row(
            occurred_at=started.isoformat(), request_id=ctx.request_id, event_type=event_type,
            feature=feature or ctx.feature, operation=operation, outcome=outcome, duration_ms=duration_ms, **values,
        )
        all_tags = [*ctx.tags, *_tags.get(), *(tags or ()), *_auto_tags(event_type, row)]
        row["tags"] = list(dict.fromkeys(t for t in map(clean_tag, all_tags) if t))[:MAX_TAGS]
        _state.queue.put_nowait((ctx.token, row))
    except asyncio.QueueFull:
        _state.dropped += 1
    except Exception:  # noqa: BLE001 — monitoring must never break the app
        _state.dropped += 1
        log.debug("perf event not recorded", exc_info=True)


def outcome_of(exc: BaseException | None, status_code: int | None = None) -> str:
    if isinstance(exc, asyncio.CancelledError):
        return "cancelled"
    if isinstance(exc, _TIMEOUTS):
        return "timeout"
    if exc is not None or (status_code is not None and status_code >= 400):
        return "error"
    return "ok"


@contextlib.asynccontextmanager
async def stage(operation: str, *, provider: str | None = None, **values: Any):
    """Time a block of code as a "stage" event. Yields a dict for extra columns/meta."""
    extra: dict[str, Any] = {}
    started, t0 = datetime.now(UTC), time.perf_counter()
    error: BaseException | None = None
    try:
        yield extra
    except BaseException as exc:
        error = exc
        raise
    finally:
        values.update(extra)
        provider = values.pop("provider", provider)
        tags = values.pop("tags", None)
        meta = {k: values.pop(k) for k in list(values) if k not in COLUMNS or k in _RESERVED}
        record(event_type="stage", operation=operation, provider=provider, started=started,
               duration_ms=(time.perf_counter() - t0) * 1000,
               outcome=values.pop("outcome", None) or outcome_of(error), tags=tags,
               error_type=type(error).__name__ if error else None, meta=meta or None, **values)


async def measured(operation: str, awaitable: Any, *, provider: str | None = None, **values: Any) -> Any:
    """Await `awaitable` as a timed "stage" (bytes results also record their size)."""
    async with stage(operation, provider=provider, **values) as extra:
        result = await awaitable
        if isinstance(result, (bytes, bytearray)):
            extra["response_bytes"] = len(result)
    return result


# ---------------------------------------------------------------------------
# Writer
# ---------------------------------------------------------------------------
async def start() -> None:
    """Start the background writer (app startup). No-op without Supabase settings or PERF_LOGGING=false."""
    s = get_settings()
    if _state.running:
        return
    if os.environ.get("PERF_LOGGING", "true").lower() in ("0", "false", "no", "off"):
        log.info("Performance logging is off (PERF_LOGGING)")
        return
    if _state.writer is None and not (s.supabase_url and s.supabase_publishable_key):
        log.info("Performance logging is off: Supabase is not configured")
        return
    _state.queue = asyncio.Queue(maxsize=QUEUE_MAX)
    _state.http = httpx.AsyncClient(timeout=10)  # plain client: the writer's own calls aren't measured
    _state.running = True
    _state.task = asyncio.create_task(_run(), name="perf-events-writer")


async def stop(timeout: float = 3.0) -> None:
    """Flush what is queued (briefly) and stop (app shutdown)."""
    if not _state.running:
        return
    _state.running = False
    if _state.task:
        _state.task.cancel()
        with contextlib.suppress(BaseException):
            await _state.task
    leftover, _state.inflight = [*_state.inflight, *_drain()], []
    with contextlib.suppress(Exception):
        await asyncio.wait_for(_flush(leftover), timeout=timeout)
    if _state.http:
        await _state.http.aclose()
    _state.queue = _state.task = _state.http = None


def _drain(limit: int = QUEUE_MAX) -> list[tuple[str, dict]]:
    items: list[tuple[str, dict]] = []
    while _state.queue is not None and len(items) < limit:
        try:
            items.append(_state.queue.get_nowait())
        except asyncio.QueueEmpty:
            break
    return items


async def _run() -> None:
    assert _state.queue is not None
    while True:
        # Held in _state.inflight (not a local) so stop() still flushes it if this task is cancelled.
        _state.inflight = [await _state.queue.get()]
        await asyncio.sleep(FLUSH_INTERVAL_S)  # gather a batch: one insert per doctor every few seconds
        batch, _state.inflight = [*_state.inflight, *_drain(BATCH_MAX - 1)], []
        await _flush(batch)


async def _flush(items: list[tuple[str, dict]]) -> None:
    by_token: dict[str, list[dict]] = defaultdict(list)
    for token, row in items:
        by_token[token].append(row)
    for token, rows in by_token.items():
        try:
            if _state.writer is not None:
                await _state.writer(token, rows)
            else:
                await _post(token, rows)
            _state.written += len(rows)
        except Exception as exc:  # noqa: BLE001
            _state.failures += 1
            _state.dropped += len(rows)
            # Rate-limited: the first failures and then every 50th.
            if _state.failures <= 3 or _state.failures % 50 == 0:
                log.warning("Could not write %d perf events (%s); dropped", len(rows), exc)


async def _post(token: str, rows: list[dict]) -> None:
    s = get_settings()
    assert _state.http is not None
    r = await _state.http.post(
        f"{s.supabase_url}/rest/v1/perf_events",
        params={"columns": ",".join(COLUMNS)},
        content=json.dumps(rows, default=str),
        headers={
            "apikey": s.supabase_publishable_key,
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
    )
    if r.status_code >= 400:
        try:
            code = r.json().get("code", "")
        except ValueError:
            code = ""
        raise RuntimeError(f"HTTP {r.status_code} {code}".strip())


def stats() -> dict[str, int | bool]:
    q = _state.queue
    return {"running": _state.running, "queued": q.qsize() if q else 0, "written": _state.written,
            "dropped": _state.dropped, "failures": _state.failures}


# ---------------------------------------------------------------------------
# HTTP middleware: one "request" row per monitored API call
# ---------------------------------------------------------------------------
_PAGE = re.compile(r"[a-z][a-z\-]{0,30}")


def _page(scope: dict) -> str | None:
    """The app page that made the call, from the Referer's first path segment ("/" -> "home").
    Only that segment: "/patients/<id>" gives "patients", never the id."""
    referer = next((v for k, v in scope.get("headers", ()) if k == b"referer"), b"").decode("latin-1")
    if not referer:
        return None
    first = urlparse(referer).path.strip("/").split("/")[0].lower()
    if not first:
        return "home"
    return first if _PAGE.fullmatch(first) else None


class PerfMiddleware:
    """Pure ASGI (not BaseHTTPMiddleware), so the context reaches the endpoint and its dependencies."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            return await self.app(scope, receive, send)
        method, path = scope["method"], scope["path"]
        found = classify(method, path)
        ctx = RequestContext(
            request_id=str(uuid.uuid4()),
            feature=found[0] if found else _area(path),
            operation=found[1] if found else None,
        )
        if page := _page(scope):
            ctx.tags.append(f"page:{page}")  # which screen made the call (TTS is used by several)
        reset = _ctx.set(ctx)
        started, t0 = datetime.now(UTC), time.perf_counter()
        status_code: int | None = None
        first_byte: float | None = None
        sent = 0
        error: BaseException | None = None

        async def send_timed(message: dict) -> None:
            nonlocal status_code, first_byte, sent
            if message["type"] == "http.response.start":
                status_code = message["status"]
                first_byte = time.perf_counter()
            elif message["type"] == "http.response.body":
                sent += len(message.get("body", b""))
            await send(message)

        try:
            await self.app(scope, receive, send_timed)
        except BaseException as exc:
            error = exc
            raise
        finally:
            if ctx.operation is not None:
                fields = dict(ctx.fields)
                outcome = fields.pop("outcome", None)
                if outcome is None or outcome_of(error, status_code) != "ok":
                    outcome = outcome_of(error, status_code)
                record(
                    event_type="request", operation=ctx.operation, started=started,
                    duration_ms=(time.perf_counter() - t0) * 1000,
                    ttfb_ms=round((first_byte - t0) * 1000) if first_byte else None,
                    outcome=outcome, http_status=status_code or (500 if error else None),
                    error_type=type(error).__name__ if error else None,
                    response_bytes=fields.pop("response_bytes", sent),
                    meta={"method": method, **ctx.meta} if ctx.meta else {"method": method},
                    **fields,
                )
            _ctx.reset(reset)


# ---------------------------------------------------------------------------
# HTTP transport: one "external_call" row per provider call (and per retry)
# ---------------------------------------------------------------------------
_IDLIKE = re.compile(r"^(?=.*\d)[A-Za-z0-9_\-:.%@]{16,}$|@|%40")
_BEDROCK = re.compile(r"^/model/(?P<model>[^/]+)/(?P<op>[^/]+)$")


def _template(path: str) -> str:
    """The path with ids replaced, so calls group by endpoint (and no ids are stored)."""
    return "/".join("{id}" if _IDLIKE.search(p) else p for p in path.split("/"))[:100] or "/"


class _TimedTransportMixin:
    """Wraps an httpx transport and records every call made through it (`provider` names it).

    Used through TimedTransport (httpx) or SdkTimedTransport (httpx2, which the anthropic SDK
    uses and which rejects httpx objects); both libraries share the same transport API.
    """

    _lib: Any = httpx

    def __init__(self, provider: str, inner: Any = None) -> None:
        self.provider = provider
        self.inner = inner or self._lib.AsyncHTTPTransport()

    async def handle_async_request(self, request: Any) -> Any:
        started, t0 = datetime.now(UTC), time.perf_counter()
        values = self._describe(request)
        try:
            response = await self.inner.handle_async_request(request)
            ttfb = time.perf_counter() - t0
            streaming = "event-stream" in response.headers.get("content-type", "") or "eventstream" in response.headers.get(
                "content-type", ""
            )
            if not streaming:  # read it here so the time includes the download (it stays readable)
                await response.aread()
        except BaseException as exc:
            record(event_type="external_call", started=started, duration_ms=(time.perf_counter() - t0) * 1000,
                   outcome=outcome_of(exc), error_type=type(exc).__name__, **values)
            raise
        if not streaming:
            values.update(self._usage(response))
            values["response_bytes"] = len(response.content)
        record(event_type="external_call", started=started, duration_ms=(time.perf_counter() - t0) * 1000,
               ttfb_ms=round(ttfb * 1000), outcome=outcome_of(None, response.status_code),
               http_status=response.status_code, **values)
        return response

    async def aclose(self) -> None:
        await self.inner.aclose()

    def _describe(self, request: Any) -> dict[str, Any]:
        url = request.url
        values: dict[str, Any] = {"provider": self.provider}
        try:
            values["request_bytes"] = len(request.content)
        except self._lib.RequestNotRead:  # a streamed upload
            pass
        retry = request.headers.get("x-stainless-retry-count")
        values["attempt"] = int(retry) if retry and retry.isdigit() else None
        if self.provider == "bedrock" and (m := _BEDROCK.match(unquote(url.path))):
            values["model"] = m["model"]
            values["operation"] = m["op"]
            host = url.host.split(".")
            values["region"] = host[1] if len(host) > 2 else None
        else:
            values["operation"] = f"{request.method} {_template(url.path)}"
        return values

    def _usage(self, response: Any) -> dict[str, Any]:
        if self.provider != "bedrock" or "json" not in response.headers.get("content-type", ""):
            return {}
        try:
            body = response.json()
        except ValueError:
            return {}
        usage = body.get("usage") if isinstance(body, dict) else None
        if not isinstance(usage, dict):
            return {}
        meta = {"stop_reason": body.get("stop_reason")} if body.get("stop_reason") else None
        return {
            "input_tokens": usage.get("input_tokens"),
            "output_tokens": usage.get("output_tokens"),
            "cache_read_tokens": usage.get("cache_read_input_tokens"),
            "cache_write_tokens": usage.get("cache_creation_input_tokens"),
            "meta": meta,
        }


class TimedTransport(_TimedTransportMixin, httpx.AsyncBaseTransport):
    """For plain httpx clients (Sarvam, Google Calendar)."""


if httpx2 is not None:

    class SdkTimedTransport(_TimedTransportMixin, httpx2.AsyncBaseTransport):
        """For the anthropic SDK's client (Bedrock), which is built on httpx2."""

        _lib = httpx2

else:  # an older SDK still on httpx
    SdkTimedTransport = TimedTransport  # type: ignore[misc,assignment]


def timed_client(provider: str, **kwargs: Any) -> httpx.AsyncClient:
    """An httpx.AsyncClient whose calls are recorded as `provider`."""
    return httpx.AsyncClient(transport=TimedTransport(provider), **kwargs)
