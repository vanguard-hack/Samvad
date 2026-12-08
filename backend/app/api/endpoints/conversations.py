"""Voice conversations (the Conversations page). Sign-in required; each doctor reaches only their own (RLS).

  GET  /api/conversations/{id}/pdf    the conversation as a PDF transcript
"""

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status
from fastapi.concurrency import run_in_threadpool

from app.api.dependencies import current_session
from app.core import metrics
from app.repositories.conversation_repository import ConversationMessageRepository, ConversationSessionRepository

router = APIRouter(prefix="/conversations", tags=["conversations"])

SessionId = Path(pattern=r"^[0-9a-fA-F-]{36}$", description="assistant_sessions.id (uuid)")


@router.get("/{session_id}/pdf", response_class=Response)
async def conversation_pdf(session_id: str = SessionId, session: tuple[str, str] = Depends(current_session)) -> Response:
    token = session[1]
    found = await ConversationSessionRepository(token).get(session_id)
    if not found:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
    messages = await ConversationMessageRepository(token).list(session_id)
    try:
        from app.services import conversation_pdf as pdf  # fpdf2 + uharfbuzz: only needed here
    except ImportError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "PDF download is not installed on the server (pip install -r requirements.txt)"
        ) from exc
    day = (found.get("started_at") or "")[:10]
    return Response(
        await metrics.measured("pdf_render", run_in_threadpool(pdf.render, found, messages), tags=["pdf", "conversation_pdf"]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="samvad-conversation-{day}.pdf"', "Cache-Control": "no-store"},
    )
