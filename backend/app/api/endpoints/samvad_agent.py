"""Samvad agent: Claude with the Wispr Flow MCP tools (logic in services/samvad_agent_service.py).

Mounted at /api/samvad-agent. All routes need the doctor's Supabase token except the
OAuth callback, which Wispr Flow's sign-in page redirects the browser to; it is ignored
unless its `state` matches the sign-in in progress. The Wispr Flow connection is one
account for the whole server, so /tools and /auth/* are for operators only (ADMIN_EMAILS).

  POST   /query            ask; the question and answer are saved to the chat's history
  GET    /chats            the user's saved chats, most recently active first (paged)
  GET    /chats/{id}       one chat with its messages
  DELETE /chats/{id}       delete a chat
"""

import datetime as dt
import uuid

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import HTMLResponse

from app.api.dependencies import current_admin, current_session
from app.repositories.agent_chat_repository import AgentMessageRepository, AgentSessionRepository
from app.schemas.samvad_agent import AgentChatOut, AgentChatsOut, AgentQueryIn, AgentQueryOut
from app.services import agent_chat_service
from app.services.samvad_agent_service import wispr_agent

router = APIRouter()


def chat_sessions(session: tuple[str, str] = Depends(current_session)) -> AgentSessionRepository:
    return AgentSessionRepository(token=session[1])


def chat_messages(session: tuple[str, str] = Depends(current_session)) -> AgentMessageRepository:
    return AgentMessageRepository(token=session[1])


@router.post("/query", response_model=AgentQueryOut)
async def query(
    body: AgentQueryIn,
    session: tuple[str, str] = Depends(current_session),
    sessions: AgentSessionRepository = Depends(chat_sessions),
    messages: AgentMessageRepository = Depends(chat_messages),
) -> AgentQueryOut:
    """The Samvad Assistant: answers from the doctor's schedule, patients and (when connected) meeting notes."""
    user_id, token = session
    return await agent_chat_service.ask(
        body, user_id=user_id, token=token, agent=wispr_agent, sessions=sessions, messages=messages
    )


@router.get("/chats", response_model=AgentChatsOut)
async def list_chats(
    limit: int = Query(default=30, ge=1, le=100),
    before: dt.datetime | None = Query(default=None, description="next_before from the previous page"),
    sessions: AgentSessionRepository = Depends(chat_sessions),
) -> AgentChatsOut:
    return await agent_chat_service.list_chats(sessions=sessions, limit=limit, before=before)


@router.get("/chats/{chat_id}", response_model=AgentChatOut)
async def get_chat(
    chat_id: uuid.UUID,
    sessions: AgentSessionRepository = Depends(chat_sessions),
    messages: AgentMessageRepository = Depends(chat_messages),
) -> AgentChatOut:
    return await agent_chat_service.get_chat(chat_id, sessions=sessions, messages=messages)


@router.delete("/chats/{chat_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_chat(
    chat_id: uuid.UUID,
    session: tuple[str, str] = Depends(current_session),
    sessions: AgentSessionRepository = Depends(chat_sessions),
) -> Response:
    await agent_chat_service.delete_chat(chat_id, user_id=session[0], agent=wispr_agent, sessions=sessions)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/tools")
async def tools(_admin: str = Depends(current_admin)) -> dict:
    """Cached tool list from the Wispr Flow MCP server (no model call)."""
    await wispr_agent.wait_ready()
    return {"count": len(wispr_agent.tools), "tools": wispr_agent.tools}


@router.get("/auth/status")
async def auth_status(_admin: str = Depends(current_admin)) -> dict:
    wispr_agent.start()
    return wispr_agent.status()


@router.post("/auth/retry")
async def auth_retry(_admin: str = Depends(current_admin)) -> dict:
    """Re-run the connection (e.g. after a timed-out sign-in)."""
    wispr_agent.start()
    return {"connected": wispr_agent.ready, "hint": "GET /api/samvad-agent/auth/status for the sign-in URL"}


@router.post("/auth/reset")
async def auth_reset(_admin: str = Depends(current_admin)) -> dict:
    """Delete the stored Wispr Flow tokens and start a fresh sign-in."""
    removed = await wispr_agent.reset()
    return {"removed_tokens": removed, "hint": "GET /api/samvad-agent/auth/status for the sign-in URL"}


@router.get("/oauth/callback", response_class=HTMLResponse)
async def oauth_callback(request: Request) -> HTMLResponse:
    params = request.query_params
    if "error" in params:
        # Only the sign-in in progress (matching state) can be failed; never echo params (XSS).
        wispr_agent.bridge.fail(params.get("error_description") or params["error"], params.get("state"))
        return HTMLResponse("<h3>Wispr Flow sign-in failed.</h3>", status_code=400)
    code = params.get("code")
    if not code:
        return HTMLResponse("<h3>Missing authorization code.</h3>", status_code=400)
    if not wispr_agent.bridge.complete(code, params.get("state")):
        return HTMLResponse("<h3>No Wispr Flow sign-in in progress. Retry it from Samvad.</h3>", status_code=409)
    return HTMLResponse("<h3>Wispr Flow connected. You can close this tab.</h3>")
