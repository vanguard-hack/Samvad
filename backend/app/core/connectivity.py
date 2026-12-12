"""Is the internet (Sarvam, Bedrock) reachable? Decides when speech falls back to the local services.

A HEAD request to Sarvam's API host answers it cheaply (no key, no content). The answer is cached:
"online" for a while, "offline" only briefly, so Samvad notices quickly when the connection comes
back. A failed cloud call (report_failure) marks the cloud offline at once, without waiting for
the next check, so the next request, or the live stream's reconnect, goes to the local services.
"""

import asyncio
import logging
import time

import httpx

from app.core.config import get_settings

log = logging.getLogger("samvad")

PROBE_TIMEOUT_S = 2.0
ONLINE_TTL_S = 30.0
OFFLINE_TTL_S = 5.0

_state: dict = {"online": None, "until": 0.0, "since": None}
_lock = asyncio.Lock()


async def _probe() -> bool:
    """Any HTTP answer from the probe URL counts as online (a 404 too); no answer is offline.
    httpx honours HTTPS_PROXY, so a server behind a proxy is checked through it."""
    try:
        async with httpx.AsyncClient(timeout=PROBE_TIMEOUT_S) as client:
            await client.head(get_settings().cloud_probe_url or "https://api.sarvam.ai")
    except httpx.HTTPError:
        return False
    return True


def _set(online: bool) -> None:
    if _state["online"] is not online:
        log.warning("Speech: internet %s", "reachable again, using Sarvam" if online else "unreachable, using local services")
        _state["since"] = time.time()
    _state["online"] = online
    _state["until"] = time.monotonic() + (ONLINE_TTL_S if online else OFFLINE_TTL_S)


async def cloud_online() -> bool:
    """True while the cloud speech services can be reached (cached; at most one check at a time)."""
    if _state["online"] is not None and time.monotonic() < _state["until"]:
        return _state["online"]
    async with _lock:
        if _state["online"] is None or time.monotonic() >= _state["until"]:
            _set(await _probe())
    return _state["online"]


def report_failure() -> None:
    """A cloud call just failed to connect: treat the cloud as offline until the next check."""
    _set(False)


def snapshot() -> dict:
    """The last known state, without checking: {"online": bool | None, "since": epoch seconds | None}."""
    return {"online": _state["online"], "since": _state["since"]}


def reset() -> None:
    """Forget the cached answer (tests)."""
    _state.update(online=None, until=0.0, since=None)


def is_network_error(exc: BaseException) -> bool:
    """A failure to reach the service at all (no answer), as opposed to an error it answered with."""
    if isinstance(exc, (httpx.TransportError, OSError, asyncio.TimeoutError, TimeoutError)):
        return True
    cause = exc.__cause__ or exc.__context__
    return cause is not None and cause is not exc and is_network_error(cause)
