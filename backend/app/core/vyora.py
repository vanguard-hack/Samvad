"""Vyora.ai REST API (https://www.vyora.ai/docs/api): outbound phone calls by an AI voice agent.

The key (VYORA_API_KEY) is a Railway secret: it is sent only in the X-API-KEY header from this
server, never to the browser, never logged.

`place_call` is the ONLY function in Samvad that can dial a phone, and it spends credits. Call it
only through services/voice_call_service.dispatch, which runs every guard first (kill switch,
opt-in, calling window, caps, allowlist, dry run).

Billing (Vyora account overview, Dec 2026): 15 credits per started minute; unanswered and failed
calls are free; voicemail is charged like an answered call.
"""

import asyncio
import logging
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any

import httpx
from fastapi import HTTPException, status

from app.core import metrics
from app.core.config import get_settings

log = logging.getLogger("samvad.vyora")

RATE_LIMIT_PER_MINUTE = 55  # Vyora allows 60 per key; keep a margin
AGENT_CACHE_SECONDS = 600
# Filled by Vyora itself; an agent never needs them in custom_args.
AUTO_FILLED_VARIABLES = frozenset({"callee_name", "callee_first_name", "mobile_number", "previous_context", "opening_line"})

_http = metrics.timed_client("vyora", timeout=20)

# 429 Too Many Requests: wait for Retry-After (or 1, 2, 4 s without one) and try again, at most
# MAX_429_ATTEMPTS times and never waiting longer than MAX_429_WAIT_S in all. A 429 means Vyora did
# not process the request, so retrying is safe, even for a dial.
MAX_429_ATTEMPTS = 4
MAX_429_WAIT_S = 30.0


class VyoraError(HTTPException):
    """A Vyora failure. `dialled_unknown`: a POST /v1/calls whose result is unknown (timeout or 5xx):
    the phone may be ringing, so it must never be retried automatically."""

    def __init__(self, status_code: int, detail: str, *, dialled_unknown: bool = False):
        super().__init__(status_code, detail)
        self.dialled_unknown = dialled_unknown


@dataclass
class VyoraClient:
    api_key: str
    base_url: str = "https://api.vyora.ai"
    http: httpx.AsyncClient = _http
    _sent: deque = field(default_factory=deque)
    _lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    _agents: dict[str, tuple[float, dict[str, Any]]] = field(default_factory=dict)

    @classmethod
    def from_settings(cls) -> "VyoraClient":
        s = get_settings()
        if not s.vyora_api_key:
            raise VyoraError(status.HTTP_503_SERVICE_UNAVAILABLE, "Vyora is not configured (VYORA_API_KEY)")
        return cls(api_key=s.vyora_api_key, base_url=s.vyora_base_url)

    # ---- reads (free) ----

    async def list_agents(self) -> list[dict[str, Any]]:
        body = await self._request("GET", "/v1/agents", params={"limit": 100})
        return body.get("agents", []) if isinstance(body, dict) else []

    async def get_agent(self, agent_id: str) -> dict[str, Any] | None:
        """One agent (id, name, language, agent_type, variables), cached for 10 minutes."""
        hit = self._agents.get(agent_id)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        agent = next((a for a in await self.list_agents() if a.get("id") == agent_id), None)
        if agent is not None:
            self._agents[agent_id] = (time.monotonic() + AGENT_CACHE_SECONDS, agent)
        return agent

    async def list_numbers(self) -> list[dict[str, Any]]:
        body = await self._request("GET", "/v1/numbers")
        return body.get("numbers", []) if isinstance(body, dict) else []

    async def get_call(self, call_id: str) -> dict[str, Any] | None:
        try:
            return await self._request("GET", f"/v1/calls/{call_id}")
        except VyoraError as exc:
            if exc.status_code == status.HTTP_404_NOT_FOUND:
                return None
            raise

    # ---- the one call that dials ----

    async def place_call(
        self, *, phone_number: str, agent_id: str, from_number_id: str, custom_args: dict[str, str]
    ) -> dict[str, Any]:
        """POST /v1/calls: dials immediately. Returns {"call_id", "status", "warnings"?}."""
        body = {
            "phone_number": phone_number,
            "agent_id": agent_id,
            "from_number_id": from_number_id,
            "custom_args": custom_args,
        }
        result = await self._request("POST", "/v1/calls", json=body, dialling=True)
        if not isinstance(result, dict) or not result.get("call_id"):
            raise VyoraError(status.HTTP_502_BAD_GATEWAY, "Vyora accepted the call but returned no call id", dialled_unknown=True)
        if result.get("warnings"):
            log.warning("Vyora call %s warnings: %s", result["call_id"], result["warnings"])
        return result

    # ---- transport ----

    async def _request(self, method: str, path: str, *, params: dict | None = None, json: Any = None, dialling: bool = False) -> Any:
        waited = 0.0
        for attempt in range(1, MAX_429_ATTEMPTS + 1):
            await self._throttle()
            try:
                r = await self.http.request(
                    method, f"{self.base_url}{path}", params=params, json=json, headers={"X-API-KEY": self.api_key}
                )
            except httpx.HTTPError as exc:
                # A dial that timed out may still have gone through: report it, never retry it.
                raise VyoraError(
                    status.HTTP_503_SERVICE_UNAVAILABLE, "Could not reach Vyora", dialled_unknown=dialling
                ) from exc
            if r.status_code == 429 and attempt < MAX_429_ATTEMPTS:
                wait = _retry_after(r)
                wait = 2.0 ** (attempt - 1) if wait is None else max(0.0, wait)
                if waited + wait <= MAX_429_WAIT_S:
                    log.info("Vyora rate limit: retrying %s %s in %.1f s", method, path, wait)
                    await asyncio.sleep(wait)
                    waited += wait
                    continue
            if r.status_code >= 400:
                raise _error(r, dialling)
            return r.json() if r.content else None
        raise VyoraError(status.HTTP_429_TOO_MANY_REQUESTS, "Vyora rate limit reached, try again in a minute")

    async def _throttle(self) -> None:
        """At most RATE_LIMIT_PER_MINUTE requests in any 60 s, across this process."""
        async with self._lock:
            now = time.monotonic()
            while self._sent and now - self._sent[0] > 60:
                self._sent.popleft()
            if len(self._sent) >= RATE_LIMIT_PER_MINUTE:
                await asyncio.sleep(60 - (now - self._sent[0]))
            self._sent.append(time.monotonic())


def variables_problem(agent: dict[str, Any], custom_args: dict[str, str]) -> str | None:
    """Why `custom_args` don't fit the agent, or None. Vyora silently drops undeclared custom_args
    and sends declared-but-missing ones empty, so they must match the agent's variables exactly
    (its auto-filled ones aside)."""
    declared = set(agent.get("variables") or []) - AUTO_FILLED_VARIABLES
    sent = set(custom_args)
    if declared == sent:
        return None
    missing, extra = sorted(declared - sent), sorted(sent - declared)
    return f"The Vyora agent's variables don't match Samvad's (agent also needs {missing}, agent lacks {extra})"


_shared: VyoraClient | None = None


def shared_client() -> VyoraClient:
    """One client per process, so the rate limit and agent cache are shared. 503 if not configured."""
    global _shared
    if _shared is None:
        _shared = VyoraClient.from_settings()
    return _shared


def _retry_after(r: httpx.Response) -> float | None:
    try:
        return float(r.headers.get("Retry-After", ""))
    except ValueError:
        return None


def _error(r: httpx.Response, dialling: bool) -> VyoraError:
    try:
        message = str((r.json() or {}).get("error") or "")
    except ValueError:
        message = ""
    log.warning("Vyora error %d: %s", r.status_code, message[:200])
    code = r.status_code
    if code == 401:
        return VyoraError(status.HTTP_502_BAD_GATEWAY, "The Vyora API key is missing, invalid or revoked")
    if code == 402:
        return VyoraError(status.HTTP_402_PAYMENT_REQUIRED, "Not enough Vyora credits")
    if code == 403:
        return VyoraError(status.HTTP_502_BAD_GATEWAY, "The Vyora workspace is inactive or suspended")
    if code == 404:
        return VyoraError(status.HTTP_404_NOT_FOUND, message or "Not found on Vyora")
    if code == 429:
        return VyoraError(status.HTTP_429_TOO_MANY_REQUESTS, "Vyora rate limit reached, try again in a minute")
    if code == 400:
        return VyoraError(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Vyora refused the request: {message}"[:300])
    # 5xx on a dial: the call may or may not have been placed.
    return VyoraError(status.HTTP_502_BAD_GATEWAY, "Vyora had an error", dialled_unknown=dialling)
