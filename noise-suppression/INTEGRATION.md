# Noise Suppression: Integration Guide for Samvad

How to call the noise suppression service (running on AWS EC2) from the Samvad backend,
so that audio is cleaned **before** it reaches speech-to-text (Sarvam `saaras:v4` online, or the
local IndicConformer STT offline).

```
Doctor / patient mic
      │  16 kHz PCM (live)  or  recorded file
      ▼
Samvad backend (FastAPI)
      │  1. send audio ──────────► Noise suppression service (EC2, port 8000)
      │  2. get cleaned audio ◄───┘
      ▼
Speech-to-text (Sarvam / local STT)  ──►  transcript ──► translate ──► TTS
```

---

## 1. Where the service is

| Item | Value |
|---|---|
| EC2 instance | `i-03d67b637b1c7d680` |
| AWS region | `ap-south-1` (Mumbai) |
| Port | `8000` |
| Protocol | plain HTTP and WebSocket (`http://`, `ws://`); no HTTPS yet |
| Login / API key | none, so anyone who can reach the port can use it (see section 8) |

**Base URL:** `http://<EC2_PUBLIC_ADDRESS>:8000`

To find `<EC2_PUBLIC_ADDRESS>`: AWS Console → EC2 → Instances → `i-03d67b637b1c7d680` → copy
**Public IPv4 address** or **Public IPv4 DNS**.

> The public IP changes if the instance is stopped and started again. Ask whoever manages AWS to
> attach an **Elastic IP**, or put a domain name in front of it, so the address stays fixed.

The rest of this guide writes the base URL as `NOISE_URL`, e.g. `http://13.233.x.x:8000`.

### Quick check that it's reachable

```bash
curl http://<EC2_PUBLIC_ADDRESS>:8000/health
```

Expected answer:

```json
{"status":"ok","model":"DeepFilterNet3","engine":"realtime-cpu","active_streams":0,"max_streams":16}
```

If it times out: port 8000 is not open in the instance's **Security Group**, or the container is
not running.

---

## 2. All routes at a glance

| Method | Route | Use it for |
|---|---|---|
| `GET` | `/health` | Is the service up? How many live streams are in use? |
| `POST` | `/denoise` | Clean a **recorded file** (Samvad's `POST /api/stt` path) |
| `WS` | `/ws/denoise` | Clean **live audio** chunk by chunk (Samvad's `WS /api/stt/stream` path) |
| `GET` | `/docs` | Interactive API page; try uploads in the browser |
| `GET` | `/demo` | Mic test page (the mic only works on `localhost` or HTTPS) |

---

## 3. The one setting that matters: `atten_lim_db`

This sets **how much noise to remove**.

| Value | Effect | When |
|---|---|---|
| *(leave it out)* | Removes as much noise as possible | Very noisy places; easiest to hear the difference |
| `12` | Gentle: noise is turned down, not erased | Safest for speech-to-text, because it is less likely to damage the voice |
| `20` | Medium | In between |

Which one gives the best transcripts is decided by testing (section 9). Make it a setting in
Samvad, not a fixed value.

---

## 4. Audio format rules

**For files (`POST /denoise`):**
- Input: almost any format (`webm`, `wav`, `mp3`, `m4a`, `ogg`, `flac`, …), mono or stereo, any sample rate.
- Output: always a **WAV file, mono, 16-bit**. Use `output_sample_rate=16000` for STT.

**For live (`/ws/denoise`):**
- Input and output: **raw PCM, 16-bit signed little-endian, mono** (`pcm_s16le`). That's the same
  format Samvad's browser already sends to `/api/stt/stream`, so no conversion is needed.
- The sample rate is set when you connect (`sample_rate=16000`). Output comes back at the same rate.
- Allowed sample rates: 8000, 16000, 22050, 24000, 32000, 44100, 48000.

---

## 5. File route: `POST /denoise`

**Request:** `multipart/form-data`

| Field | Required | Example | Meaning |
|---|---|---|---|
| `file` | yes | the recording | Noisy audio |
| `atten_lim_db` | no | `12` | See section 3. Leave it out for maximum removal. |
| `output_sample_rate` | no | `16000` | Sample rate of the returned WAV. Leave it out to keep the input's rate. |

**Response:** `200`, body = cleaned WAV (`audio/wav`). Extra headers:

| Header | Meaning |
|---|---|
| `X-Audio-Duration-Sec` | Length of the audio |
| `X-Model-Time-Sec` | Time spent removing noise |
| `X-Total-Time-Sec` | Total server time (decode + clean + encode) |
| `X-Output-Sample-Rate` | Sample rate of the returned WAV |

**Errors:**

| Code | Why |
|---|---|
| `400` | Empty or unreadable audio |
| `413` | File over 50 MB or longer than 600 s |
| `422` | Bad `atten_lim_db` (must be 0–100) or bad `output_sample_rate` |

**curl:**

```bash
curl -F file=@noisy.webm -F atten_lim_db=12 -F output_sample_rate=16000 \
     http://<EC2_PUBLIC_ADDRESS>:8000/denoise -o clean.wav
```

**Python (httpx, already in Samvad's `requirements.txt`):**

```python
import httpx

async def denoise_file(data: bytes, filename: str, content_type: str) -> bytes:
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.post(
            f"{NOISE_URL}/denoise",
            files={"file": (filename, data, content_type)},
            data={"atten_lim_db": "12", "output_sample_rate": "16000"},
        )
        r.raise_for_status()
        return r.content          # WAV bytes, mono, 16 kHz
```

Speed: about 0.5 s of server time for 8 s of audio, plus the upload and download time to EC2.

---

## 6. Live route: `WS /ws/denoise`

### Connect

```
ws://<EC2_PUBLIC_ADDRESS>:8000/ws/denoise?sample_rate=16000&atten_lim_db=12
```

Both query parameters are optional (`sample_rate` defaults to 16000). Leave out `atten_lim_db`
for maximum removal.

### Conversation between Samvad and the service

```
Samvad                                  Noise service
  │ ── connect ───────────────────────────► │
  │ ◄── text {"type":"ready","sample_rate":16000,"format":"pcm_s16le","channels":1}
  │ ── binary: noisy PCM chunk ───────────► │
  │ ◄── binary: cleaned PCM chunk ───────── │   (about 30 ms behind)
  │ ── binary … ──────────────────────────► │
  │ ◄── binary … ────────────────────────── │
  │ ── text "end" ────────────────────────► │   speaker finished / session over
  │ ◄── binary: last cleaned audio ──────── │
  │ ◄── text {"type":"done"} ────────────── │
  │                         server closes ── │
```

Important details:
- **Chunk size:** any size works. Samvad's browser sends about 100 ms per chunk (3,200 bytes), which is fine.
- **Output chunks are not 1-to-1 with input chunks.** One input chunk may produce one, none or a
  slightly different amount of output. Always **read in a separate task** and forward whatever arrives.
- **Delay:** about 30 ms from the model, plus the network round trip to EC2 (Mumbai).
- **Always send `"end"`** when a session finishes, so the last 30 ms of speech isn't lost.
- **One connection per live session.** Don't share a connection between two microphones.

### Errors and close codes

| What happens | Meaning | What Samvad should do |
|---|---|---|
| Text `{"type":"error","message":...}` then close `1008` | Bad `sample_rate` or `atten_lim_db` | Fix the parameters |
| Text `{"type":"error","message":"server busy: too many live streams"}` then close `1013` | More than 16 live streams | Fall back to raw audio for this session |
| Handshake rejected (HTTP 403) | `atten_lim_db` is not a number | Fix the parameter |
| Close `1011` with an error message | Unexpected server error | Fall back to raw audio |
| Connection refused or timeout | Service down or port closed | Fall back to raw audio |

### Python client helper

Uses the `websockets` package. It's already installed with `uvicorn[standard]`, but add
`websockets` to `backend/requirements.txt` explicitly.

```python
import json
import websockets


class NoiseStream:
    """One live noise-suppression session. Send noisy PCM, read cleaned PCM."""

    def __init__(self, base_url: str, sample_rate: int = 16000, atten_lim_db: float | None = 12):
        ws_base = base_url.replace("https://", "wss://").replace("http://", "ws://")
        query = f"?sample_rate={sample_rate}"
        if atten_lim_db is not None:
            query += f"&atten_lim_db={atten_lim_db}"
        self.url = f"{ws_base}/ws/denoise{query}"
        self.ws = None

    async def open(self) -> None:
        self.ws = await websockets.connect(self.url, open_timeout=5, max_size=None)
        msg = json.loads(await self.ws.recv())
        if msg.get("type") != "ready":
            await self.ws.close()
            raise RuntimeError(msg.get("message", "noise service not ready"))

    async def send(self, pcm: bytes) -> None:
        await self.ws.send(pcm)                      # binary = audio

    async def end(self) -> None:
        await self.ws.send("end")                    # text = finish

    async def cleaned(self):
        """Yields cleaned PCM chunks until the service says done."""
        async for msg in self.ws:
            if isinstance(msg, bytes):
                yield msg
                continue
            data = json.loads(msg)
            if data.get("type") == "done":
                return
            if data.get("type") == "error":
                raise RuntimeError(data.get("message"))

    async def close(self) -> None:
        if self.ws is not None:
            await self.ws.close()
```

---

## 7. Where to plug it into Samvad

All of these files are in `backend/app/`. Line references are from `main` at the time of writing.

### 7.1 Settings (`core/config.py` + `.env.example`)

Add:

```python
# Noise suppression in front of STT (noise-suppression/ service). Empty URL = off.
noise_suppression_url: str = ""          # e.g. http://<EC2_PUBLIC_ADDRESS>:8000
noise_atten_lim_db: float | None = 12    # None = maximum removal
noise_timeout_s: float = 10.0
```

```
NOISE_SUPPRESSION_URL=
NOISE_ATTEN_LIM_DB=12
```

When the URL is empty, Samvad behaves exactly as it does today. That makes testing and rollback easy.

### 7.2 Recorded files: `services/speech_service.py` → `transcribe()`

Clean `data` first, then hand the cleaned WAV to Sarvam or the local STT. **If cleaning fails,
use the original audio**, so STT must never break because of noise suppression.

```python
async def _maybe_denoise(filename: str, data: bytes, content_type: str) -> tuple[str, bytes, str]:
    if not settings.noise_suppression_url:
        return filename, data, content_type
    form = {"output_sample_rate": "16000"}
    if settings.noise_atten_lim_db is not None:
        form["atten_lim_db"] = str(settings.noise_atten_lim_db)
    try:
        async with httpx.AsyncClient(timeout=settings.noise_timeout_s) as client:
            r = await client.post(f"{settings.noise_suppression_url}/denoise",
                                  files={"file": (filename, data, content_type)}, data=form)
            r.raise_for_status()
        return "audio.wav", r.content, "audio/wav"
    except httpx.HTTPError as exc:
        log.warning("noise suppression skipped: %s", exc)
        return filename, data, content_type      # fall back to the original audio

# at the start of transcribe():
filename, data, content_type = await _maybe_denoise(filename, data, content_type)
```

### 7.3 Live online path: `services/stream_service.py` → `_relay()` → `pump_audio()`

Today `pump_audio()` sends each browser chunk straight to Sarvam with
`upstream.send_realtime_audio_input(...)`. Change it to:

1. When the session starts, open a `NoiseStream` (16 kHz). If it fails, carry on without it.
2. In `pump_audio()`, send browser chunks to the `NoiseStream` instead of Sarvam.
3. Add a second task that reads `noise.cleaned()` and sends each cleaned chunk to Sarvam, keeping
   the existing 16,000-byte split.
4. When the browser sends `{"type":"end"}`: call `noise.end()`, wait for the forwarding task to
   finish (so the last audio reaches Sarvam), and **then** set `ending`.

Sketch:

```python
noise = None
if settings.noise_suppression_url:
    try:
        noise = NoiseStream(settings.noise_suppression_url, 16000, settings.noise_atten_lim_db)
        await noise.open()
    except Exception as exc:
        log.warning("live noise suppression off for this session: %s", exc)
        noise = None

async def to_sarvam(chunk: bytes) -> None:
    for i in range(0, len(chunk), 16000):
        await upstream.send_realtime_audio_input(
            RealtimeAudioInput(audio=base64.b64encode(chunk[i : i + 16000]).decode()))

async def forward_clean() -> None:
    async for clean in noise.cleaned():
        await to_sarvam(clean)

# in pump_audio():
#   binary chunk  -> await (noise.send(chunk) if noise else to_sarvam(chunk))
#   {"type":"end"} -> if noise: await noise.end(); await forward_task
#                     ending.set()
```

If the noise connection drops in the middle of a session, switch that session to sending raw audio
to Sarvam rather than ending the user's session.

### 7.4 Live offline path: `services/local_stream.py` → `relay_local()`

Same idea. Pass the browser PCM through a `NoiseStream` before it goes into the voice-detection
buffer (`feed()`), so the local STT and the speech/silence detection both hear cleaned audio.
In offline mode the EC2 server is not reachable, so this path should point at a **noise service
running on the clinic's local network / Jetson** (e.g. `http://<jetson-ip>:8000`), not at EC2.
Make that a separate setting (e.g. `LOCAL_NOISE_URL`) next to `LOCAL_STT_URL`.

### 7.5 Browser noise suppression (frontend)

`frontend/src/features/speech/audio-input.ts` asks the browser for
`noiseSuppression: true`. Chrome's built-in noise reduction then runs **before** our model.
Cleaning twice can make the voice sound thinner. When testing (section 9), try both browser
noise suppression on and off with our service enabled, and keep whichever gives better transcripts.

---

## 8. Things to know before going live

| Topic | Detail |
|---|---|
| **No login / API key** | Anyone who knows the address can use the service. Limit the Security Group's port 8000 to the Samvad server's IP addresses, or put it behind Caddy with HTTPS and a shared secret header. |
| **No HTTPS** | Audio travels unencrypted between Samvad's server and EC2. Patient speech is sensitive, so add HTTPS (e.g. Caddy + a domain) before real patients use it. |
| **Call it from the backend, not the browser** | Samvad's website is served over HTTPS, and browsers block `ws://` and `http://` calls from HTTPS pages. The Samvad backend should talk to this service; the browser should not. |
| **Live stream limit** | 16 streams at once by default (`MAX_STREAMS`). Samvad allows a few sockets per doctor, so raise `MAX_STREAMS` on the server (`docker run -e MAX_STREAMS=40 ...`) if many doctors are online. Each stream uses about 12 MB of RAM and a little CPU. |
| **File limits** | 50 MB and 600 s per file (`MAX_UPLOAD_MB`, `MAX_AUDIO_SECONDS`). Samvad's own limit is 10 MB, so that's fine. |
| **Latency** | Live: about 30 ms plus the network round trip. File: well under 1 s of server time for a 30 s clip, plus upload time. |
| **What it removes** | Fans, traffic, AC, hum, crowd rumble, clatter. It does **not** remove other people talking in the background (they're speech too). |
| **Languages** | Works the same for every language; it doesn't look at words. |
| **Fail-safe** | Always fall back to the original audio if the service is slow, busy or down. |
| **Deploys** | Pushing changes under `noise-suppression/` on the `noise-suppression` branch redeploys EC2 automatically (GitHub Actions). The service restarts for a few seconds, and live sessions connected at that moment will drop, so fall back to raw audio. |

---

## 9. How to test the integration

1. **Reachability:** `curl NOISE_URL/health` from the machine running the Samvad backend.
2. **File route:** `curl` a noisy recording (section 5) and listen to `clean.wav`.
3. **Live route:** run the example client from this folder:
   ```bash
   pip install websockets numpy soxr
   python examples/stream_client.py noisy.wav clean.wav \
       --url ws://<EC2_PUBLIC_ADDRESS>:8000/ws/denoise --atten 12 --realtime
   ```
4. **Does it improve transcripts?** For 10–20 real noisy recordings (clinic, street, fan) in a few
   languages, compare the transcripts in three ways:
   - no noise suppression
   - `atten_lim_db=12`
   - maximum removal (no `atten_lim_db`)

   Keep the setting with the fewest wrong words. If noise suppression doesn't help on some kind of
   audio, leave it switched off for that path.
5. **Failure test:** stop the service (or point the setting at a wrong address) and check that
   Samvad still transcribes, using raw audio.

---

## 10. Checklist

- [ ] Get the EC2 public address and make it fixed (Elastic IP or domain)
- [ ] Open port 8000 only to the Samvad server (Security Group)
- [ ] Add `NOISE_SUPPRESSION_URL`, `NOISE_ATTEN_LIM_DB` and `NOISE_TIMEOUT_S` settings
- [ ] File path: `_maybe_denoise()` in `speech_service.transcribe()`, with fallback
- [ ] Live path: `NoiseStream` in `stream_service._relay()`, with fallback
- [ ] Offline path: `LOCAL_NOISE_URL` (Jetson / local network) in `local_stream.relay_local()`
- [ ] Raise `MAX_STREAMS` on the noise server if needed
- [ ] Compare transcripts with and without noise suppression; pick `atten_lim_db`
- [ ] Add HTTPS before real patient audio goes over the internet
