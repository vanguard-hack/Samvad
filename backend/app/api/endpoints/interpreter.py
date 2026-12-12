"""The Interpreter page. Sign-in required.

  POST /api/interpreter/translate                 one utterance, in the listener's language
  POST /api/interpreter/sessions/{id}/summary     write and save a saved session's AI summary (its recorder only)
  GET  /api/interpreter/sessions/{id}/pdf         a saved session as a PDF (any clinic staff member, RLS)

The page saves a session (turns and recording) straight to Supabase as the signed-in staff member;
these endpoints only read it with the same token, so row-level security decides who may.
"""

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status
from fastapi.concurrency import run_in_threadpool

from app.api.dependencies import current_session, current_user
from app.core import languages, metrics
from app.repositories.interpreter_session_repository import InterpreterSessionRepository
from app.schemas.speech import InterpretIn
from app.services import interpreter_service, interpreter_session_service

router = APIRouter()

SessionId = Path(pattern=r"^[0-9a-fA-F-]{36}$", description="interpreter_sessions.id (uuid)")


@router.post("/translate")
async def translate(body: InterpretIn, _user: str = Depends(current_user)) -> dict:
    """One utterance of a doctor-patient conversation, in the listener's language (any pair).

    The page speaks the translation only when Sarvam has a voice for the listener's language;
    otherwise it is shown for the listener to read, never spoken in a stand-in voice.
    """
    if body.source not in languages.NAMES or body.target not in languages.NAMES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unsupported language")
    return await interpreter_service.interpret(
        text=body.text, source=body.source, target=body.target, speaker=body.speaker, detect=body.detect
    )


@router.post("/sessions/{session_id}/summary")
async def session_summary(session_id: str = SessionId, session: tuple[str, str] = Depends(current_session)) -> dict:
    """Claude summarises the saved session; the summary is saved on it and returned."""
    return await interpreter_session_service.write_summary(session_id, session[1])


@router.get("/sessions/{session_id}/pdf", response_class=Response)
async def session_pdf(session_id: str = SessionId, session: tuple[str, str] = Depends(current_session)) -> Response:
    found = await InterpreterSessionRepository(session[1]).get(session_id)
    if not found:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    try:
        from app.services import interpreter_session_pdf as pdf  # fpdf2 + uharfbuzz: only needed here
    except ImportError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "PDF download is not installed on the server (pip install -r requirements.txt)"
        ) from exc
    day = (found.get("started_at") or "")[:10]
    number = (found.get("patient") or {}).get("patient_number")
    name = f"samvad-interpreter-SMV-{number}-{day}.pdf" if number is not None else f"samvad-interpreter-{day}.pdf"
    return Response(
        await metrics.measured("pdf_render", run_in_threadpool(pdf.render, found), tags=["pdf", "interpreter_session_pdf"]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
    )
