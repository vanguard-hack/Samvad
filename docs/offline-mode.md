# Offline mode

When the clinic's internet drops, Samvad's speech moves to the clinic's own **speech box** on the
local network. Speech recognition runs on AI4Bharat IndicConformer and the voice on AI4Bharat
Indic-TTS, and both switch back to Sarvam when the internet returns.

## 1. Where the app runs: the options

| | A. The app runs on a machine in the clinic (chosen) | B. The browser goes offline and calls the box itself | C. Hybrid: cloud app online, local API offline |
|---|---|---|---|
| How | Frontend + FastAPI on a laptop or mini-PC on the clinic network (`docker compose` with `API_UPSTREAM=http://127.0.0.1:8000`, or `npm run dev` + uvicorn). The backend talks to Sarvam while online and to the box while offline. | The PWA is cached by its service worker. When `/api` can't be reached, the browser calls `http://192.168.1.39:8001/8006` directly. | Doctors use the Railway site. A second, local backend takes over when the internet drops. |
| Works offline? | Yes: the page, the API and the box are all on the LAN. | Only for speech. The Railway site is HTTPS, so browsers block calls to an `http://` LAN address as mixed content. Chrome's Private Network Access also blocks a public site from calling a private IP. The box would need HTTPS, a trusted certificate, CORS and PNA headers. | Works, but the browser has to switch origins, and a signed-in session belongs to an origin. You'd run two deployments. |
| Keys and secrets | Stay on the server, as today. | None are needed for the box, but auth, logging and the language rules would move into the browser. | Same as A, twice. |
| Effort | Small: this change. | Large: needs changes on the box plus a second speech path in the frontend. | Medium to large. |

**Recommendation: A.** The backend already holds every speech rule: which languages have a voice,
never using a stand-in voice, and logging that never records content. Keeping the fallback there
means the frontend barely changes, and it's the only option that works on a plain-HTTP box with no
certificate work. For a hackathon or pilot clinic, run the app on the same LAN as the box.

## 2. What works offline

| Feature | Offline |
|---|---|
| Live speech to text (interpreter, voice intake, assistant) | Yes, through the box. There are no live partial transcripts: the backend finds each utterance itself (an energy-based voice detector) and sends it as a WAV. It takes about 1.5 s for 5 s of speech with CTC. |
| Speech recognition languages | 22 Indian languages. **No English.** Bhojpuri is heard as Hindi and Konkani as `kok`. |
| Language detection | None, because the model must be told the language. With two hearable languages, the backend assumes the two people take turns, doctor first, and each turn is flagged "Check speaker". With one hearable language (an English-speaking doctor), everything is heard in the patient's language. |
| Voice (TTS) | The languages the box has loaded: en hi mr kn ta te ml gu bn. Odia and Punjabi have no offline voice, so they're shown as text and never spoken in a stand-in voice. Voices are female or male. Online speed and volume don't apply. |
| **Translation** | **Not offline.** Claude (Bedrock) and Sarvam Translate are both on the internet. The interpreter shows what it heard, fails the translation at once (no 15 s Claude timeout per turn) and offers Retry. A local MT model (for example IndicTrans2) on the box would close this gap. |
| Sign-in | Supabase is on the internet. A token Supabase confirmed earlier keeps working until it expires, usually 1 hour. A token it never confirmed is never accepted. |
| Patients, reports, conversations (Supabase) | Not offline. |

## 3. How the switch works (backend)

- `core/connectivity.py`: `cloud_online()` sends a HEAD request to `CLOUD_PROBE_URL`. The result is cached for 30 s when online and 5 s when offline. A failed Sarvam call (`report_failure`) marks the cloud offline at once.
- `core/local_speech.py`: the box client, language maps, `/health` (languages loaded), and validation of the address typed in Settings, which must be private, loopback or link-local unless `LOCAL_SPEECH_ALLOW_PUBLIC=true`.
- `services/speech_service.py`: TTS and REST STT use the box when `use_local()` says so, or when a Sarvam call can't connect.
- `services/stream_service.py` → `services/local_stream.py`: the live WebSocket keeps the same protocol. If Sarvam can't be reached at connect time, the same socket continues on the box. If the connection drops mid-session, the page reconnects (as it already does) and lands on the box.
- `services/interpreter_service.py`: when offline, translation fails fast with a 503.
- `core/security.py`: the offline grace for tokens confirmed earlier.
- `POST /api/speech/offline/status`: whether the internet is up, who handles speech now, and the box's health and languages. It never returns the address.

The mode is resolved per request. The server's `SPEECH_MODE` (`auto`, `cloud` or `local`) wins over the browser's setting unless it is `auto`.

## 4. Settings → Offline mode (frontend)

Saved on the device (`localStorage samvad.offlineSettings`) and sent with every speech request:

- When to use the speech box: *When the internet is down* (default), *Never*, or *Always (to test it)*
- Speech box address (IP or name) and the two ports. Empty uses the server's `LOCAL_STT_URL` / `LOCAL_TTS_URL`.
- Offline voice: female or male
- Recognition: Fast (CTC) or Accurate (RNN-T)
- **Test connection**: checks the internet and both services through the backend, and lists the voices that are loaded.

The interpreter shows a badge when the box is in use (*Offline: speech box*) or when nothing can
speak (*Offline: no speech*). Under it, notes explain what offline means for the chosen languages:
no translation, a language that can't be heard, no voice, or turn-taking.

## 5. Running it in the clinic

```bash
# backend/.env.local on the clinic machine
LOCAL_STT_URL=http://192.168.1.39:8001
LOCAL_TTS_URL=http://192.168.1.39:8006
SPEECH_MODE=auto
```

Then run the app locally (for example `docker compose up` with `API_UPSTREAM=http://127.0.0.1:8000`
and the keys in `.env`). To demo the offline path while online, choose *Always (to test it)* in
Settings, or set `SPEECH_MODE=local`.
