"""Example client for the live endpoint: streams a WAV file as if it were a live microphone.

    pip install websockets numpy soxr
    python examples/stream_client.py noisy.wav cleaned.wav --url ws://localhost:8000/ws/denoise

The input is converted to 16 kHz mono 16-bit PCM and sent in 100 ms chunks (in real time with
--realtime, otherwise as fast as possible). Cleaned audio is written to the output WAV.
"""
import argparse
import asyncio
import json
import time
import wave

import numpy as np
import soxr
import websockets

SR = 16000
CHUNK = SR // 10  # 100 ms


def read_wav_16k_mono(path: str) -> np.ndarray:
    with wave.open(path, "rb") as w:
        sr, ch, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
        if width != 2:
            raise SystemExit("Please give a 16-bit PCM WAV file")
        x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768
    x = x.reshape(-1, ch).mean(axis=1)
    if sr != SR:
        x = soxr.resample(x, sr, SR)
    return (np.clip(x, -1, 1) * 32767).astype("<i2")


async def main(args):
    pcm = read_wav_16k_mono(args.input)
    url = f"{args.url}?sample_rate={SR}" + (f"&atten_lim_db={args.atten}" if args.atten else "")
    received = []
    async with websockets.connect(url, max_size=None) as ws:
        ready = json.loads(await ws.recv())
        if ready.get("type") != "ready":
            raise SystemExit(f"Server error: {ready}")

        async def sender():
            t0 = time.time()
            for i in range(0, len(pcm), CHUNK):
                await ws.send(pcm[i:i + CHUNK].tobytes())
                if args.realtime:  # pace like a real microphone
                    await asyncio.sleep(max(0, t0 + (i + CHUNK) / SR - time.time()))
            await ws.send("end")

        async def receiver():
            async for msg in ws:
                if isinstance(msg, bytes):
                    received.append(np.frombuffer(msg, dtype="<i2"))
                else:
                    m = json.loads(msg)
                    if m["type"] == "done":
                        return
                    if m["type"] == "error":
                        raise SystemExit(f"Server error: {m['message']}")

        t = time.time()
        await asyncio.gather(sender(), receiver())
        elapsed = time.time() - t

    out = np.concatenate(received) if received else np.zeros(0, dtype="<i2")
    with wave.open(args.output, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(out.tobytes())
    print(f"sent {len(pcm) / SR:.2f}s, received {len(out) / SR:.2f}s in {elapsed:.2f}s -> {args.output}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("input")
    p.add_argument("output")
    p.add_argument("--url", default="ws://localhost:8000/ws/denoise")
    p.add_argument("--atten", type=float, default=None, help="max noise reduction in dB, e.g. 12")
    p.add_argument("--realtime", action="store_true", help="send at real-time speed like a live mic")
    asyncio.run(main(p.parse_args()))
