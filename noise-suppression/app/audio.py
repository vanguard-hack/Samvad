"""Audio decoding/encoding with ffmpeg: accepts almost any format (wav, mp3, m4a, ogg, flac, webm...)."""
import json
import subprocess
from typing import Optional

import numpy as np


class AudioError(ValueError):
    """Raised when the uploaded file cannot be read as audio."""


def probe_sample_rate(path: str) -> Optional[int]:
    """Return the original sample rate of the first audio stream, or None if unknown."""
    try:
        proc = subprocess.run(
            [
                "ffprobe", "-v", "error", "-select_streams", "a:0",
                "-show_entries", "stream=sample_rate", "-of", "json", path,
            ],
            capture_output=True, timeout=60, check=True,
        )
        streams = json.loads(proc.stdout or b"{}").get("streams", [])
        return int(streams[0]["sample_rate"]) if streams else None
    except Exception:
        return None


def decode(path: str, sample_rate: int) -> np.ndarray:
    """Decode an audio file to mono float32 at `sample_rate`. Returns shape [num_samples].

    Reads from a file (not a pipe) because formats like m4a/mp4 need seeking.
    """
    try:
        proc = subprocess.run(
            [
                "ffmpeg", "-nostdin", "-v", "error", "-i", path,
                "-vn", "-ac", "1", "-ar", str(sample_rate), "-f", "f32le", "pipe:1",
            ],
            capture_output=True, timeout=600,
        )
    except subprocess.TimeoutExpired as e:
        raise AudioError("Decoding timed out") from e
    if proc.returncode != 0:
        msg = proc.stderr.decode(errors="ignore").strip().splitlines()
        raise AudioError("Could not read audio file: " + (msg[-1] if msg else "unknown error"))
    audio = np.frombuffer(proc.stdout, dtype=np.float32)
    if audio.size == 0:
        raise AudioError("Audio file contains no samples")
    return audio.copy()


def encode_wav(audio: np.ndarray, in_sr: int, out_sr: int) -> bytes:
    """Encode mono float32 audio to a 16-bit PCM WAV at `out_sr` (resampling if needed)."""
    audio = np.clip(np.asarray(audio, dtype=np.float32), -1.0, 1.0)
    proc = subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error",
            "-f", "f32le", "-ar", str(in_sr), "-ac", "1", "-i", "pipe:0",
            "-ar", str(out_sr), "-c:a", "pcm_s16le", "-f", "wav", "pipe:1",
        ],
        input=audio.tobytes(), capture_output=True, timeout=600,
    )
    if proc.returncode != 0:
        raise RuntimeError("Encoding failed: " + proc.stderr.decode(errors="ignore"))
    return proc.stdout
