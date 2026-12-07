"""Voice conversations (the Conversations page) in Supabase, read as the signed-in doctor.

A conversation is an `assistant_sessions` row of kind 'assistant' (one opening of the voice
assistant) or 'intake' (a New patient voice intake); its turns are `assistant_messages` rows.
RLS keeps each doctor to their own. Samvad Assistant chats ('agent') have their own repository.
"""

from typing import Any

from app.repositories.supabase_rest import SupabaseTable

KINDS = "in.(assistant,intake)"


class ConversationSessionRepository(SupabaseTable):
    table = "assistant_sessions"
    label = "conversations"

    async def get(self, session_id: str) -> dict[str, Any] | None:
        rows = await self._request(
            "GET", params={"id": f"eq.{session_id}", "kind": KINDS, "select": "id,kind,title,started_at,ended_at"}
        )
        return rows[0] if rows else None


class ConversationMessageRepository(SupabaseTable):
    table = "assistant_messages"
    label = "conversation messages"

    async def list(self, session_id: str) -> list[dict[str, Any]]:
        """A conversation's turns, in order."""
        params = {"session_id": f"eq.{session_id}", "select": "role,text,english,language,interrupted,created_at", "order": "id.asc"}
        return await self._request("GET", params=params) or []
