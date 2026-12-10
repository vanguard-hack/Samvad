"""FastAPI application factory.

Run:  uvicorn app.main:app --reload        (from backend/)
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from .config import Settings, get_settings
from .deps import build_state
from .routers import health, lexicon, translate

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.isl = build_state(settings)  # fail fast if the lexicon is missing
        yield

    app = FastAPI(title=settings.app_name, version="1.0.0", lifespan=lifespan,
                  description="English -> ISL gloss and the gestural-SiGML sign dictionary for the 3D avatar.")
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"],
                       allow_headers=["Content-Type", "If-None-Match"], expose_headers=["ETag"])
    app.include_router(health.router)
    app.include_router(lexicon.router)
    app.include_router(translate.router)
    return app


app = create_app()
