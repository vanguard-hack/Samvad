"""Samvad API: a thin, authenticated proxy to Sarvam AI speech and translation.

The Sarvam key never leaves the server. Audio and text pass straight through:
nothing is stored or logged here (Critical Rule 3), and Sarvam's workspace is
set to 0-day retention.

Endpoints (all under /api, all need a Supabase access token except health):
  POST /api/stt          short recording (≤ 30 s) → transcript
  WS   /api/stt/stream   live 16 kHz PCM audio → partial + final transcripts
  POST /api/tts          text → spoken WAV in Samvad's female voice
  POST /api/translate    text → text between Indian languages
  POST /api/intake/*     voice-guided New patient questions (see services/intake_service.py)
  POST /api/assistant    Ctrl+Space voice assistant (Claude on Bedrock, see services/assistant_service.py)
  POST /api/samvad-agent/query  Claude with the Wispr Flow MCP tools (see services/samvad_agent_service.py)
  GET  /api/doctors              doctors, free or busy in a slot (see services/appointment_service.py)
  POST /api/appointments         book a consultation: Google Meet event, invite emailed to the user
  PATCH /api/appointments/{id}   change an appointment's status
  POST /api/fetch-appointments   sync Google Calendar appointments in a date range
  /api/appointments/{id}/report  consultation report: AI draft, edit, approve, freeze, PDF, files
  /api/appointments/{id}/prescription  prescription: write, translate, approve, PDF
  GET  /api/patients/{id}/history the patient's appointments with their reports' state
  /api/voice/*           phone calls through Vyora: webhook, scheduler tick, opt-in, call log (see endpoints/voice.py)
  GET  /api/health       liveness (no auth)
"""

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core import metrics
from app.core.config import get_settings
from app.services import voice_call_service

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Performance events (timings only, no content) go to Supabase in the background.
    await metrics.start()
    # Phone-call scheduler for local development only; production triggers it from pg_cron.
    voice_ticks = asyncio.create_task(voice_call_service.run_inprocess_ticks()) if settings.voice_inprocess_tick else None
    try:
        yield
    finally:
        if voice_ticks:
            voice_ticks.cancel()
        await metrics.stop()


# max_body_size: bodies are read before the auth dependency runs, so cap them for everyone.
app = FastAPI(
    title="Samvad API",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    max_body_size=settings.max_body_bytes,
    lifespan=lifespan,
)

# Times every API call; records the AI, speech and other non-CRUD ones (see core/metrics.py).
app.add_middleware(metrics.PerfMiddleware)

if settings.cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

app.include_router(api_router)
