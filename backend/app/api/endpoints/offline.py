"""Offline mode: is Samvad on the internet or on the clinic's local speech hardware right now?"""

from fastapi import APIRouter, Depends

from app.api.dependencies import current_user
from app.core import connectivity, local_speech
from app.core.config import get_settings
from app.schemas.speech import OfflinePrefs

router = APIRouter()


@router.post("/speech/offline/status")
async def offline_status(body: OfflinePrefs | None = None, _user: str = Depends(current_user)) -> dict:
    """The interpreter's online/offline badge and Settings' "Test connection" (with the typed address).

    {"internet": bool, "speech": "cloud" | "local" | "none", "serverMode": SPEECH_MODE,
     "local": {"configured", "stt", "tts", "sttLanguages", "ttsLanguages", "voice", "decoder"}}
    Never returns the addresses themselves.
    """
    local = await local_speech.resolve(body.model_dump() if body else None)
    internet = await connectivity.cloud_online()
    local_status = await local_speech.status_of(local)
    if await local_speech.use_local(local):
        speech = "local" if (local_status["stt"] or local_status["tts"]) else "none"
    else:
        speech = "cloud" if internet else "none"
    return {"internet": internet, "speech": speech, "serverMode": get_settings().speech_mode, "local": local_status}
