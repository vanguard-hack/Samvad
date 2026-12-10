"""Dependency wiring: one lexicon + translator per process, created at startup."""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import Request

from .config import Settings
from .services.lexicon import LexiconRepository
from .services.translator import TranslationService


@dataclass
class AppState:
    settings: Settings
    lexicon: LexiconRepository
    translator: TranslationService


def build_state(settings: Settings) -> AppState:
    lexicon = LexiconRepository.load(settings.lexicon_dir)
    provider = None
    if settings.gloss_provider == "llm":
        from .services.llm import LLMGlossProvider

        provider = LLMGlossProvider(settings)
    return AppState(settings, lexicon, TranslationService(lexicon, provider))


def get_state(request: Request) -> AppState:
    return request.app.state.isl
