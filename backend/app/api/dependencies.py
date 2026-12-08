"""Shared FastAPI dependencies."""

import time

from fastapi import Depends, Header, HTTPException, status

from app.core import metrics
from app.core.config import get_settings
from app.core.security import is_cached, user_email, verify_token


async def _verified(token: str) -> str:
    """verify_token, then bind the doctor so performance events are written as them. A check that
    had to ask Supabase (not cached) is recorded too: it adds a round trip to that request."""
    cached = is_cached(token)
    t0 = time.perf_counter()
    user_id = await verify_token(token)
    metrics.bind_user(user_id, token)
    if not cached:
        metrics.record(event_type="stage", operation="verify_token", provider="supabase_auth",
                       duration_ms=(time.perf_counter() - t0) * 1000, tags=["auth", "cache_miss"])
    return user_id


async def current_user(authorization: str = Header(default="")) -> str:
    """Supabase user id from the `Authorization: Bearer <token>` header, else 401."""
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign in required")
    return await _verified(token.strip())


async def current_session(authorization: str = Header(default="")) -> tuple[str, str]:
    """(user id, access token) — for calls that act on Supabase as the doctor (RLS applies)."""
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign in required")
    token = token.strip()
    return await _verified(token), token


async def current_email(session: tuple[str, str] = Depends(current_session)) -> str:
    """The signed-in doctor's email, from Supabase Auth ("" if none)."""
    return await user_email(session[1])


def is_admin_email(email: str) -> bool:
    return bool(email) and email.lower() in get_settings().admin_emails


async def current_admin(email: str = Depends(current_email)) -> str:
    """An operator listed in ADMIN_EMAILS, else 403. With ADMIN_EMAILS unset nobody qualifies."""
    if not is_admin_email(email):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a Samvad operator can do this")
    return email
