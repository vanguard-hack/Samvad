from typing import Literal

from pydantic import BaseModel, Field

# Sarvam bulbul:v3 voices (a voice from another model is rejected by Sarvam with a 400).
Voice = Literal[
    "shubh", "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan", "simran", "kavya", "amit", "dev",
    "ishita", "shreya", "ratan", "varun", "manan", "sumit", "roopa", "kabir", "aayan", "ashutosh", "advait",
    "anand", "tanya", "tarun", "sunny", "mani", "gokul", "vijay", "shruti", "suhani", "mohit", "kavitha",
    "rehan", "soham", "rupali",
]


class OfflinePrefs(BaseModel):
    """Settings → Offline mode: where the clinic's local speech hardware is and how to use it.

    Empty host: the server's LOCAL_STT_URL / LOCAL_TTS_URL. See core/local_speech.py.
    """

    mode: Literal["auto", "cloud", "local"] = "auto"
    host: str = Field(default="", max_length=253)
    sttPort: int = Field(default=8001, ge=1, le=65535)
    ttsPort: int = Field(default=8006, ge=1, le=65535)
    voice: Literal["female", "male"] = "female"
    decoder: Literal["ctc", "rnnt"] = "ctc"


class VoiceSettings(BaseModel):
    """The doctor's voice choices from Settings; no voice means the server default."""

    speaker: Voice | None = None
    pace: float = Field(default=1.0, ge=0.5, le=2.0)
    loudness: float = Field(default=1.0, ge=0.5, le=2.0)


class TtsIn(VoiceSettings):
    text: str = Field(min_length=1, max_length=2500)
    language: str
    # Sarvam reads English words and numbers more reliably with this (the interpreter turns it on).
    preprocess: bool = False
    offline: OfflinePrefs | None = None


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
    # Speech recognition often mislabels the language (Hindi heard as English and written in Latin
    # letters, "Koi hai?"). With detect, `source` and `target` are the two people's languages and
    # Claude decides which one the utterance is in, then translates into the other.
    detect: bool = False
