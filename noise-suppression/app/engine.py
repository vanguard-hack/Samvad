"""Noise suppression with DeepFilterNet3's official real-time engine (libdf, written in Rust).

The engine cleans audio in 10 ms pieces and remembers everything between pieces, so the same code
handles live streams and whole files. It runs on CPU only (about 12 MB of memory per stream), which
leaves the GPU free for the speech-to-text model.

Only needs: numpy, soxr, libdf.so and the model file (DeepFilterNet3_onnx.tar.gz).

Live stream (e.g. inside the speech-to-text server, one object per audio stream):

    from app.engine import StreamingDenoiser

    den = StreamingDenoiser(sample_rate=16000, atten_lim_db=12)
    for chunk in incoming_audio_chunks:          # int16 or float32 numpy arrays, any size
        stt.feed(den.process(chunk))             # same dtype & sample rate, ~30 ms delayed
    stt.feed(den.flush())                        # end of stream: the last few ms
    den.close()

Whole recording:

    from app.engine import denoise
    clean = denoise(audio, sample_rate=16000, atten_lim_db=12)   # same length, no delay
"""
import ctypes
import os
import threading
from typing import Optional

import numpy as np
import soxr

ENGINE_SR = 48000  # the model always works at 48 kHz internally
# Output lags input by (fft_size - hop) + lookahead * hop = 480 + 2 * 480 samples = 30 ms (DeepFilterNet3).
ENGINE_DELAY = 1440

DF_LIB = os.getenv("DF_LIB", "/opt/deepfilter/libdf.so")
DF_ONNX_MODEL = os.getenv("DF_ONNX_MODEL", "/opt/deepfilter/DeepFilterNet3_onnx.tar.gz")

_lib: Optional[ctypes.CDLL] = None
_lib_lock = threading.Lock()


def _load_lib() -> ctypes.CDLL:
    global _lib
    with _lib_lock:
        if _lib is None:
            if not os.path.isfile(DF_LIB):
                raise FileNotFoundError(f"DeepFilterNet engine library not found at {DF_LIB} (set DF_LIB)")
            lib = ctypes.CDLL(DF_LIB)
            # df_create(model_path, atten_lim_db, log_level). log_level=NULL disables engine logging.
            lib.df_create.argtypes = [ctypes.c_char_p, ctypes.c_float, ctypes.c_char_p]
            lib.df_create.restype = ctypes.c_void_p
            lib.df_get_frame_length.argtypes = [ctypes.c_void_p]
            lib.df_get_frame_length.restype = ctypes.c_size_t
            lib.df_set_atten_lim.argtypes = [ctypes.c_void_p, ctypes.c_float]
            lib.df_set_atten_lim.restype = None
            lib.df_process_frame.argtypes = [
                ctypes.c_void_p,
                ctypes.POINTER(ctypes.c_float),
                ctypes.POINTER(ctypes.c_float),
            ]
            lib.df_process_frame.restype = ctypes.c_float
            lib.df_free.argtypes = [ctypes.c_void_p]
            lib.df_free.restype = None
            _lib = lib
        return _lib


def check_ready() -> None:
    """Raise if the engine library or model is missing (used at server startup)."""
    _Engine().close()


def _atten(atten_lim_db: Optional[float]) -> float:
    # The engine treats >= 100 dB as "no limit" (remove as much noise as possible).
    if atten_lim_db is None or atten_lim_db <= 0:
        return 100.0
    return float(min(atten_lim_db, 100.0))


class _Engine:
    """One DeepFilterNet real-time state at 48 kHz. Not thread-safe: one per stream."""

    def __init__(self, atten_lim_db: Optional[float] = None, model_path: str = DF_ONNX_MODEL):
        if not os.path.isfile(model_path):
            raise FileNotFoundError(f"DeepFilterNet model not found at {model_path} (set DF_ONNX_MODEL)")
        self._lib = _load_lib()
        self._st = self._lib.df_create(model_path.encode(), _atten(atten_lim_db), None)
        if not self._st:
            raise RuntimeError("Failed to create DeepFilterNet engine")
        self.hop = int(self._lib.df_get_frame_length(self._st))  # 480 samples = 10 ms
        self._in = np.zeros(self.hop, dtype=np.float32)
        self._out = np.zeros(self.hop, dtype=np.float32)
        self._in_p = self._in.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
        self._out_p = self._out.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
        self.last_snr_db = 0.0

    def set_atten_lim(self, atten_lim_db: Optional[float]) -> None:
        self._lib.df_set_atten_lim(self._st, _atten(atten_lim_db))

    def process_frames(self, x: np.ndarray) -> np.ndarray:
        """x: float32 at 48 kHz, length must be a multiple of `hop`."""
        if not self._st:
            raise RuntimeError("engine is closed")
        hop = self.hop
        n = x.size // hop
        out = np.empty(n * hop, dtype=np.float32)
        for i in range(n):
            self._in[:] = x[i * hop:(i + 1) * hop]
            self.last_snr_db = self._lib.df_process_frame(self._st, self._in_p, self._out_p)
            out[i * hop:(i + 1) * hop] = self._out
        return out

    def close(self) -> None:
        if getattr(self, "_st", None):
            self._lib.df_free(self._st)
            self._st = None

    def __del__(self):
        try:
            self.close()
        except Exception:
            pass


class StreamingDenoiser:
    """Clean a live audio stream chunk by chunk, at any common sample rate (mono).

    Create ONE per stream / connection; they're independent and cheap (~12 MB, ~0.2 s to create).
    """

    def __init__(self, sample_rate: int = 16000, atten_lim_db: Optional[float] = None):
        self.sample_rate = int(sample_rate)
        self._engine = _Engine(atten_lim_db)
        self._hop = self._engine.hop
        same = self.sample_rate == ENGINE_SR
        self._up = None if same else soxr.ResampleStream(self.sample_rate, ENGINE_SR, 1, dtype="float32", quality="HQ")
        self._down = None if same else soxr.ResampleStream(ENGINE_SR, self.sample_rate, 1, dtype="float32", quality="HQ")
        self._pending = np.zeros(0, dtype=np.float32)  # 48 kHz samples waiting for a full 10 ms frame
        self._finished = False

    @property
    def snr_db(self) -> float:
        """The model's estimate of how clean the latest audio is (dB): high = clean speech, below -10 = no speech."""
        return float(self._engine.last_snr_db)

    def set_atten_lim(self, atten_lim_db: Optional[float]) -> None:
        self._engine.set_atten_lim(atten_lim_db)

    def process(self, chunk: np.ndarray, last: bool = False) -> np.ndarray:
        """Clean one chunk. Accepts int16 or float32 mono; returns the same dtype at the same sample rate."""
        if self._finished:
            raise RuntimeError("stream already finished (flush() was called)")
        in_dtype = np.asarray(chunk).dtype
        x = _to_float(chunk)
        x48 = x if self._up is None else self._up.resample_chunk(x, last=last)
        buf = np.concatenate([self._pending, x48]) if self._pending.size else x48
        if last and buf.size % self._hop:
            buf = np.concatenate([buf, np.zeros(self._hop - buf.size % self._hop, dtype=np.float32)])
        n = (buf.size // self._hop) * self._hop
        y48 = self._engine.process_frames(buf[:n])
        self._pending = buf[n:].copy()
        y = y48 if self._down is None else self._down.resample_chunk(y48, last=last)
        if last:
            self._finished = True
        return _from_float(y, in_dtype)

    def flush(self, dtype=np.float32) -> np.ndarray:
        """End of stream: returns the remaining ~30 ms of audio still inside the model."""
        tail = np.zeros(int(round(0.04 * self.sample_rate)), dtype=np.float32)
        return _from_float(self.process(tail, last=True), np.dtype(dtype))

    def close(self) -> None:
        self._engine.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def denoise(audio: np.ndarray, sample_rate: int = ENGINE_SR, atten_lim_db: Optional[float] = None) -> np.ndarray:
    """Clean a whole mono recording. Returns float32 of the same length and sample rate (delay removed)."""
    x = _to_float(audio)
    x48 = x if sample_rate == ENGINE_SR else soxr.resample(x, sample_rate, ENGINE_SR, quality="HQ")
    engine = _Engine(atten_lim_db)
    try:
        hop = engine.hop
        total = x48.size + ENGINE_DELAY
        padded = np.zeros(-(-total // hop) * hop, dtype=np.float32)
        padded[:x48.size] = x48
        y48 = engine.process_frames(padded)[ENGINE_DELAY:ENGINE_DELAY + x48.size]
    finally:
        engine.close()
    if sample_rate == ENGINE_SR:
        return y48
    y = soxr.resample(y48, ENGINE_SR, sample_rate, quality="HQ").astype(np.float32)
    return _fit_length(y, x.size)


def _fit_length(y: np.ndarray, n: int) -> np.ndarray:
    if y.size >= n:
        return y[:n]
    return np.concatenate([y, np.zeros(n - y.size, dtype=np.float32)])


def _to_float(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x).reshape(-1)
    if x.dtype == np.int16:
        return x.astype(np.float32) / 32768.0
    return x.astype(np.float32, copy=False)


def _from_float(x: np.ndarray, dtype) -> np.ndarray:
    if np.dtype(dtype) == np.int16:
        return (np.clip(x, -1.0, 1.0) * 32767.0).astype(np.int16)
    return x.astype(np.float32, copy=False)
