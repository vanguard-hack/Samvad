"""Samvad Assistant chats with history: ask, then save; list, open and delete saved chats.

Answering never depends on the history: if saving fails the answer is still
returned (with history_saved=False). A saved chat that is not in the agent's
memory (opened from the sidebar, or after a restart) is reloaded from the
database before the next question, so follow-up questions keep their context.
"""

import datetime as dt
import logging
import uuid
from typing import Any

from fastapi import HTTPException, status
from pydantic import ValidationError

from app.repositories.agent_chat_repository import AgentMessageRepository, AgentSessionRepository
from app.schemas.appointments import Appointment
from app.schemas.samvad_agent import (
    AgentChatMessage,
    AgentChatOut,
    AgentChatsOut,
    AgentChatSummary,
    AgentQueryIn,
    AgentQueryOut,
    AnswerBlock,
)
from app.services.answer_blocks import plain
from app.services.samvad_agent_service import MAX_TURNS, WisprAgent

log = logging.getLogger("samvad.agent.history")

UNTITLED = "New chat"


async def ask(
    body: AgentQueryIn,
    *,
    user_id: str,
    token: str,
    agent: WisprAgent,
    sessions: AgentSessionRepository,
    messages: AgentMessageRepository,
) -> AgentQueryOut:
    session_id = str(body.session_id)
    if not agent.has_history(user_id, session_id):
        await _resume(user_id, session_id, agent, messages)

    out = await agent.query(user_id, token, body)

    details = {
        "blocks": [b.model_dump(exclude_defaults=True) for b in out.blocks],
        # Only answers without blocks need them: the blocks already hold the text.
        "paragraphs": [] if out.blocks else out.paragraphs,
        "appointment_ids": out.appointment_ids,
        "appointments": [a.model_dump(mode="json", by_alias=True) for a in out.appointments],
        "suggestions": out.suggestions,
    }
    try:
        await sessions.ensure(session_id, title=_title(body.query))
        await messages.add_turn(session_id, body.query, out.response, details, body.language)
    except HTTPException as exc:
        log.warning("Chat %s answered but not saved: %s", session_id, exc.detail)
        return out.model_copy(update={"history_saved": False})
    return out


async def list_chats(*, sessions: AgentSessionRepository, limit: int, before: dt.datetime | None) -> AgentChatsOut:
    rows = await sessions.list(limit=limit, before=before.isoformat() if before else None)
    chats = [
        AgentChatSummary(
            id=row["id"],
            title=row.get("title") or UNTITLED,
            started_at=row["started_at"],
            last_message_at=row["last_message_at"],
            message_count=(row.get("assistant_messages") or [{"count": 0}])[0]["count"],
        )
        for row in rows
    ]
    next_before = chats[-1].last_message_at if len(chats) == limit else None
    return AgentChatsOut(chats=chats, next_before=next_before)


async def get_chat(
    chat_id: uuid.UUID, *, sessions: AgentSessionRepository, messages: AgentMessageRepository
) -> AgentChatOut:
    session = await sessions.get(str(chat_id))
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chat not found")
    rows = await messages.list(str(chat_id))
    return AgentChatOut(
        id=session["id"],
        title=session.get("title") or UNTITLED,
        started_at=session["started_at"],
        last_message_at=session["last_message_at"],
        messages=[_message(row) for row in rows],
    )


async def delete_chat(chat_id: uuid.UUID, *, user_id: str, agent: WisprAgent, sessions: AgentSessionRepository) -> None:
    if not await sessions.delete(str(chat_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chat not found")
    agent.remember(user_id, str(chat_id), [])  # forget it in memory too


async def _resume(user_id: str, session_id: str, agent: WisprAgent, messages: AgentMessageRepository) -> None:
    """Reload a saved chat's last turns into the agent's memory (none for a new chat)."""
    try:
        rows = await messages.list(session_id, limit=MAX_TURNS)
    except HTTPException as exc:
        log.warning("Could not reload chat %s: %s", session_id, exc.detail)
        return
    turns = [{"role": row["role"], "content": row["text"]} for row in rows]
    while turns and turns[0]["role"] != "user":  # a conversation must start with a question
        turns.pop(0)
    if turns:
        agent.remember(user_id, session_id, turns)


def _message(row: dict[str, Any]) -> AgentChatMessage:
    details = row.get("details") or {}
    appointments: list[Appointment] = []
    for raw in details.get("appointments") or []:
        try:
            appointments.append(Appointment.model_validate(raw))
        except ValidationError:
            continue  # an old or edited snapshot: show the text without that card
    blocks: list[AnswerBlock] = []
    for raw in details.get("blocks") or []:
        try:
            blocks.append(AnswerBlock.model_validate(raw))
        except ValidationError:
            continue  # saved by another version: the rest of the answer still shows
    paragraphs = details.get("paragraphs") or [plain(b) for b in blocks]
    return AgentChatMessage(
        id=row["id"],
        role=row["role"],
        text=row["text"],
        created_at=row["created_at"],
        paragraphs=paragraphs or ([row["text"]] if row["role"] == "assistant" else []),
        blocks=blocks,
        appointment_ids=[a.id for a in appointments],
        appointments=appointments,
        suggestions=details.get("suggestions") or [],
    )


def _title(query: str) -> str:
    """The chat's title: its first question, on one line."""
    title = " ".join(query.split())
    return title if len(title) <= 80 else title[:79].rstrip() + "…"
