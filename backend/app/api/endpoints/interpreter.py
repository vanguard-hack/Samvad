from fastapi import APIRouter, Depends, HTTPException, status

from app.api.dependencies import current_user
from app.core import languages
from app.schemas.speech import InterpretIn
from app.services import interpreter_service

router = APIRouter()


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
