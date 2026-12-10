"""API request/response models (the public contract; see docs/API.md)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class TranslateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, description="English text")
    include_sigml: bool = Field(default=False, description="Embed the SiGML of every token (saves round trips)")


class TokenOut(BaseModel):
    gloss: str
    kind: Literal["sign", "letter", "number"]
    source: str
    available: bool


class TranslateResponse(BaseModel):
    gloss: list[str]
    tokens: list[TokenOut]
    unknown_words: list[str]
    question_type: Literal["wh", "yesno"] | None
    provider: Literal["rules", "llm"]
    sigml: dict[str, str] | None = None


class SignOut(BaseModel):
    name: str
    gloss: str
    two_handed: bool
    has_motion: bool
    sigml: str


class SignSummary(BaseModel):
    name: str
    gloss: str
    two_handed: bool


class LexiconPage(BaseModel):
    version: str
    total: int
    items: list[SignSummary]


class BatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    glosses: list[str] = Field(min_length=1, max_length=200)


class BatchResponse(BaseModel):
    signs: list[SignOut]
    missing: list[str]


class Health(BaseModel):
    status: Literal["ok"]
    signs: int
    lexicon_version: str
    rejected_files: int
