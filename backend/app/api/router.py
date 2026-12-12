"""Aggregates every endpoint router under /api (unversioned: the frontend calls /api/* directly)."""

from fastapi import APIRouter

from app.api.endpoints import (
    appointments,
    assistant,
    conversations,
    health,
    intake,
    interpreter,
    offline,
    patients,
    prescriptions,
    reports,
    samvad_agent,
    stt,
    translate,
    tts,
    voice,
)

api_router = APIRouter(prefix="/api")
api_router.include_router(intake.router, prefix="/intake")
api_router.include_router(assistant.router)
api_router.include_router(samvad_agent.router, prefix="/samvad-agent")
api_router.include_router(health.router)
api_router.include_router(stt.router)
api_router.include_router(tts.router)
api_router.include_router(offline.router)
api_router.include_router(translate.router)
api_router.include_router(interpreter.router, prefix="/interpreter")
api_router.include_router(appointments.router)
api_router.include_router(reports.router)
api_router.include_router(prescriptions.router)
api_router.include_router(patients.router)
api_router.include_router(conversations.router)
api_router.include_router(voice.router)
