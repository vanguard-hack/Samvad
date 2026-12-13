"""FastAPI server: browser streams JPEG frames over a WebSocket, server runs MediaPipe + the models.

    uvicorn server:app --host 0.0.0.0 --port 8000
Env: ISL_TOKEN (optional shared secret, then open /?token=... or use a ticket, see auth.py), MAX_SESSIONS (default 2),
     WORD_MODEL, COMPLEXITY, MIN_FRAMES, MAX_FRAMES, END_GAP, MIN_CONF, HOLD, LETTER_CONF (see engine.py)
"""
import asyncio
import json
import os
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
from fastapi import FastAPI, WebSocket
from fastapi.responses import FileResponse, JSONResponse

os.chdir(os.path.dirname(os.path.abspath(__file__)))
from auth import allowed  # noqa: E402
from engine import Models, Session  # noqa: E402

TOKEN = os.environ.get("ISL_TOKEN", "")
MAX_SESSIONS = int(os.environ.get("MAX_SESSIONS", "2"))
MAX_FRAME_BYTES = 1_500_000
app = FastAPI()
POOL = ThreadPoolExecutor(max_workers=MAX_SESSIONS)
state = {"models": None, "active": 0}


@app.on_event("startup")
def _load():
    state["models"] = Models()
    print("models loaded; modes:", state["models"].modes, "pair checks:", list(state["models"].pairs))


@app.get("/health")
def health():
    m = state["models"]
    return {"ok": m is not None, "modes": m.modes if m else [], "pair_checks": ["/".join(k) for k in m.pairs] if m else [], "active_sessions": state["active"],
            "max_sessions": MAX_SESSIONS}


@app.get("/")
def index():
    return FileResponse("static/index.html")


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    if not allowed(TOKEN, ws.query_params.get("token")):
        await ws.close(code=1008)
        return
    if state["models"] is None or state["active"] >= MAX_SESSIONS:
        await ws.close(code=1013)               # server busy / not ready
        return
    await ws.accept()
    state["active"] += 1
    sess = Session(state["models"])
    loop = asyncio.get_running_loop()
    try:
        await ws.send_json(sess.state())
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes") is not None:
                data = msg["bytes"]
                if len(data) > MAX_FRAME_BYTES:
                    continue
                frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                if frame is None:
                    await ws.send_json({"type": "error", "error": "bad frame"})
                    continue
                out = await loop.run_in_executor(POOL, sess.process, frame)
                await ws.send_json(out)
            elif msg.get("text") is not None:
                try:
                    c = json.loads(msg["text"])
                except ValueError:
                    continue
                if c.get("cmd") == "mode":
                    sess.set_mode(c.get("value"))
                else:
                    sess.command(c.get("cmd"))
                await ws.send_json(sess.state())
    except Exception as e:                       # client vanished etc.
        print("session ended:", repr(e))
    finally:
        state["active"] -= 1
        sess.close()
