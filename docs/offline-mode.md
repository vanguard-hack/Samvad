# Offline mode

When Samvad's server or the internet can't be reached, the interpreter switches to the clinic's
own **box** on the local network. One gateway on the box handles speech recognition, translation,
the voice, and a small language model that drafts reports and prescriptions. Everything runs in
the browser through the frontend server's `/box` relay, so voice mode needs **no Samvad backend
and no internet**.

This file is the reference for anyone, including other Claude sessions, who works on this feature.
It covers the box API, how the frontend uses it, where the code lives, and what is still missing.

## 1. The box (gateway, port 8010)

The gateway runs at `http://<box>:8010` (the test box is `192.168.0.4`). Its routes:

| Route | Request | Answer |
|---|---|---|
| `GET /health` | | `{status, services: {stt, translate, tts: {status, info: {in_memory: [...]}}, llm: {status, model}}}`. `in_memory` lists the voices loaded now. |
| `GET /languages` | | `{speech_input: [22 Indian codes, no en], translation: [...incl. en], speech_output}` |
| `POST /interpreter` | multipart: `file` (WAV), `src_lang`, `tgt_lang`, `speaker` (female or male), `decoder` (ctc or rnnt), `speech` (bool) | `{source: {lang, text}, translation: {lang, text, route}, speech: {lang, speaker, mime, sample_rate, duration_s, audio_base64} or null, timings_s, warnings}` |
| `POST /speech-translate` | same as `/interpreter` | same |
| `POST /translate` | JSON `{text: string or string[], src_lang, tgt_lang}` | `{source, translation: {lang, text (same shape as the input), route}, warnings, timings_s}` |
| `POST /text-translate` | JSON `{text, src_lang, tgt_lang, speaker, speech}` | like `/interpreter`, without speech recognition. With `src_lang` = `tgt_lang` it only speaks the text. |
| `POST /inference` | JSON `{prompt or messages, system, max_tokens (512), temperature (0.3), stream (false)}` | `{model: "qwen2.5:1.5b", text, finish_reason (stop or length), tokens, tokens_per_s, timings_s}`. The context is 4096 tokens, prompt and answer together. |

More about the answers:
- `translation.route` is `direct`, `via English` (between two Indian languages), or `none` (same language).
- `speech: null` means no voice was made, for example because there's no voice for the target language. The reason is in `warnings`.
- Errors come as `{detail: {message, stage}}`, where `stage` is `stt`, `translate` or `tts`.
- Codes are the box's own. Konkani is `kok`, which is Samvad's `gom`.

The box sends no CORS headers, so a page can't call it directly. The frontend server relays the calls.

## 2. The relay (`frontend/box-relay.ts`)

A Vite plugin that runs in `npm run dev` and `npm run preview`:

- `/box/interp/<path>` goes to `http://<host>:<port>/<path>`.
  - The address comes from the `X-Box-Host` and `X-Box-Port` headers, which the page fills in from Settings.
  - Without those headers, it uses `LOCAL_INTERPRETER_URL` from `frontend/.env.local` or the environment.
- `/box/stt/*` and `/box/tts/*` go to the same server. They're used by older boxes that serve `/transcribe` and `/tts` instead.
- **Only local addresses.** A typed host must be private, loopback or link-local, so the relay can't be used to fetch other sites.
- **Time limits:** 60 s by default, 180 s for `/inference` and `/translate`, and 4 s for `/health`.
- **No logging.** Audio and text pass straight through.

The relay only exists in the Vite server, and it marks its answers with `X-Samvad-Box-Relay: 1`.

### Direct mode (the deployed HTTPS site)

`frontend/src/features/speech/box/transport.ts` → `boxFetch()`. Every box call goes through it, and it checks once whether the page's server relays `/box`. If not (the Railway site, or a server without the relay), the browser calls the box itself:

- **Request.** `fetch("http://<ip>:<port>/<path>", { targetAddressSpace: "local", mode: "cors", credentials: "omit" })`, with no custom headers. JSON calls send only `Content-Type`.
- **IP address only.** The address must be an IP. From an HTTPS page, Chrome exempts only IP literals from mixed-content blocking, so a typed host name is refused with a clear message.
- **The user must click Allow** on Chrome's "connect to any device on your local network" prompt (Local Network Access, Chrome 142+). If it was blocked, re-enable it under padlock icon → Local network. A failed call says so.
- **Busy box.** A 503 with `Retry-After` of 10 s or less is retried once after the wait. The gateway exposes `Retry-After` to the page.
- **On the gateway:** CORS for the site's origin (default `*`, or `CORS_ORIGINS=https://samvad-production-6a445ae6.up.railway.app`), and CORS headers on error answers too.
- **Not covered.** Firefox and Safari don't support this. There the box needs HTTPS with a certificate the PC trusts.
- **Service worker.** It never handles these requests (they're cross-origin and match no Workbox route), so they come from the page, as Local Network Access requires.

## 3. When the box is used

`frontend/src/features/speech/box/connectivity.ts`:

- `internetOnline()` is a no-cors probe of `https://api.sarvam.ai/`.
- `backendOnline()` probes `/api/health`.
- `boxActive()` is true in these cases:
  - Settings mode is **Always**.
  - Mode is **Automatic** and either the internet or the backend is down.
  - **Online only** never uses the box.
- The live session picks box or online when it connects. Other settings, such as host, port, voice and decoder, are read again on every request.

## 4. The offline interpreter, step by step

1. **Recording** (`box/live.ts`, `startBoxLive`). The microphone is cut into fixed 5-second chunks (`ChunkRecorder`, `CHUNK_S = 5`). A chunk with no speech in it is dropped.
2. **Language.** The box can't detect the language, so chunks alternate between the two people's languages, doctor first. Each turn is flagged for the doctor to check. English can't be heard offline; the box has no English speech recognition.
3. **One call per chunk.** Each chunk goes to `POST /interpreter` with `tgt_lang` set to the other person's language (`boxInterpret` in `box/client.ts`). If it fails, that chunk falls back to `/transcribe`, or is dropped on the gateway, which has no `/transcribe`.
4. **Caching.** The answer is cached for 5 minutes in `box/client.ts`:
   - `boxTranslation(text, src, tgt)` returns the box's translation. For a turn that ran over several chunks, it returns the translated parts joined.
   - `boxSpeech(text, lang)` returns the WAV the box already made.
   - `markUntranslated` / `boxUntranslated` record text the box heard but couldn't translate.
5. **The usual translate step.** The interpreter (`use-interpreter.ts`) then runs its normal translate and speak steps:
   - `interpret()` in `interpreter-api.ts` checks the cache first.
   - Next it tries the box's `/text-translate`.
   - If both fail, it throws `TRANSLATION_UNAVAILABLE`, and the chat shows **"Translation not available"** with Retry.
   - `speak()` in `lib/api.ts` uses the cached WAV first. Otherwise it calls `boxSpeak`, which uses `/tts` or, on the gateway, `/text-translate` with the same language.
   - The box's voices fail on text with no letters of their script, so `voiceFor` sends English words and numbers to the English voice.
6. **Logs.** The console shows each chunk under `[samvad-box]`, with timings, route and warnings.

Settings → Offline mode → **Try it** runs the same path with a From → To pair, and shows "You said" and then the translation.

## 5. Offline report and prescription drafts

`frontend/src/features/speech/box/inference.ts` and `features/interpreter/offline-drafts.tsx`:

- **Where.** "Draft report" and "Draft prescription" appear on the interpreter page when `boxActive()` is true and the conversation has turns.
- **Input.** `conversationText()` turns the conversation into `Doctor: …` / `Patient: …` lines. It uses the English translation where there is one, and otherwise the original with its translation. Only the latest 4,500 characters are kept, to fit the 4096-token context.
- **Prompts.** Two short, literal prompts sized for a 1.5B model, at `temperature 0.1`:
  - **Report** (`REPORT_SYSTEM`, `reportPrompt`): only facts stated, never invent, "Not recorded" for gaps, no markdown. Nine fixed headings, each with a one-line hint: Chief complaint, History of present illness, Medical history, Allergies, Current medications, Examination, Assessment, Plan and advice, Follow-up. `max_tokens 800`.
  - **Prescription** (`PRESCRIPTION_SYSTEM`, `prescriptionPrompt`): one line per medicine, `name | dose | how often | for how long | instructions`, then `Advice:` and `Follow-up:`. Anything the doctor didn't say is written as "not said". `max_tokens 500`.
- **Output.** The answer's markdown (`**`, `#`) is stripped. If `finish_reason` is `length`, the draft says it was cut short.
- **Translate.** Defaults to the patient's language and calls `translateDraft()` on `POST /translate`:
  - The draft goes line by line, as an array, so headings, bullets and blank lines stay in place.
  - Prescription cells are translated separately, because the translator turns `|` into `।`.
- **Editing and saving.** Both texts are editable. Copy and Download (.txt) include the English with the translation under it. **Nothing is saved**, because saving needs the backend and Supabase.
- **Quality, tested with a sample consultation:**
  - Speed: the report took about 7 s and the prescription about 2 s.
  - Mistakes seen: it once wrote "qid" for three times a day, sometimes leaves out advice, and can put an allergy under medical history.
  - The dialog tells the doctor to check every line.

## 6. Settings → Offline mode

Saved in `localStorage` (`samvad.offlineSettings`) by `features/settings/offline-settings.ts`:

| Setting | Default |
|---|---|
| Mode | `auto` (`auto`, `cloud` or `local`) |
| Box address | none |
| Port (`interpreterPort`) | `8010` |
| Offline voice | female (female or male) |
| Decoder | ctc (ctc or rnnt) |

Test connection reads `/health`: internet, recognition, voice, and the voices loaded now (`speech-status.ts`, `boxPartOk`, `boxVoices`).

## 7. What works offline

| Feature | Offline |
|---|---|
| Live speech to text | Yes, for 22 Indian languages, through `/interpreter`. No English. |
| Translation | Yes, through the box's IndicTrans2 (`/interpreter`, `/text-translate`, `/translate`). If it fails: "Translation not available". |
| Voice | The voices loaded on the box (en hi mr kn ta te ml gu bn). Other languages are shown as text, never spoken in a stand-in voice. |
| Report and prescription | Drafts only, through `/inference` and `/translate`. Not saved. |
| Sign-in, patients, saved reports, sessions | Need the backend and Supabase. Main's PWA work (`feature/pwa-offline-sync`) queues patients and interpreter sessions offline and syncs them later. |

## 8. The backend fallback (first iteration, still in place)

When the backend runs on the clinic's network but the internet is down, the backend can use the box itself. This uses the older split box (separate STT and TTS ports, `LOCAL_STT_URL` / `LOCAL_TTS_URL`). The pieces:

- `core/connectivity.py`: probes the cloud.
- `core/local_speech.py`: the box client.
- `services/local_stream.py`: the live stream on the box.
- `services/interpreter_service.py`: offline translation fails fast with a 503.
- `core/security.py`: accepts tokens Supabase confirmed earlier until they expire.
- Tests: `tests/test_offline_mode.py`.

The browser path above doesn't depend on any of this.

## 9. Running it

```bash
# frontend/.env.local (optional; Settings → Offline mode can set the address instead)
LOCAL_INTERPRETER_URL=http://192.168.0.4:8010

cd frontend && npm install && npm run dev   # or: npm run build && npm run preview
```

Open the app from the machine running Vite (or another device on the LAN pointing at it). Set
Settings → Offline mode → address `192.168.0.4`, port `8010`, then use Test connection and Try it.

## 10. Open items

- **Direct mode untested.** Direct mode for the deployed site (section 2) hasn't been tested yet against the gateway with its CORS changes.
- **Changing box address.** The box's IP has changed three times (192.168.1.39, 192.168.0.4, 10.82.153.101). Reserve it in the router's DHCP.
- **Mode switching.** A session already listening keeps its path (box or online) until it reconnects.
- **Gateway without `/transcribe`.** "You said" is missing for a chunk whose `/interpreter` call failed.
- **Unsaved drafts.** Offline drafts could be queued in main's offline outbox and saved to the report and prescription when the backend is back.
- **Not tested live.** The microphone flows haven't been tested end to end with a real voice. The API calls were tested from Chrome with generated speech and sample conversations.
