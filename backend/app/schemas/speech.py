from typing import Literal

from pydantic import BaseModel, Field


class TtsIn(BaseModel):
    text: str = Field(min_length=1, max_length=2500)
    language: str
    pace: float = Field(default=1.0, ge=0.5, le=2.0)
    # Sarvam reads English words and numbers more reliably with this (the interpreter turns it on).
    preprocess: bool = False


class TranslateIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    source: str
    target: str


class InterpretIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    # Samvad language codes: what the utterance was detected in, and the listener's language.
    source: str
    target: str
    speaker: Literal["doctor", "patient"]
