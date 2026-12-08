<div align="center">

<img src="frontend/public/favicon.svg" width="72" height="72" alt="Samvad logo">

# Samvad

### Voice-First Medical Interpreter for Indian Clinics

**A doctor and a patient who speak different Indian languages complete a consultation together,
by voice, even when the patient has low literacy.**

Samvad interprets live between a doctor and a patient in any pair of Indian languages, registers
patients by voice in their own language, keeps a prioritized patient work queue, books
consultations, drafts reports and prescriptions in the patient's language, and gives the doctor a
voice assistant that can use the whole app.

**Powered by [Wispr Flow](https://wisprflow.ai).** The doctor's recorded consultations, meetings and
notes in Wispr Flow feed straight into Samvad's consultation reports and its assistant.

[![Powered by Wispr Flow](https://img.shields.io/badge/Powered%20by-Wispr%20Flow-111111?style=for-the-badge)](https://wisprflow.ai)
![Status](https://img.shields.io/badge/Status-Prototype-f59e0b?style=for-the-badge)
![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.12-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Auth%20%2B%20DB-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)
![Sarvam](https://img.shields.io/badge/Speech-Sarvam%20AI-ff6b35?style=for-the-badge)
![Claude](https://img.shields.io/badge/AI-Claude%20on%20Bedrock-d97757?style=for-the-badge)
![Languages](https://img.shields.io/badge/Languages-22%20Indian%20%2B%20English-0f9d58?style=for-the-badge)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue?style=for-the-badge)](LICENSE)

</div>

---

## For judges

**Fastest: use the live app** (nothing to install):
**https://samvad-production-6a445ae6.up.railway.app**

**Or run it locally in 3 steps.** You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) running.

```bash
git clone https://github.com/vanguard-hack/Samvad.git
cd Samvad
docker compose up --build
```

Open **http://localhost:3000** and create an account (enter your email, then the code we email you).
Patient records are for clinic staff only, so a new account sees **Waiting for access** until the
team adds it to the staff list: send us the email you signed up with.

- **`.env` is not required.** Start it as is: no file to create, no keys to fill in.
- **AI requests go to the deployed app.** Speech, translation, the assistant, report drafting and
  booking are sent from your local copy to **https://samvad-production-6a445ae6.up.railway.app**,
  which holds the API keys. So they work exactly as on the live app.
- The first build takes a few minutes.
- Use Chrome or Edge, and allow the microphone when asked.

<details>
<summary>Optional: run with your own API keys instead</summary>

Copy `.env.example` to `.env`, set `API_UPSTREAM=http://127.0.0.1:8000` and the keys you have, then
run `docker compose up --build` again. Features without a key show "not configured".

</details>

---

## Powered by Wispr Flow

Doctors talk all day: to patients, to colleagues, into their own notes. **Wispr Flow** holds those
conversations, and Samvad turns them into clinical work.

| Where | What Wispr Flow does in Samvad |
| --- | --- |
| **Consultation reports** | Samvad finds the consultation's video call in Wispr Flow, reads its whole transcript and drafts the report from what was actually said. The report names its sources, such as "meeting transcript". |
| **Assistant** | Ask *"What did we discuss with Mr. Rao last week?"* The assistant searches your Wispr Flow meetings and notes, recaps summaries and quotes transcript highlights, next to the schedule and patient records. |
| **Dictation anywhere** | Wispr Flow's dictation types straight into any Samvad text box: notes, prescriptions and report sections. |

**How it connects**

- Samvad talks to the Wispr Flow MCP server (`api.wisprflow.ai/connect/mcp`) with OAuth sign-in. No API key.
- **Read-only.** Samvad never changes your Wispr Flow data: any tool that writes is left out.
- Claude calls the Wispr Flow tools in parallel, so an answer drawing on several meetings comes back fast.
- Without a Wispr Flow connection Samvad still works; the assistant answers from the schedule and
  patient records alone.

Setup details: [backend/README.md](backend/README.md#samvad-agent-wispr-flow-mcp).

---

> **Prototype.** Speech, interpretation, the assistant, appointments, reports and prescriptions are
> connected and working, but Samvad has not been clinically validated. Patient audio and text are
> processed by Sarvam AI and by Claude on Amazon Bedrock (EU). Review data-protection requirements
> (India's DPDP Act) before using it with real patients.

## Table of Contents

1. [Powered by Wispr Flow](#powered-by-wispr-flow)
2. [Features](#features)
3. [Safety Principles](#safety-principles)
4. [How It Works](#how-it-works)
5. [Tech Stack](#tech-stack)
6. [Project Structure](#project-structure)
7. [Getting Started](#getting-started)
8. [Deployment](#deployment)
9. [Team](#team)
10. [Credits](#credits)
11. [License](#license)

---

## Features

| Area | What it does |
| --- | --- |
| **Live interpreter** | The doctor and the patient each pick a language: any pair of 22 Indian languages, English and Bhojpuri. Samvad listens to both, tells who spoke from the language, translates each sentence with Claude and says it aloud in the listener's language. The conversation shows as a chat, with each person's own words above the translation. Samvad waits for a short pause (about 2 seconds, adjustable) so it never cuts in mid-thought. A listener whose language has no Sarvam voice gets the text only. |
| **Patient work queue** | The home page. Tabs for Needs action, In progress, Waiting and Completed; search; filters for priority and clinic; sort by urgency, due time or last event. Shows reason, risk, last event and due or overdue time. Patients are shared by the whole clinic. |
| **Queue editing** | Per-row menu to change status or priority, or edit reason, clinic and due time. The doctor sets risk; Samvad never does it automatically. |
| **New patient by voice** | Pick the patient's language, then press **Ctrl+Space**: Samvad asks every question aloud in that language (name, age, sex, phone, allergies, conditions, medicines, consent). Claude reads each answer and corrects speech-recognition slips (e.g. "Doro 650" becomes Dolo 650) before filling the field. An answer is read back only when Claude isn't sure. The patient's exact words are kept beside the answers. |
| **Patient record** | Every detail from the form, the queue fields, the patient's own words, the full voice-intake recording with playback, and the reports from earlier consultations. |
| **Consultations** | An event calendar (Month, Week, Day, Agenda) of the doctor's appointments, kept on Google Calendar and mirrored in Supabase. Booking picks a slot, a patient and a free doctor, and creates a Google Meet call. Each appointment opens its details, report and prescription. |
| **Consultation reports** | Samvad drafts the report from the consultation's **Wispr Flow** meeting transcript, the appointment, the patient record and earlier visits. The doctor edits, approves, then freezes it as final, and can attach lab reports and scans. For patients registered in Hindi, Kannada or Tamil the report is bilingual. Download as PDF. |
| **Prescriptions** | Written by the doctor, never by AI. For Hindi, Kannada or Tamil patients only the doctor's free text is translated; medicine names and doses are never translated, and a translation that changes a number is refused. Approving locks it. Download as PDF. |
| **Voice assistant** | **Ctrl+Space** on any page opens a draggable voice orb. Ask in any Indian language to open a patient, filter the queue, look up or update details, register a new patient, or find an appointment. The reply is spoken back. |
| **Assistant chat** | Ask about the schedule, patients and your **Wispr Flow** meetings and notes in plain words; answers come with appointment cards and follow-up suggestions. Chats are saved in a collapsible history panel. On this page Ctrl+Space dictates into the prompt bar. |
| **Conversations** | Every voice-assistant session (from Ctrl+Space until you close it) and every voice registration, shown as a chat. |
| **Settings** | The doctor's language for the interpreter, the pause before Samvad speaks (presets or a custom 1–10 seconds), Samvad's voice (with a sample), speaking speed, volume, and a noisy-room mode for the microphone. Saved on each device. |
| **Doctor sign-in** | Supabase Auth: email and password (with a strength meter), Google sign-in, or an 8-digit email code. Password reset and a Profile page. Only doctors have accounts. |
| **Languages** | Speech-to-text covers 22 scheduled languages plus English (Bhojpuri is heard as Hindi); text-to-speech covers 11. Right-to-left scripts are supported. The doctor interface is in English, with Hindi, Kannada and Tamil translations. |
| **Themes** | Light (default) and dark. Content loads behind skeleton placeholders. |

---

## Safety Principles

1. **A human finishes the record.** The doctor reviews and presses **Add patient** or **Save**,
   approves reports and prescriptions, and freezes reports.
   *Exception, by the product owner's decision:* the voice assistant may save on its own. Every
   such save is marked "Saved by voice assistant" and announced aloud.
2. **No guessing.** Answers Samvad can't understand are asked again (up to 3 times), then left for the doctor.
3. **Consent.** A patient who declines recording is never stored: they exist only in that browser tab, and their audio is discarded.
4. **Doctor-only clinical decisions.** Samvad never diagnoses, prescribes or sets risk. Prescriptions come only from the doctor; AI only translates their free text.
5. **Read-backs when unsure.** During voice registration an answer is read back only when Claude isn't confident about it (the product owner chose speed over always confirming). Without Claude, numbers, allergies, medicines and yes/no answers are always read back.
6. **Verbatim.** The patient's words are stored as spoken, including code-mixed English, beside the translation.

The interpreter translates what was said and never answers or follows it. Numbers are written as
digits and also spelled out for speech, so doses are spoken correctly. Translations from Sarvam's
fallback translator are marked for checking.

Supabase row-level security and storage policies limit each user to their own appointments,
reports, prescriptions and recordings. Patients are shared by the clinic, but only the user who
registered a patient can delete them. The service worker never caches API responses or audio.

---

## How It Works

```
Browser (React PWA)
  │  Supabase Auth session ──► Supabase: patients, appointments, doctors, reports,
  │                            prescriptions, chat history (RLS) + private storage buckets
  │
  └─ /api/* ──► FastAPI backend (same origin, behind Caddy)
                 ├─ Sarvam AI: speech-to-text (saaras:v4, live WebSocket + short clips),
                 │             text-to-speech (bulbul:v3), translation (sarvam-translate:v1)
                 ├─ Interpreter: Claude translates each turn; Sarvam speaks it
                 ├─ Voice intake: questions in the patient's language, answer parsing
                 ├─ Voice assistant: Claude with tools
                 │    - data tools run against Supabase with the doctor's own token
                 │    - page tools (open a page, filter the queue, start a registration)
                 │      are returned to the browser to carry out
                 ├─ Assistant chat and report drafting: Claude with Samvad's data tools
                 │    and the read-only Wispr Flow MCP tools (meetings and notes)
                 ├─ Appointments: Google Calendar events with Google Meet links
                 └─ Reports and prescriptions: drafts, translation, approval, PDF
```

The backend holds every API key. The browser only ever sends the doctor's Supabase session token,
which the backend checks on each request.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, PWA (vite-plugin-pwa) |
| **UI** | shadcn/ui (Base UI), TanStack Table v9, Motion, orb-ui |
| **Backend** | FastAPI (Python 3.12), uvicorn, httpx |
| **Auth and data** | Supabase Auth, Postgres with row-level security, Storage |
| **Speech** | Sarvam AI (`sarvamai` SDK): saaras:v4, bulbul:v3, sarvam-translate:v1 |
| **AI** | Claude Sonnet 4.6 on Amazon Bedrock (`anthropic[bedrock]`) |
| **Meetings, transcripts and notes** | **Wispr Flow**, through its MCP server (read-only, OAuth sign-in) |
| **Calendar** | Google Calendar API with Google Meet |
| **Localisation** | react-i18next, Noto Sans fonts per script |
| **Deployment** | Docker (Caddy + uvicorn in one image) on Railway, GitHub Actions CI |

---

## Project Structure

```
frontend/src/
├── pages/              Patients queue, patient record, interpreter, conversations, consultations,
│                       assistant, settings, profile, sign-in, reset password
├── features/
│   ├── interpreter/    Live interpreter session, speaker detection, chat, language picker, orb
│   ├── patients/       Queue columns, New patient dialog, voice intake, Supabase data layer
│   ├── consultations/  Event calendar, appointment details, booking
│   ├── reports/        Consultation reports and patient report history
│   ├── prescriptions/  Prescription editor and preview
│   ├── assistant/      Ctrl+Space voice assistant, assistant chat and its history
│   ├── settings/       Voice and interpreter settings (saved per device)
│   └── speech/         Live transcription, 16 kHz capture, playback
├── components/         shadcn/ui, layout (sidebar, top bar), loading skeletons, vendored components
├── auth/               Supabase session, password rules, route guards
└── i18n/               Languages and translations (en, hi, kn, ta)

backend/app/
├── main.py             FastAPI app, CORS, mounts the API router
├── api/endpoints/      health, stt (+ WebSocket stream), tts, translate, interpreter, intake,
│                       assistant, samvad_agent, appointments, reports, prescriptions
├── core/               Settings, Supabase token check, Sarvam and Bedrock clients, Wispr Flow
│                       sign-in, Google Calendar, language codes
├── schemas/            Pydantic request and response models
├── services/           Speech, live stream relay, interpreter, voice intake, assistants and their
│                       tools, appointments, reports, prescriptions, PDFs; prompts/ holds the
│                       Claude system prompts
└── repositories/       Supabase REST as the signed-in user (RLS)

supabase/migrations/    Database schema, storage buckets and policies
deploy/                 Caddyfile and container start script
Dockerfile              One image: built frontend + API
```

More backend detail (Wispr Flow and Google Calendar setup) is in [backend/README.md](backend/README.md).

---

## Getting Started

**Docker:** see [For judges](#for-judges) at the top.
To develop with hot reload instead, follow the steps below.

### 1. Database

Apply the files in `supabase/migrations/` in order (Supabase SQL Editor, or `supabase db push`).
They create the tables (patients, appointments, doctors, reports, prescriptions, chat history) with
row-level security, and the private `patient-audio` and `report-files` buckets.

In Supabase Auth, enable email sign-in and Google if you want it, and add `{{ .Token }}` to the
Magic Link, Confirm signup and Reset password email templates.

### 2. Backend

```bash
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt      # macOS/Linux: .venv/bin/pip
cp .env.example .env                                    # then fill it in (see below)
.venv/Scripts/python -m uvicorn app.main:app --port 8000 --reload
```

`backend/.env` (git-ignored; never commit real keys):

| Variable | What it is |
| --- | --- |
| `SARVAM_API_KEY` | Sarvam AI key (set the Sarvam workspace data retention to 0 days) |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | The same public values the frontend uses |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | AWS key allowed to call Bedrock |
| `AWS_REGION` | Bedrock region, e.g. `eu-west-3` |
| `BEDROCK_MODEL_ID` | e.g. `eu.anthropic.claude-sonnet-4-6`. Must support adaptive thinking (the assistant and voice orb use it), so not Haiku |
| `INTERPRETER_MODEL_ID` | Optional: a faster model for the live interpreter only, e.g. `in.anthropic.claude-haiku-4-5-20251001-v1:0`. Empty: uses `BEDROCK_MODEL_ID` |
| `INTERPRETER_AWS_REGION` | Optional: region for `INTERPRETER_MODEL_ID` when it differs from `AWS_REGION` (an `in.` profile only works from an Indian region such as `ap-south-1`). Empty: uses `AWS_REGION` |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN` | Google sign-in for booking consultations (Meet links, invites); see `backend/README.md` |
| `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_TIMEZONE` | Optional: which calendar (default `primary`) and its time zone (default `Asia/Kolkata`) |
| `WISPR_OAUTH_JSON`, `WISPR_TOKEN_FILE` | Wispr Flow sign-in for meeting notes; see `backend/README.md` |
| `ADMIN_EMAILS` | Comma-separated operator emails allowed to manage the shared Wispr Flow sign-in (`/api/samvad-agent/auth/*`). Unset: nobody can |
| `PUBLIC_BASE_URL` | The app's public address, for the Wispr Flow sign-in callback |
| `SARVAM_TTS_SPEAKER` | Optional: default voice (`ishita`); doctors can pick another in Settings |

Check it at http://localhost:8000/api/health (`"speech": true` means Sarvam is configured).
Run the tests with `.venv/Scripts/python -m pytest -q`.

### 3. Frontend

```bash
cd frontend
npm install
```

`frontend/.env.local` (git-ignored; public values only, never API keys):

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server at http://localhost:5173 (forwards `/api` to the backend on port 8000) |
| `npm run build` | Type-check and production build |
| `npm run preview` | Serve the production build (needed to test the PWA) |
| `npm run lint` | Lint with oxlint |

The microphone only works on `localhost` or `https`. Samvad mutes the microphone while it speaks so
it doesn't hear itself; a quiet room or the noisy-room setting helps the interpreter.

---

## Deployment

Railway builds the root `Dockerfile` on every push to `main`. The image serves the built frontend
with Caddy and runs the API on an internal port; Caddy forwards `/api/*` to it.

Railway service variables:

- **Build time:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
- **Run time:** `SARVAM_API_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `BEDROCK_MODEL_ID`
  (optional: `INTERPRETER_MODEL_ID`, `INTERPRETER_AWS_REGION`), `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`
  (optional: `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_TIMEZONE`), `WISPR_OAUTH_JSON`, `WISPR_TOKEN_FILE`,
  `PUBLIC_BASE_URL`, `ADMIN_EMAILS`

Who can use the app: only accounts on the clinic staff list (`public.clinic_staff`, created by
`supabase/migrations/20261205090000_security_hardening.sql`). Anyone can create an account, but it
sees "Waiting for access" and the API answers 403 until an operator adds it in the Supabase SQL editor:

```sql
insert into public.clinic_staff (user_id)
select id from auth.users where email in ('doctor@example.com')
on conflict do nothing;
```

GitHub Actions runs the frontend lint and build, the backend tests, then builds the Docker image
and checks that the site and `/api/health` respond.

---

## Team

| Contributor | Role | GitHub |
| --- | --- | --- |
| **Deepu John** | Team Leader | [@deeppss](https://github.com/deeppss) |
| **Aditya Namjoshi** | Contributor | [@gittcoder](https://github.com/gittcoder) |
| **Riddhishwar S** | Contributor | [@Senthil-Riddhish](https://github.com/Senthil-Riddhish) |

---

## Credits

**[Wispr Flow](https://wisprflow.ai)**, this hackathon's sponsor, powers Samvad's meeting intelligence:
every consultation report and every assistant answer about a meeting starts from Wispr Flow.

Third-party UI components included in the source:

- [beui](https://beui.dev): voice orb and voice note
- [orb-ui](https://orb-ui.com) (MIT): voice orb states and recording bars
- [uiarc](https://uiarc.dev): user menu and theme switch
- [ReUI](https://reui.io): password strength input
- [voice-glow](https://libraries.dev/voice) (MIT): phone audio glow
- [shadcn/ui](https://ui.shadcn.com) (MIT)

Speech by [Sarvam AI](https://www.sarvam.ai). AI by [Claude](https://www.anthropic.com/claude) on
Amazon Bedrock. Meetings, transcripts and notes by [Wispr Flow](https://wisprflow.ai). Calendar by Google Calendar.

---

## License

[Apache 2.0](LICENSE)
