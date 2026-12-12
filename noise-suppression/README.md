# Noise Suppression Service (DeepFilterNet3)

A small service that **removes background noise from speech**, meant to sit right in front of a
speech-to-text model (SraVaani). It works on whole files and on **live audio streams**.

```
mic ──► live stream ──► noise suppression ──► cleaned audio ──► SraVaani (STT)
```

- Model: [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet), MIT/Apache-2.0. It uses the project's official real-time engine (written in Rust) and runs on **CPU only**, so the GPU stays free for SraVaani.
- **One Docker image** for AWS EC2 and NVIDIA Jetson (Orin Nano). No PyTorch and no CUDA needed.
- Language-independent: it removes noise and keeps voice in any language.
- Live delay: about **30 ms**. Speed is about 30× faster than real time per stream on one CPU core.
- Memory: about 70 MB for the server, plus about 12 MB per live stream.

---

## 1. Quick start

```bash
docker build -t noise-suppression .
docker run -d --name noise-suppression --restart unless-stopped -p 8000:8000 noise-suppression
curl http://localhost:8000/health
```

Then open in a browser:
- `http://localhost:8000/demo`: speak into your mic and hear or compare the cleaned audio live
- `http://localhost:8000/docs`: try the file upload

> The browser only allows mic access on `localhost` or `https://`. To try the demo from another device on WiFi, use HTTPS (e.g. a reverse proxy) or test on the machine itself.

---

## 2. Live streaming: WebSocket `/ws/denoise`

For live use (e.g. the doctor–patient interpreter).

**Connect:** `ws://<server>:8000/ws/denoise?sample_rate=16000&atten_lim_db=12`

| Query param | Default | Meaning |
|---|---|---|
| `sample_rate` | `16000` | Sample rate of the audio you send. You get audio back at the same rate. One of 8000, 16000, 22050, 24000, 32000, 44100, 48000. |
| `atten_lim_db` | none (max removal) | How much noise to remove, in dB. **12 is a good start before STT.** |

**Protocol:**
1. The server sends text: `{"type":"ready", ...}`
2. You send **binary** messages: raw audio, 16-bit signed little-endian, mono (PCM16). Any chunk size works; 20–100 ms is typical.
3. The server sends back binary messages of cleaned audio in the same format. The output trails the input by about 30 ms.
4. When the speaker is done, send the text `end`. The server sends the last bit of audio, then `{"type":"done"}`, and closes.

Errors come as `{"type":"error","message":...}`. If more than `MAX_STREAMS` streams are open, new ones are refused with "server busy".

**Example client** (needs `pip install websockets numpy soxr`):
```bash
python examples/stream_client.py noisy.wav clean.wav --url ws://localhost:8000/ws/denoise --atten 12
python examples/stream_client.py noisy.wav clean.wav --realtime   # send at real speed, like a mic
```

## 3. Using it inside SraVaani's own Python code (no network hop)

If SraVaani's server is Python and runs on the same Jetson, it can call the engine directly. Copy
`app/engine.py`, install `numpy soxr`, and copy `libdf.so` and `DeepFilterNet3_onnx.tar.gz` out of the image:

```bash
docker create --name tmp noise-suppression
docker cp tmp:/opt/deepfilter ./deepfilter && docker rm tmp
export DF_LIB=$PWD/deepfilter/libdf.so DF_ONNX_MODEL=$PWD/deepfilter/DeepFilterNet3_onnx.tar.gz
```

```python
import numpy as np
from app.engine import StreamingDenoiser

# one per live conversation / mic
den = StreamingDenoiser(sample_rate=16000, atten_lim_db=12)

def on_audio_chunk(chunk_int16):          # numpy int16 (or float32) array
    clean = den.process(chunk_int16)       # same type back, ~30 ms behind
    sravaani.feed(clean)

# when the stream ends:
sravaani.feed(den.flush(np.int16))         # dtype of the leftover audio (default float32)
den.close()
```

Note that these files are built for Linux (arm64 for Jetson, amd64 for x86), so copy them from an image built for the same platform.

## 4. File upload: `POST /denoise`

| Form field | Required | Meaning |
|---|---|---|
| `file` | yes | Noisy audio: wav, mp3, m4a, flac, ogg, webm, and more. Stereo becomes mono. |
| `atten_lim_db` | no | Same as above. Empty means maximum removal. |
| `output_sample_rate` | no | e.g. `16000`. Empty means the same as the input. |

It returns a mono 16-bit WAV. Headers: `X-Audio-Duration-Sec`, `X-Model-Time-Sec`, `X-Total-Time-Sec`, `X-Output-Sample-Rate`.
Errors: `400` unreadable audio, `413` too big or too long, `422` bad parameter.

```bash
curl -F file=@noisy.m4a -F atten_lim_db=12 -F output_sample_rate=16000 \
     http://localhost:8000/denoise -o clean.wav
```

`GET /health` returns `{"status":"ok","model":"DeepFilterNet3","engine":"realtime-cpu","active_streams":0,"max_streams":16}`

---

## 5. Deploy

The first build compiles the Rust engine and takes a few minutes. The image is about 1 GB.

### AWS EC2
Any Linux instance with Docker, x86 or ARM (Graviton). No GPU needed.
```bash
docker build -t noise-suppression .
docker run -d --name noise-suppression --restart unless-stopped -p 8000:8000 noise-suppression
```
Open port 8000 in the Security Group. To build on an Apple Silicon Mac for an x86 instance:
`docker build --platform linux/amd64 -t noise-suppression .` (slower, because it is emulated).

#### Updating the running server
Pushing a change in this folder to the `noise-suppression` branch deploys it automatically
(`.github/workflows/deploy-noise-suppression.yml`). To deploy by hand, without the AWS CLI or SSH:
```bash
pip install boto3
python deploy/deploy_ec2.py --env-file path/to/backend/.env.local
```
Both deploy what is on GitHub, not local files. The running version stays up if the build fails.

### NVIDIA Jetson Orin Nano
Same Dockerfile, normal Docker. `--runtime nvidia` is **not** needed because this runs on CPU.

Option A: build on the Jetson (simplest; the build takes longer there):
```bash
docker build -t noise-suppression .
docker run -d --name noise-suppression --restart unless-stopped -p 8000:8000 noise-suppression
```

Option B: build on an Apple Silicon Mac (also arm64) and copy it over, which suits an offline device:
```bash
docker build -t noise-suppression .
docker save noise-suppression | gzip > noise-suppression.tar.gz
# copy to the Jetson (USB / scp), then on the Jetson:
gunzip -c noise-suppression.tar.gz | docker load
```

If SraVaani runs on the same Jetson, it can connect to `ws://localhost:8000/ws/denoise`. Other
devices on WiFi send audio to SraVaani as before.

---

## 6. Settings (environment variables)

Pass them with `docker run -e NAME=value ...`

| Variable | Default | Meaning |
|---|---|---|
| `DEFAULT_ATTEN_LIM_DB` | *(empty)* | Used when a request doesn't send `atten_lim_db` (e.g. `12`) |
| `MAX_STREAMS` | `16` | Maximum live streams at once |
| `MAX_UPLOAD_MB` | `50` | Maximum upload size |
| `MAX_AUDIO_SECONDS` | `600` | Maximum file length (10 min) |
| `WORKERS` | `1` | Server processes. One is enough for most uses; each handles many streams. |
| `PORT` | `8000` | Port inside the container |

---

## 7. Project layout

```
app/
  main.py          FastAPI app: /health, /denoise, /ws/denoise, /demo
  engine.py        Wrapper around the DeepFilterNet real-time engine (StreamingDenoiser, denoise)
  audio.py         Reads any audio format and writes WAV (uses ffmpeg)
  settings.py      Environment-variable settings
  static/demo.html Browser mic test page
examples/
  stream_client.py Example live-stream client
engine/
  Cargo.lock       Pins the Rust engine's dependencies so builds are repeatable
Dockerfile         One image for EC2 and Jetson
requirements.txt
```

## Notes

- **What it removes:** background noise such as fans, traffic, AC, hum and crowd rumble. It does **not** remove other people talking, because they are speech too.
- **Check it helps your STT:** compare SraVaani's accuracy (word error rate) with and without this service on real noisy recordings, and try `atten_lim_db=12`. Strong noise removal can sometimes hurt STT.
- Live streaming and file upload use the same model. File mode is slightly cleaner because it sees the full-quality audio at once.
- Tested on Docker on an Apple Silicon Mac (arm64). It has not yet been tested on a real Jetson device.
