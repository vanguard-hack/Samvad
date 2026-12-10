"""Settings from environment variables (12-factor). No secrets in code."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, field_validator

_DEFAULT_LEXICON = Path(__file__).resolve().parents[2] / "data" / "lexicon"


class Settings(BaseModel):
    app_name: str = "ISL Sign Avatar API"
    lexicon_dir: Path = _DEFAULT_LEXICON
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    max_text_chars: int = 500
    gloss_provider: Literal["rules", "llm"] = "rules"
    # Optional OpenAI-compatible endpoint for text -> gloss (falls back to rules on any failure)
    llm_base_url: str | None = None
    llm_model: str | None = None
    llm_api_key: str | None = Field(default=None, repr=False)
    llm_timeout_s: float = 8.0

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split(cls, v: object) -> object:
        return [s.strip() for s in v.split(",") if s.strip()] if isinstance(v, str) else v

    @classmethod
    def from_env(cls) -> "Settings":
        env = os.environ
        data: dict[str, object] = {}
        mapping = {
            "ISL_LEXICON_DIR": "lexicon_dir", "ISL_CORS_ORIGINS": "cors_origins", "ISL_MAX_TEXT_CHARS": "max_text_chars",
            "ISL_GLOSS_PROVIDER": "gloss_provider", "ISL_LLM_BASE_URL": "llm_base_url", "ISL_LLM_MODEL": "llm_model",
            "ISL_LLM_API_KEY": "llm_api_key", "ISL_LLM_TIMEOUT_S": "llm_timeout_s",
        }
        for key, field in mapping.items():
            if key in env and env[key] != "":
                data[field] = env[key]
        return cls(**data)


@lru_cache
def get_settings() -> Settings:
    return Settings.from_env()
