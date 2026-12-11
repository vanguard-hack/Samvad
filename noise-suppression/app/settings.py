"""Service settings, all read from environment variables so the same image works everywhere."""
import os
from typing import Optional


def _opt_float(name: str) -> Optional[float]:
    v = os.getenv(name, "").strip()
    return float(v) if v else None


# Default noise reduction limit in dB when a request doesn't specify one.
# Empty = remove as much noise as possible. ~12 is gentler and usually better for speech-to-text.
DEFAULT_ATTEN_LIM_DB: Optional[float] = _opt_float("DEFAULT_ATTEN_LIM_DB")

# File upload limits (protect the server from huge files).
MAX_UPLOAD_MB: float = float(os.getenv("MAX_UPLOAD_MB", "50"))
MAX_AUDIO_SECONDS: float = float(os.getenv("MAX_AUDIO_SECONDS", "600"))

# Maximum number of simultaneous live streams (each uses ~12 MB RAM and a little CPU).
MAX_STREAMS: int = int(os.getenv("MAX_STREAMS", "16"))

# Sample rates accepted for live streams and returned files.
ALLOWED_SAMPLE_RATES = (8000, 16000, 22050, 24000, 32000, 44100, 48000)
