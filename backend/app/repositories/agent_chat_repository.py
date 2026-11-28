"""Samvad Assistant chat history in Supabase, read and written as the signed-in user.

A chat is an `assistant_sessions` row of kind 'agent' (its id is the chat's
session id); every question and answer is an `assistant_messages` row. RLS keeps
each user to their own chats.
"""

from typing import Any

from app.repositories.supabase_rest import SupabaseTable

KIND = "agent"
MAX_TEXT = 4000  # assistant_messages.text check
MAX_TITLE = 120  # assistant_sessions.title check


class AgentSessionRepository(SupabaseTable):
    table = "assistant_sessions"
    label = "chats"

    async def ensure(self, session_id: str, title: str) -> None:
        """Create the chat on its first message; later messages leave it as it is."""
        await self._request(
            "POST",
            params={"on_conflict": "id"},
            json={"id": session_id, "kind": KIND, "title": title[:MAX_TITLE]},
            prefer="resolution=ignore-duplicates,return=minimal",
        )

    async def list(self, limit: int, before: str | None) -> list[dict[str, Any]]:
        """The user's chats, most recently active first, with their message counts."""
        params = {
            "select": "id,title,started_at,last_message_at,assistant_messages(count)",
            "kind": f"eq.{KIND}",
            "order": "last_message_at.desc",
            "limit": str(limit),
        }
        if before:
            params["last_message_at"] = f"lt.{before}"
        return await self._request("GET", params=params) or []

    async def get(self, session_id: str) -> dict[str, Any] | None:
        rows = await self._request(
            "GET", params={"id": f"eq.{session_id}", "kind": f"eq.{KIND}", "select": "id,title,started_at,last_message_at"}
        )
        return rows[0] if rows else None

    async def delete(self, session_id: str) -> bool:
        """Delete a chat and (by cascade) its messages; False if there was none."""
        rows = await self._request("DELETE", params={"id": f"eq.{session_id}", "kind": f"eq.{KIND}", "select": "id"})
        return bool(rows)


class AgentMessageRepository(SupabaseTable):
    table = "assistant_messages"
    label = "chat messages"

    async def add_turn(self, session_id: str, question: str, answer: str, details: dict[str, Any], language: str) -> None:
        """Save one question and its answer, in order (one bulk insert: every row needs the same keys)."""
        await self._request(
            "POST",
            params={},
            json=[
                {"session_id": session_id, "role": "user", "text": question[:MAX_TEXT], "language": language, "details": None},
                {"session_id": session_id, "role": "assistant", "text": answer[:MAX_TEXT], "language": language, "details": details},
            ],
            prefer="return=minimal",
        )

    async def list(self, session_id: str, limit: int | None = None) -> list[dict[str, Any]]:
        """A chat's messages in order (the last `limit` when given)."""
        params = {"session_id": f"eq.{session_id}", "select": "id,role,text,details,created_at", "order": "id.desc" if limit else "id.asc"}
        if limit:
            params["limit"] = str(limit)
        rows = await self._request("GET", params=params) or []
        return list(reversed(rows)) if limit else rows
