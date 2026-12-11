"""Noise Suppression API (DeepFilterNet3).

- POST /denoise        upload a recording, get a cleaned WAV back
- WS   /ws/denoise     live stream: send raw audio chunks, receive cleaned chunks
- GET  /demo           browser test page (speak into your mic)
- GET  /health
"""
import json
import os
import tempfile
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response

from app import audio, engine, settings

STATIC = Path(__file__).parent / "static"
_active_streams = 0


@asynccontextmanager
async def lifespan(_: FastAPI):
    engine.check_ready()  # fail fast at startup if the engine library or model is missing
    yield


app = FastAPI(
    title="Noise Suppression API",
    description="Removes background noise from speech using DeepFilterNet3. "
    "Files via POST /denoise, live audio via WebSocket /ws/denoise. Test page: /demo",
    version="2.0.0",
    lifespan=lifespan,
)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": "DeepFilterNet3",
        "engine": "realtime-cpu",
        "active_streams": _active_streams,
        "max_streams": settings.MAX_STREAMS,
    }


@app.get("/demo", include_in_schema=False)
def demo():
    return FileResponse(STATIC / "demo.html")


@app.get("/", include_in_schema=False)
def root():
    return {"docs": "/docs", "demo": "/demo", "health": "/health"}


# --------------------------------------------------------------------------- file upload


def _check_atten(atten_lim_db: Optional[float]) -> Optional[float]:
    if atten_lim_db is None:
        atten_lim_db = settings.DEFAULT_ATTEN_LIM_DB
    if atten_lim_db is not None and not (0 <= atten_lim_db <= 100):
        raise HTTPException(422, "atten_lim_db must be between 0 and 100")
    return atten_lim_db


def _save_upload(file: UploadFile) -> str:
    """Stream the upload to a temp file, enforcing MAX_UPLOAD_MB."""
    limit = int(settings.MAX_UPLOAD_MB * 1024 * 1024)
    suffix = os.path.splitext(file.filename or "")[1][:10]
    fd, path = tempfile.mkstemp(suffix=suffix)
    written = 0
    with os.fdopen(fd, "wb") as out:
        while True:
            chunk = file.file.read(1024 * 1024)
            if not chunk:
                break
            written += len(chunk)
            if written > limit:
                out.close()
                os.remove(path)
                raise HTTPException(413, f"File too large (max {settings.MAX_UPLOAD_MB:g} MB)")
            out.write(chunk)
    if written == 0:
        os.remove(path)
        raise HTTPException(400, "Empty file")
    return path


@app.post(
    "/denoise",
    response_class=Response,
    responses={200: {"content": {"audio/wav": {}}, "description": "Cleaned audio (16-bit WAV, mono)"}},
)
def denoise_file(
    file: UploadFile = File(..., description="Noisy audio: wav, mp3, m4a, flac, ogg, webm, ..."),
    atten_lim_db: Optional[float] = Form(
        None,
        description="Max noise reduction in dB. Empty = remove as much as possible. "
        "~10-15 is gentler and usually better before speech-to-text.",
    ),
    output_sample_rate: Optional[int] = Form(
        None,
        description="Sample rate of the returned WAV, e.g. 16000 for most STT models. "
        "Empty = same as the uploaded file.",
    ),
):
    # Plain `def` (not async): FastAPI runs it in a worker thread, so the server stays responsive.
    atten_lim_db = _check_atten(atten_lim_db)
    if output_sample_rate is not None and output_sample_rate not in settings.ALLOWED_SAMPLE_RATES:
        raise HTTPException(422, f"output_sample_rate must be one of {settings.ALLOWED_SAMPLE_RATES}")

    t0 = time.time()
    path = _save_upload(file)
    try:
        in_sr = audio.probe_sample_rate(path) or engine.ENGINE_SR
        try:
            noisy = audio.decode(path, engine.ENGINE_SR)
        except audio.AudioError as e:
            raise HTTPException(400, str(e))
    finally:
        os.remove(path)

    duration = noisy.size / engine.ENGINE_SR
    if duration > settings.MAX_AUDIO_SECONDS:
        raise HTTPException(413, f"Audio too long ({duration:.0f}s, max {settings.MAX_AUDIO_SECONDS:g}s)")

    t1 = time.time()
    clean = engine.denoise(noisy, engine.ENGINE_SR, atten_lim_db)
    t2 = time.time()

    out_sr = output_sample_rate or in_sr
    if out_sr not in settings.ALLOWED_SAMPLE_RATES:
        out_sr = engine.ENGINE_SR
    wav = audio.encode_wav(clean, engine.ENGINE_SR, out_sr)

    name = os.path.splitext(os.path.basename(file.filename or "audio"))[0] or "audio"
    return Response(
        content=wav,
        media_type="audio/wav",
        headers={
            "Content-Disposition": f'attachment; filename="{name}_denoised.wav"',
            "X-Audio-Duration-Sec": f"{duration:.2f}",
            "X-Model-Time-Sec": f"{t2 - t1:.3f}",
            "X-Total-Time-Sec": f"{time.time() - t0:.3f}",
            "X-Output-Sample-Rate": str(out_sr),
        },
    )


# --------------------------------------------------------------------------- live stream


@app.websocket("/ws/denoise")
async def denoise_stream(ws: WebSocket, sample_rate: int = 16000, atten_lim_db: Optional[float] = None):
    """Live noise suppression.

    Connect:  ws://<host>:8000/ws/denoise?sample_rate=16000&atten_lim_db=12
    Send:     binary messages of raw audio: 16-bit signed little-endian PCM, mono, at `sample_rate`.
              Any size works; ~20-100 ms per message is typical.
    Receive:  binary messages of cleaned audio in the same format (about 30 ms behind the input).
    Finish:   send the text message "end" -> server sends the last audio, then {"type": "done"}.

    The server first sends {"type": "ready", ...}. Errors arrive as {"type": "error", "message": ...}.
    """
    global _active_streams
    await ws.accept()

    def error(msg: str):
        return ws.send_text(json.dumps({"type": "error", "message": msg}))

    if sample_rate not in settings.ALLOWED_SAMPLE_RATES:
        await error(f"sample_rate must be one of {settings.ALLOWED_SAMPLE_RATES}")
        await ws.close(code=1008)
        return
    if atten_lim_db is None:
        atten_lim_db = settings.DEFAULT_ATTEN_LIM_DB
    if atten_lim_db is not None and not (0 <= atten_lim_db <= 100):
        await error("atten_lim_db must be between 0 and 100")
        await ws.close(code=1008)
        return
    if _active_streams >= settings.MAX_STREAMS:
        await error("server busy: too many live streams")
        await ws.close(code=1013)
        return

    _active_streams += 1
    den: Optional[engine.StreamingDenoiser] = None
    try:
        den = await run_in_threadpool(engine.StreamingDenoiser, sample_rate, atten_lim_db)
        await ws.send_text(json.dumps({
            "type": "ready", "sample_rate": sample_rate, "format": "pcm_s16le", "channels": 1,
        }))
        leftover = b""
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            data = msg.get("bytes")
            if data is not None:
                data = leftover + data
                cut = len(data) - (len(data) % 2)  # keep whole 16-bit samples
                leftover = data[cut:]
                if cut:
                    pcm = np.frombuffer(data[:cut], dtype="<i2")
                    out = await run_in_threadpool(den.process, pcm)
                    if out.size:
                        await ws.send_bytes(out.astype("<i2").tobytes())
                continue
            text = (msg.get("text") or "").strip()
            if text.lower() in ("end", "eof", "flush") or '"end"' in text:
                out = await run_in_threadpool(den.flush, np.int16)
                if out.size:
                    await ws.send_bytes(out.astype("<i2").tobytes())
                await ws.send_text(json.dumps({"type": "done"}))
                await ws.close()
                break
    except WebSocketDisconnect:
        pass
    except Exception as e:  # report unexpected errors to the client instead of dropping silently
        try:
            await error(str(e))
            await ws.close(code=1011)
        except Exception:
            pass
    finally:
        _active_streams -= 1
        if den is not None:
            den.close()
