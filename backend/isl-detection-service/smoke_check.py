"""Quick check against a running server:  python smoke_check.py ws://localhost:8000/ws [token]
Sends a blank test frame in each mode and prints the replies. Needs: pip install websockets numpy opencv-python-headless"""
import asyncio, json, sys
import cv2, numpy as np, websockets

url = sys.argv[1] if len(sys.argv) > 1 else "ws://localhost:8000/ws"
if len(sys.argv) > 2:
    url += "?token=" + sys.argv[2]


async def main():
    ok, jpg = cv2.imencode(".jpg", np.full((480, 640, 3), 90, np.uint8))
    async with websockets.connect(url, max_size=None) as ws:
        st = json.loads(await ws.recv()); print("state:", st)
        for mode in st["modes"]:
            await ws.send(json.dumps({"cmd": "mode", "value": mode})); await ws.recv()
            await ws.send(jpg.tobytes()); print(mode, "->", json.loads(await ws.recv()))
    print("OK")

asyncio.run(main())
