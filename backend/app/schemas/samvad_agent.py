import datetime as dt
import uuid
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.appointments import Appointment


class AgentQueryIn(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    # The chat's id, chosen by the browser (a UUID). It is also the saved chat's id in the history.
    session_id: uuid.UUID
    # The doctor's interface language (a LANGUAGES code); the agent answers in it.
    language: str = Field(default="en", pattern=r"^[a-z]{2,3}$")


class AnswerItem(BaseModel):
    """One entry of a list, facts, stats, timeline or tasks block."""

    label: str = Field(default="", description="Field name, time, or task owner")
    text: str
    meta: str = Field(default="", description="Small extra detail, e.g. a due date")


class AnswerBlock(BaseModel):
    """One piece of an answer, by how it should look. Text may contain **bold**, nothing else."""

    type: Literal["text", "heading", "list", "facts", "stats", "table", "timeline", "tasks", "quote", "note"]
    title: str = ""
    text: str = ""
    label: str = ""
    items: list[AnswerItem] = Field(default_factory=list)
    columns: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)
    ordered: bool = False
    tone: Literal["info", "success", "warning"] = "info"


class AgentQueryOut(BaseModel):
    """What the Samvad Assistant page renders. Internal tool names are never included."""

    session_id: uuid.UUID
    response: str = Field(description="The whole answer as plain text (paragraphs joined by blank lines)")
    paragraphs: list[str] = Field(description="The answer as plain text, one entry per block")
    blocks: list[AnswerBlock] = Field(default_factory=list, description="The answer, formatted for display")
    appointment_ids: list[str] = Field(description="Appointments to show as cards, in order")
    appointments: list[Appointment] = Field(description="Those appointments' details (camelCase, as /api/fetch-appointments)")
    suggestions: list[str] = Field(description="Up to 3 follow-up questions, in the doctor's language")
    history_saved: bool = Field(default=True, description="False if the answer could not be saved to the chat history")


class AgentChatSummary(BaseModel):
    """One chat in the history sidebar."""

    id: uuid.UUID
    title: str
    started_at: dt.datetime
    last_message_at: dt.datetime
    message_count: int


class AgentChatsOut(BaseModel):
    chats: list[AgentChatSummary]
    # Pass as `before` to get the next (older) page; null on the last page.
    next_before: dt.datetime | None = None


class AgentChatMessage(BaseModel):
    """A saved question or answer; answers keep their cards and suggestions."""

    id: int
    role: Literal["user", "assistant"]
    text: str
    created_at: dt.datetime
    paragraphs: list[str] = Field(default_factory=list)
    blocks: list[AnswerBlock] = Field(default_factory=list)  # empty for chats saved before blocks existed
    appointment_ids: list[str] = Field(default_factory=list)
    appointments: list[Appointment] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)


class AgentChatOut(BaseModel):
    id: uuid.UUID
    title: str
    started_at: dt.datetime
    last_message_at: dt.datetime
    messages: list[AgentChatMessage]
