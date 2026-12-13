<div align="center">

<img src="frontend/public/favicon.svg" width="72" height="72" alt="Samvad logo">

# Samvad

### Voice-First Medical Interpreter for Indian Clinics

**A doctor and a patient who speak different Indian languages complete a consultation together,
by voice, even when the patient has low literacy.**

Samvad interprets live between a doctor and a patient in any pair of Indian languages, registers
patients by voice in their own language, keeps a prioritized patient work queue, books
consultations, drafts reports and prescriptions in the patient's language, and gives the doctor a
voice assistant that can use the whole app. For a Deaf patient, an on-screen avatar signs the
doctor's words in Indian Sign Language, and an automated phone agent can call patients in their
own language to offer appointment times or read back their prescription.

**Powered by [Wispr Flow](https://wisprflow.ai).** The doctor's recorded consultations, meetings and
notes in Wispr Flow feed straight into Samvad's consultation reports and its assistant.

[![Powered by Wispr Flow](https://img.shields.io/badge/Powered%20by-Wispr%20Flow-111111?style=for-the-badge)](https://wisprflow.ai)
![Status](https://img.shields.io/badge/Status-Prototype-f59e0b?style=for-the-badge)
![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.12-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Auth%20%2B%20DB-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)
![Sarvam](https://img.shields.io/badge/Speech-Sarvam%20AI-ff6b35?style=for-the-badge)
![Vyora](https://img.shields.io/badge/Phone%20calls-Vyora.ai-6d28d9?style=for-the-badge)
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

## Table of Contents

1. [Overview](#overview)
2. [Key Features](#key-features)
3. [Architecture](#architecture)
4. [Tech Stack](#tech-stack)
5. [Cloud and Third-Party Services Used](#cloud-and-third-party-services-used)
6. [Project Structure](#project-structure)
7. [Datasets](#datasets)
8. [AI Models](#ai-models)
9. [REST API Reference](#rest-api-reference)
10. [Prerequisites](#prerequisites)
11. [Setup & Installation](#setup--installation)
12. [Running Locally](#running-locally)
13. [Build & Deploy](#build--deploy)
14. [Testing](#testing)
15. [Documentation](#documentation)
16. [Roles & Access](#roles--access)
17. [Security & Compliance](#security--compliance)
18. [Team](#team)
19. [Copyright & Licence](#copyright--licence)

---

## Overview

### The problem

Language access is a clinical problem in India:

| | |
| --- | --- |
| **186,000+** | Ayushman Arogya Mandirs (public primary care centres), with more than 5.4 billion recorded visits |
| **69%** | of Indians live in rural areas; many patients are elderly or have low literacy |
| **66%** | of surveyed clinicians report information lost in translation in Indian emergency departments |

<sub>Sources: PIB factsheet, August 2026 · Census of India 2011 · International Journal of Emergency Medicine, 2021</sub>

Patients can't describe symptoms in their own words, doctors lose time to paperwork, and records
end up in a language the patient can't read.

### What Samvad does

Samvad (Sanskrit for *dialogue*) is a voice-first medical interpreter and clinical workspace. It
follows a patient through the whole visit:

```mermaid
flowchart LR
    R["Register<br/>by voice, in the<br/>patient's language"] --> Q["Queue<br/>doctor sets<br/>priority"]
    Q --> C["Consult<br/>live interpreter,<br/>ISL avatar and camera"]
    C --> D["Document<br/>AI-drafted report<br/>the doctor approves"]
    D --> P["Prescribe<br/>bilingual, numbers<br/>never translated"]
    P --> F["Follow up<br/>phone agent in<br/>7 languages"]
```

What sets it apart:

1. **Any language, entirely by voice.** 22 Indian languages plus English, in both directions; patients with low literacy register and consult by voice alone.
2. **Hands-free.** One shortcut (**Ctrl+Space**) opens a voice assistant that can use the whole app.
3. **Deaf patients, both ways.** An avatar signs the doctor's words in Indian Sign Language, and the patient's camera turns their signs back into text.
4. **Reports from the real conversation.** Wispr Flow consultation transcripts become a bilingual report the doctor edits, approves and freezes.
5. **Keeps working offline.** Speech, translation and drafts move to an on-site speech box (an NVIDIA Jetson) the moment the internet drops; changes sync when it returns.
6. **Books appointments by phone.** An AI voice agent calls patients in their language and records their choice for staff to confirm.

About **₹38 (US$0.40) of AI usage per complete consultation**: registration, a 10-minute interpreted
consultation, summary, report and prescription (Sarvam AI ₹12.48 + Claude ₹25.34; prices before GST, ₹95 = US$1).

> **Prototype.** Speech, interpretation, the assistant, appointments, reports and prescriptions are
> connected and working, but Samvad has not been clinically validated. Patient audio and text are
> processed by Sarvam AI and by Claude on Amazon Bedrock (EU); phone calls are placed and recorded
> by Vyora.ai. The phone-call wording in languages other than English, and the sign-language
> avatar's signs, have not yet been checked by native speakers or an ISL signer. Review
> data-protection requirements (India's DPDP Act) before using it with real patients.

---

## Key Features

| Area | What it does |
| --- | --- |
| **Live interpreter** | The doctor and the patient each pick a language: any pair of 22 Indian languages, English and Bhojpuri. Samvad listens to both, tells who spoke from the language, translates each sentence with Claude and says it aloud in the listener's language. The conversation shows as a chat, with each person's own words above the translation. Samvad waits for a short pause (about 2 seconds, adjustable) so it never cuts in mid-thought. A listener whose language has no Sarvam voice gets the text only. Each session is saved under the patient with a summary and the medicines mentioned, and can be exported as a PDF. |
| **Deaf patient mode** | One switch in the interpreter opens three columns (conversation, sign avatar, patient camera) and a **Doctor / Patient** switch. *Doctor:* Samvad listens only to the doctor, and a 3D avatar signs each sentence in Indian Sign Language: the ISLRTC alphabet and digits 0–9, plus 262 word signs from the INCLUDE dataset. A word with no sign is fingerspelled; numbers are signed digit by digit. *Patient:* the microphone pauses, the camera turns on, and Samvad's ISL recognition service reads the patient's signs (263 words, letters A–Z, digits 0–9) into their chat bubble as they sign. |
| **Offline mode** | When the internet drops, speech moves to the clinic's own speech box on the local network: AI4Bharat IndicConformer hears 22 Indian languages, Indic-TTS speaks 9, the box translates between them, and a small on-box model (Qwen2.5 1.5B) drafts the session summary, report and prescription for the doctor to check. A badge shows when the box is in use. Back online, everything switches to Sarvam and Claude again. |
| **Offline sync** | New patients and interpreter sessions made offline are queued on the device (IndexedDB). When Samvad is back online they are sent to Supabase, oldest first, behind a full-screen overlay; each item is deleted from the device only after the server confirms it. Sessions saved offline keep the box's summary, which Claude then rewrites. |
| **Noise suppression** | Online, the microphone audio is cleaned by a DeepFilterNet3 service before it reaches Sarvam's speech recognition, for both live speech and recorded clips. If the service is slow or down, the raw audio is used and the app never treats that as being offline. |
| **Patient work queue** | The home page. Tabs for Needs action, In progress, Waiting and Completed; search; filters for priority and clinic; sort by urgency, appointment or last event. Shows reason, risk, last event and the next appointment. Patients are shared by the whole clinic. |
| **Queue editing** | Per-row menu to change status or priority, or edit reason and clinic. The doctor sets risk; Samvad never does it automatically. |
| **New patient by voice** | Pick the patient's language (English unless you choose another), then press **Ctrl+Space**: Samvad asks every question aloud in that language (name, age, sex, phone, allergies, conditions, medicines, consent). Claude reads each answer and corrects speech-recognition slips (e.g. "Doro 650" becomes Dolo 650) before filling the field. An answer is read back only when Claude isn't sure. The patient's exact words are kept beside the answers. |
| **Patient record** | Every detail from the form, the queue fields, the patient's own words, the full voice-intake recording with playback, interpreter sessions, reports from earlier consultations, and a **Call history** tab. Any staff member can delete a patient together with everything about them (appointments, reports, prescriptions, files, calls and recordings), after confirming. |
| **Phone calls** | **Call patient** on the patient page has Samvad's phone agent (Vyora.ai) ring the patient in their language: English, Hindi, Tamil, Kannada, Marathi, Telugu or Malayalam. A **booking call** offers free slots with the patient's doctor from the calendar, and the staff confirm the patient's choice afterwards (with an optional SMS through Fast2SMS); a **prescription read-back** reads the approved prescription aloud (English only) after checking the patient's age. The patient agrees to each kind of call the first time. Daily medicine reminders and follow-up visit reminders run on a schedule. |
| **Consultations** | An event calendar (Month, Week, Day, Agenda) of the doctor's appointments, kept on Google Calendar and mirrored in Supabase. Booking picks a slot, a patient and a free doctor, and creates a Google Meet call. |
| **Consultation reports** | Samvad drafts the report from the consultation's **Wispr Flow** meeting transcript, the appointment, the patient record and earlier visits. The doctor edits, approves, then freezes it as final, and can attach lab reports and scans. For patients registered in Hindi, Kannada or Tamil the report is bilingual. Download as PDF. |
| **Prescriptions** | Written by the doctor, never by AI. For Hindi, Kannada or Tamil patients only the doctor's free text is translated; medicine names and doses are never translated, and a translation that changes a number is refused. Approving locks it. Download as PDF. |
| **Voice assistant** | **Ctrl+Space** on any page opens a draggable voice orb. Ask in any Indian language to open a patient, filter the queue, look up or update details, register a new patient, or find an appointment. The reply is spoken back. |
| **Assistant chat** | Ask about the schedule, patients and your **Wispr Flow** meetings and notes in plain words; answers come with appointment cards and follow-up suggestions. Chats are saved in a collapsible history panel. |
| **Conversations** | Every voice-assistant session and every voice registration, shown as a chat. Each can be exported as a PDF transcript or deleted. |
| **Phones and PWA** | Every page works on a phone (bottom tab bar with the voice button in the middle). Samvad installs as a Progressive Web App. |
| **Settings** | The doctor's interpreter language, the pause before Samvad speaks (1–10 s), Samvad's voice, speed and volume, a noisy-room mode, and **Offline mode** (when to use the speech box, its address, offline voice, fast or accurate recognition, and a connection test). Saved on each device. |
| **Sign-in** | Supabase Auth: email and password (with a strength meter), Google sign-in, or an 8-digit email code. Password reset and a Profile page. Signed-out visitors see a landing page about Samvad. |
| **Languages** | Speech-to-text covers 22 scheduled languages plus English (Bhojpuri is heard as Hindi); text-to-speech covers 11 online. Right-to-left scripts are supported. The interface is in English, Hindi, Kannada and Tamil. |
| **Themes** | Light (default) and dark, a first-run tour, and skeleton loading states. |

---

## Architecture

Every diagram below is drawn by GitHub from the Mermaid code in this file, so you can zoom and pan it
on the page. Editable copies are in Lucidchart: [architecture](https://lucid.app/lucidchart/be3520a0-60c9-47a4-b079-1d48d86d5aa3/edit),
[workflows](https://lucid.app/lucidchart/2d89cadc-027d-452e-90c9-88fbc6071b55/edit),
[data model](https://lucid.app/lucidchart/6be4c87d-8fe4-4f11-93e7-d5903e926444/edit).

### System overview

```mermaid
flowchart TB
    subgraph Clinic["Clinic (on site)"]
        IDB[("IndexedDB<br/>offline outbox")]
        B["Browser: React 19 PWA<br/>doctor's laptop or phone"]
        Box["Speech box (NVIDIA Jetson)<br/>IndicConformer, Indic-TTS,<br/>Qwen2.5 1.5B"]
    end

    ISL["ISL recognition (AWS EC2)<br/>MediaPipe + SL-GCN"]

    subgraph Railway["Railway: one Docker image"]
        Caddy["Caddy<br/>static site + /api proxy"]
        API["FastAPI backend<br/>holds every API key"]
    end

    subgraph Supa["Supabase"]
        Auth["Supabase Auth"]
        DB[("Postgres + RLS<br/>pg_cron")]
        Store[("Private Storage<br/>audio, report files")]
    end

    subgraph Cloud["External services (called by the API)"]
        Sarvam["Sarvam AI<br/>STT, TTS, translate"]
        Noise["DeepFilterNet3<br/>noise service (EC2)"]
        Bedrock["Claude on<br/>Amazon Bedrock"]
        Wispr["Wispr Flow MCP<br/>(read-only)"]
        GCal["Google Calendar<br/>+ Meet"]
        Vyora["Vyora.ai<br/>phone agent"]
        SMS["Fast2SMS"]
    end

    B <--> IDB
    B -. "/box relay" .-> Box
    B -- "camera frames (WebSocket)" --> ISL
    B -- "HTTPS + Supabase token" --> Caddy -- "/api" --> API
    B -- "sign-in" --> Auth
    B -- "RLS queries" --> DB
    API -- "as the signed-in user" --> DB
    DB -- "pg_cron tick" --> API
    API -- "files" --> Store
    API -. "offline speech" .-> Box
    API --> Sarvam
    API --> Noise
    API --> Bedrock
    API --> Wispr
    API --> GCal
    API -- "calls" --> Vyora
    Vyora -- "signed webhook" --> API
    API --> SMS
```

The browser only ever sends the doctor's Supabase session token; the backend checks it, and the
clinic staff list, on every request, then talks to Supabase *as that user*, so row-level security
applies to the server too. The ISL service and the speech box are separate deployments: neither is
part of the main image.

### Patient journey

```mermaid
flowchart TD
    A(["Patient arrives"]) --> B[["Register by voice<br/>New patient form + voice intake"]]
    B --> C{"Consent given?"}
    C -- "No" --> C2(["Nothing stored"])
    C -- "Yes" --> D["Add patient<br/>Supabase, or device outbox when offline"]
    D --> E["Patient work queue<br/>doctor sets status and priority"]
    E --> F[["Book consultation<br/>Google Calendar + Meet"]]
    F --> G[["Interpreted consultation<br/>live interpreter, online or offline"]]
    G --> G2{"Deaf patient?"}
    G2 -- "Yes" --> G3[["Deaf patient mode<br/>ISL avatar + camera"]]
    G3 --> H
    G2 -- "No" --> H[["Consultation report<br/>AI draft the doctor approves"]]
    H --> I[["Prescription<br/>written by the doctor"]]
    I --> J["Follow-up<br/>phone calls and reminders (Vyora.ai)"]
    J --> K(["Visit complete"])
```

Each double-edged step has its own diagram below.

### Voice intake

```mermaid
flowchart TD
    A(["Pick patient language,<br/>press Ctrl+Space"]) --> B["Ask next question aloud<br/>POST /api/intake/prompt (cached audio)"]
    B --> C["Patient answers<br/>Sarvam speech to text"]
    C --> D["Read the answer<br/>POST /api/intake/parse, Claude fixes slips"]
    D --> E{"Claude confident?"}
    E -- "No" --> F["Read the answer back<br/>to the patient"]
    F --> G
    E -- "Yes" --> G["Fill form field (draft)<br/>patient's own words kept beside it"]
    G --> H{"More questions?"}
    H -- "Yes" --> B
    H -- "No" --> I{"Consent given?"}
    I -- "No" --> J(["Nothing stored<br/>not even on the device"])
    I -- "Yes" --> K["Doctor reviews the draft,<br/>presses Add patient"]
    K --> L{"Online?"}
    L -- "Yes" --> M[("Supabase patients")]
    L -- "No" --> N[("IndexedDB outbox<br/>synced later")]
```

### One interpreted turn (online)

```mermaid
sequenceDiagram
    autonumber
    actor S as Speaker (doctor or patient)
    participant B as Interpreter page (browser)
    participant API as FastAPI /api
    participant NS as Noise service (DeepFilterNet3)
    participant STT as Sarvam STT saaras:v4
    participant LLM as Claude on Bedrock
    participant TR as Sarvam translate (fallback)
    participant TTS as Sarvam TTS bulbul:v3
    participant DB as Supabase
    S->>B: speaks
    B->>API: 16 kHz PCM over WebSocket /api/stt/stream
    alt noise service connects within 2 s
        API->>NS: raw audio
        NS-->>API: cleaned audio
    else slow or down
        Note over API: uses raw audio, never treated as offline
    end
    API->>STT: audio
    STT-->>API: transcript + detected language
    API-->>B: transcript (language tells who spoke)
    B->>API: POST /api/interpreter/translate
    API->>LLM: translate only, never answer
    alt Claude answers
        LLM-->>API: translation (engine = claude)
    else Claude unavailable
        API->>TR: translate
        TR-->>API: translation (engine = sarvam, doctor asked to check)
    end
    API-->>B: translation
    alt Sarvam has a voice for the listener's language
        B->>API: POST /api/tts
        API->>TTS: text
        TTS-->>API: audio
        API-->>B: audio
        B->>S: plays translation aloud
    else no voice
        Note over B: translation shown as text only
    end
    Note over B: original and translation shown side by side
    B->>DB: save session turns + recording (as signed-in staff, RLS)
    B->>API: POST /api/interpreter/sessions/{id}/summary
    API->>LLM: summarise session
    API->>DB: save summary
```

### Online and offline speech

```mermaid
flowchart TD
    A(["Speech request<br/>STT, TTS or translation"]) --> B{"SPEECH_MODE<br/>or Settings"}
    B -- "cloud" --> D
    B -- "local" --> J
    B -- "auto" --> C{"cloud_online()?<br/>HEAD probe to Sarvam,<br/>cached 30 s / 5 s"}
    C -- "Yes" --> D["Noise suppression<br/>DeepFilterNet3 (EC2)"]
    C -- "No" --> J
    D --> E{"Ready within 2 s?"}
    E -- "Yes" --> G["Sarvam AI<br/>saaras:v4, bulbul:v3"]
    E -- "No" --> F["Use raw audio<br/>(not treated as offline)"]
    F --> G
    G --> H{"Connection failed?"}
    H -- "Yes" --> I["Mark offline at once<br/>report_failure()"]
    I --> J["Clinic speech box (Jetson)<br/>IndicConformer, Indic-TTS, Qwen2.5 1.5B"]
    H -- "No" --> M(["Result to the browser"])
    J --> K{"Box hears or speaks<br/>this language?"}
    K -- "Yes" --> M
    K -- "No" --> L["Show as text only<br/>never a stand-in voice"]
    L --> M
```

Offline, the box can't detect the language, so with two people Samvad assumes they take turns
(doctor first) and flags each turn "Check speaker". Languages the box can't hear (English) or speak
(Odia, Punjabi) are shown as text, never in a stand-in voice. Details: [docs/offline-mode.md](docs/offline-mode.md).

### Offline sync

```mermaid
flowchart TD
    A(["Trigger: back online, tab shown,<br/>app opened, item queued, every 15 s"]) --> B{"Sync already running?<br/>(Web Lock)"}
    B -- "Yes" --> W(["Wait for next trigger"])
    B -- "No" --> C["Check internet and<br/>Samvad server are reachable"]
    C --> D{"Reachable and<br/>items waiting?"}
    D -- "No" --> W
    D -- "Yes" --> E["Refresh Supabase session"]
    E --> F{"Session OK?"}
    F -- "No, ask to sign in" --> W
    F -- "Yes" --> G["Show full-screen sync overlay"]
    G --> H["Next item, oldest first<br/>skip records blocked by a refused item"]
    H --> I["Replay item<br/>replayPatient / replaySession"]
    I --> J{"Server answer?"}
    J -- "Confirmed" --> K[("Delete item and its<br/>blobs from IndexedDB")]
    J -- "Refused" --> L["Keep item, mark failed,<br/>block its record<br/>(staff retry or discard)"]
    J -- "Network or sign-in error" --> N(["Overlay ends<br/>synced, failed, paused or sign in"])
    K --> M{"More items?"}
    L --> M
    M -- "Yes" --> H
    M -- "No" --> N
```

After syncing, Claude rewrites the summaries the speech box made offline. Patients who decline
consent are never written to the device.

### Deaf patient mode

```mermaid
flowchart TD
    A(["Interpreter with<br/>Deaf patient switch on"]) --> B{"Doctor / Patient<br/>switch"}
    B -- "Doctor" --> C["Listen to the doctor only<br/>(microphone)"]
    C --> D["Speech to text"]
    D --> E["Translate to English<br/>(skipped if the doctor speaks English)"]
    E --> F["Show the text large<br/>for the patient (never spoken)"]
    F --> G{"Word in the INCLUDE<br/>sign set (262)?"}
    G -- "Yes" --> H["Avatar signs the word<br/>three.js, in the browser"]
    G -- "No" --> I["Fingerspell with ISLRTC letters,<br/>numbers digit by digit"]
    B -- "Patient" --> J["Pause microphone,<br/>turn camera on"]
    J --> K["Send 640x480 JPEG, one frame in flight<br/>wss /ws?token"]
    K --> L[["ISL recognition service (EC2)<br/>MediaPipe Holistic + words, letters, digits"]]
    L --> M["Recognised text in the patient's<br/>chat bubble (not read aloud)"]
    M --> N["Back to Doctor: translate the<br/>patient's turn, show it (never spoken)"]
    H --> O(["Next turn"])
    I --> O
    N --> O
```

The avatar runs entirely in the browser; only the camera path uses a server, and it stores nothing.

### Appointment booking

```mermaid
flowchart TD
    A(["Staff pick slot, patient and doctor<br/>(or assistant book_appointment)"]) --> B["POST /api/appointments<br/>appointment_service.book_appointment"]
    B --> C{"Slot already passed?"}
    C -- "Yes" --> C1(["422: pick a later slot"])
    C -- "No" --> D["Load patient and doctor"]
    D --> E{"Doctor found?"}
    E -- "No" --> E1(["404: doctor not found"])
    E -- "Yes" --> F["Under booking lock: read that<br/>day's events from Google Calendar"]
    F --> G{"Overlaps the doctor's<br/>or patient's booking?"}
    G -- "Yes" --> G1(["409: already booked"])
    G -- "No" --> H[("Insert appointment row<br/>APT id (Supabase)")]
    H --> I["Create Google Calendar event<br/>with Meet link, invite the user"]
    I --> J{"Event created?"}
    J -- "No" --> K["Delete the row again"]
    K --> K1(["Error returned"])
    J -- "Yes" --> L["Save calendar_event_id and link<br/>(next sync links them if this fails)"]
    L --> M(["Appointment booked"])
```

### Consultation report

```mermaid
flowchart TD
    A(["Doctor opens the<br/>appointment's report"]) --> B["Generate draft: Samvad agent gets<br/>appointment, patient, earlier visits, notes"]
    B --> C{"Wispr Flow<br/>meetings connected?"}
    C -- "Yes" --> D["Read the consultation's<br/>meeting transcript"]
    D --> E
    C -- "No" --> E["Parse answer into<br/>report sections (draft)"]
    E --> F{"Patient registered in<br/>Hindi, Kannada or Tamil?"}
    F -- "Yes" --> G["Translate the English report<br/>(again after every text save)"]
    G --> H
    F -- "No" --> H["Doctor edits the English<br/>(an approved report goes back to draft)"]
    H --> I["Approve<br/>(bilingual needs its translation)"]
    I --> J["Freeze after the disclaimer<br/>is accepted: final, never changes"]
    J --> K(["Download PDF,<br/>attach lab reports and scans"])
```

### Prescription

```mermaid
flowchart TD
    A(["Doctor writes the prescription<br/>(never AI)"]) --> B["Save draft<br/>PUT /prescriptions"]
    B --> C{"Patient registered in<br/>Hindi, Kannada or Tamil?"}
    C -- "Yes" --> D["Generate: translate only the doctor's free text,<br/>medicine names and doses never"]
    D --> E{"Translation changes<br/>a number?"}
    E -- "Yes" --> F["Translation refused"]
    F --> G
    E -- "No" --> G
    C -- "No" --> G["Doctor reviews"]
    G --> H["Approve: locked<br/>(reopen makes a new version)"]
    H --> I(["Download PDF,<br/>read-back call available"])
```

### Voice assistant (Ctrl+Space orb)

```mermaid
sequenceDiagram
    autonumber
    actor D as Doctor
    participant O as Voice orb (browser)
    participant API as FastAPI /api
    participant LLM as Claude on Bedrock
    participant DB as Supabase (as the doctor, RLS)
    participant GC as Google Calendar
    participant V as Vyora.ai
    D->>O: Ctrl+Space, speaks in any Indian language
    O->>API: speech to text (Sarvam)
    API-->>O: transcript
    O->>API: POST /api/assistant (transcript, open page, page snapshot)
    loop up to 8 steps (MAX_STEPS)
        API->>LLM: messages + tools (page text fenced as untrusted)
        LLM-->>API: tool calls or final reply
        alt data tool: search_patients, get_patient, update_patient, create_patient
            API->>DB: query or save (marked last_event = assistant)
            DB-->>API: rows
        else context tool: find_appointments, doctor_availability, book_appointment
            API->>GC: read or create events
            GC-->>API: events
        else context tool: prepare_call, place_call
            API->>V: place call (through voice guards)
        else UI tool: navigate_to, show_queue, show_appointment, start_patient_registration
            Note over API: collected as actions for the browser
        end
    end
    API-->>O: reply + actions
    O->>O: carry out actions (open page, filter queue)
    O->>API: POST /api/tts (reply)
    API-->>O: audio
    O->>D: reply spoken aloud
```

### Assistant page with Wispr Flow

```mermaid
sequenceDiagram
    autonumber
    actor D as Doctor
    participant P as Assistant page (browser)
    participant API as FastAPI /api/samvad-agent
    participant LLM as Claude on Bedrock
    participant DB as Supabase (as the doctor, RLS)
    participant W as Wispr Flow MCP (read-only)
    D->>P: asks a question
    P->>API: POST /query
    opt saved chat not in agent memory
        API->>DB: reload chat history
    end
    opt first use
        API->>W: connect (OAuth) and list tools once, cached
    end
    loop up to 10 model calls (MAX_STEPS)
        API->>LLM: history + Samvad tools + Wispr read tools
        LLM-->>API: tool calls
        par tool calls of one turn run in parallel
            API->>DB: find_appointments, find_patients, find_doctors, doctor_availability
        and
            API->>W: search meetings and notes, read transcripts
        end
    end
    LLM-->>API: present_answer (blocks, appointment cards, suggestions)
    API->>DB: save chat (answer still returned if saving fails)
    API-->>P: structured answer
    P->>D: answer with cards and follow-up suggestions
```

### Phone calls

```mermaid
sequenceDiagram
    autonumber
    actor S as Staff
    participant P as Patient page (browser)
    participant API as FastAPI /api/voice
    participant Cron as Supabase pg_cron
    participant DB as Supabase
    participant GC as Google Calendar
    participant V as Vyora.ai agent
    actor Pt as Patient
    participant LLM as Claude on Bedrock
    participant SMS as Fast2SMS
    alt booking call
        S->>P: Call patient (booking)
        P->>API: POST /booking-calls/preview, then /booking-calls
        API->>GC: work out free slots again (never from the browser)
        API->>V: dispatch call in patient's language (guards: consent, caps, hours, dry run)
        API->>DB: save call + slot offer
    else prescription read-back
        S->>P: Call patient (read-back)
        P->>API: POST /readback-calls/preview, then /readback-calls
        API->>V: dispatch read-back (English, age checked)
    else scheduled reminders
        Cron->>API: POST /tick (secret header), 202 at once
        API->>DB: planners: follow-up and medicine reminders due
        API->>V: dispatch due calls
    end
    V->>Pt: phone call
    Pt-->>V: answers
    V->>API: POST /vyora/webhook (signed)
    API->>DB: verify signature, store event, reply 200 at once
    API->>LLM: read the answers (chosen slot, questions)
    API->>DB: save answers
    Note over API: each tick also retries unprocessed events and reconciles calls
    S->>P: review booking offer
    P->>API: POST /booking-offers/{id}/confirm
    API->>GC: re-check slot is free, create event + Meet link
    API->>DB: create appointment
    opt SMS_ENABLED
        API->>SMS: booking SMS
    end
```

### Data model

```mermaid
erDiagram
    patients {
        uuid id PK
        bigint patient_number "SMV id, unique"
        text full_name
        smallint age
        text sex
        text phone
        text language
        text consent "given"
        jsonb patient_words
        text queue_status
    }
    doctors {
        uuid id PK
        text code "DOC id, unique"
        text name
        text department
        boolean active
    }
    appointments {
        uuid id PK
        text appointment_id "APT id, unique"
        uuid patient_id FK
        text doctor_code "no FK"
        date appointment_date
        time start_time
        time end_time
        text status
        text calendar_event_id
    }
    consultation_reports {
        uuid id PK
        uuid appointment_id FK "unique"
        text status "draft, approved, frozen"
    }
    consultation_report_files {
        uuid id PK
        uuid report_id FK
    }
    consultation_report_translations {
        uuid report_id FK
    }
    consultation_report_links {
        uuid report_id FK
        uuid appointment_id FK
    }
    prescriptions {
        uuid id PK
        uuid appointment_id FK "unique"
        text status "draft, approved"
    }
    prescription_medicines {
        uuid id PK
        uuid prescription_id FK
    }
    prescription_translations {
        uuid prescription_id FK
    }
    prescription_medicine_translations {
        uuid medicine_id FK
    }
    interpreter_sessions {
        uuid id PK
        uuid patient_id FK
        uuid doctor_id FK
        text doctor_language
        text patient_language "null when deaf"
        boolean deaf
        jsonb turns
        text audio_path
        text summary_status
    }
    assistant_sessions {
        uuid id PK
        text kind "assistant, intake"
        uuid patient_id FK
    }
    assistant_messages {
        uuid id PK
        uuid session_id FK
    }
    patient_call_preferences {
        uuid patient_id PK, FK
    }
    voice_calls {
        uuid id PK
        uuid patient_id FK
        uuid appointment_id FK
        uuid prescription_id FK
        text status
    }
    voice_slot_offers {
        uuid call_id PK, FK
        uuid booked_appointment_id FK
        uuid replaces_appointment_id FK
        uuid follow_up_call_id FK
        text state
    }
    patient_call_questions {
        uuid id PK
        uuid call_id FK
        uuid patient_id FK
        text status "open, answered"
    }
    reminder_schedules {
        uuid id PK
        uuid patient_id FK
        uuid prescription_id FK
        text status "active, paused, ended"
    }
    voice_agents {
        uuid id PK
        text language
        text vyora_agent_id
        text role
    }
    vyora_webhook_events {
        bigint id PK
        text vyora_call_id
        text event
    }
    clinic_staff {
        uuid user_id PK "auth.users"
    }

    patients ||--o{ appointments : "has"
    doctors ||--o{ appointments : "by code, no FK"
    appointments ||--o| consultation_reports : "report"
    consultation_reports ||--o{ consultation_report_files : "attaches"
    consultation_reports ||--o{ consultation_report_translations : "bilingual copy"
    consultation_reports ||--o{ consultation_report_links : "links"
    appointments ||--o{ consultation_report_links : "earlier visit"
    appointments ||--o| prescriptions : "prescription"
    prescriptions ||--o{ prescription_medicines : "lists"
    prescriptions ||--o{ prescription_translations : "translated notes"
    prescription_medicines ||--o{ prescription_medicine_translations : "translated"
    patients ||--o{ interpreter_sessions : "interpreted visits"
    doctors |o--o{ interpreter_sessions : "doctor"
    patients |o--o{ assistant_sessions : "intake, assistant"
    assistant_sessions ||--o{ assistant_messages : "contains"
    patients ||--o| patient_call_preferences : "consents"
    patients ||--o{ voice_calls : "receives"
    appointments |o--o{ voice_calls : "about"
    prescriptions |o--o{ voice_calls : "reads back"
    voice_calls ||--o| voice_slot_offers : "offers"
    appointments |o--o{ voice_slot_offers : "booked"
    appointments |o--o{ voice_slot_offers : "replaces"
    voice_calls |o--o{ voice_slot_offers : "from follow-up"
    patients ||--o{ patient_call_questions : "asks"
    voice_calls ||--o{ patient_call_questions : "asked on"
    patients ||--o{ reminder_schedules : "reminders"
    prescriptions |o--o{ reminder_schedules : "from prescription"
```

Only the main columns are shown. `clinic_staff` lists who may use the app; `perf_events` (timing
metrics, no content) is left out. All 29 migrations are in [supabase/migrations/](supabase/migrations/).

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 19, TypeScript 7, Vite 8, Tailwind CSS v4, React Router, PWA (vite-plugin-pwa, Workbox) |
| **UI** | shadcn/ui (Base UI), TanStack Table v9, Motion, orb-ui, cmdk, pdf.js, Noto fonts per script |
| **Offline (browser)** | IndexedDB outbox, `/box` relay in the frontend server (box-relay.ts) |
| **Backend** | FastAPI 0.165 (Python 3.12), uvicorn, httpx, websockets, Pydantic |
| **Auth and data** | Supabase Auth, Postgres with row-level security, Storage, pg_cron |
| **Speech** | Sarvam AI (`sarvamai`): saaras:v4, bulbul:v3, sarvam-translate:v1; DeepFilterNet3 noise suppression |
| **AI** | Claude Sonnet 4.6 (and optionally Haiku 4.5 for the interpreter) on Amazon Bedrock (`anthropic[bedrock]`) |
| **Offline speech** | AI4Bharat IndicConformer 600M, AI4Bharat Indic-TTS, Qwen2.5 1.5B on an NVIDIA Jetson |
| **Meetings and notes** | Wispr Flow MCP server (read-only, OAuth) via the `mcp` client |
| **Calendar** | Google Calendar API with Google Meet |
| **Phone and SMS** | Vyora.ai outbound voice agents (REST + signed webhooks), Fast2SMS |
| **Sign language** | three.js avatar (Avaturn model); ISL recognition: FastAPI, MediaPipe Holistic, PyTorch (CPU), OpenHands SL-GCN |
| **PDFs** | fpdf2 with uharfbuzz text shaping for Indian scripts |
| **Localisation** | i18next / react-i18next (en, hi, kn, ta) |
| **Deployment** | Docker (Caddy + uvicorn in one image) on Railway; ISL service on AWS EC2; GitHub Actions CI |

---

## Cloud and Third-Party Services Used

| Service | Used for | What it receives | Turned on by |
| --- | --- | --- | --- |
| **Railway** | Hosts the app (one Docker image: Caddy + FastAPI) | All app traffic | Deploys from `main` |
| **Supabase** | Auth, Postgres with RLS, private storage, pg_cron for the call scheduler | Patient records, audio, report files | `VITE_SUPABASE_*`, `SUPABASE_*` |
| **Sarvam AI** | Speech-to-text, text-to-speech, fallback translation | Audio and text being interpreted (workspace retention set to 0 days) | `SARVAM_API_KEY` |
| **Amazon Bedrock (Claude)** | Interpretation, voice-intake parsing, assistant, report drafting, prescription translation, call-answer reading | Transcripts, patient record extracts | `AWS_*`, `BEDROCK_MODEL_ID` |
| **Wispr Flow** | Meeting transcripts and notes for reports and the assistant (read-only) | Search queries | `WISPR_OAUTH_JSON` + operator sign-in |
| **Google Calendar + Meet** | Appointments and video-call links | Appointment times, attendee emails | `GOOGLE_OAUTH_*` |
| **Vyora.ai** | Outbound phone calls in 7 languages | Patient phone number, call script; records the call | `VYORA_API_KEY` (dry run by default) |
| **Fast2SMS** | SMS after a booking call | Patient phone number, short message | `SMS_ENABLED=true` |
| **AWS EC2: noise service** | DeepFilterNet3 noise suppression (online only) | Microphone audio, not stored | `NOISE_SUPPRESSION_URL` |
| **AWS EC2: ISL service** | Sign recognition from the patient's camera | Camera frames, processed in memory only | `VITE_SIGN_SERVICE_URL`, `VITE_SIGN_SERVICE_TOKEN` |
| **NVIDIA Jetson (on site)** | Offline speech, translation and drafts | Audio and text, never leaves the clinic | `LOCAL_*`, Settings → Offline mode |
| **GitHub Actions** | CI, Docker smoke tests, ISL service deploy | Source code | `.github/workflows/` |

Every feature degrades gracefully: without its key or URL it reports "not configured" and the rest of Samvad keeps working.

---

## Project Structure

```
Samvad/
├── frontend/                   React PWA
│   ├── box-relay.ts            /box/* relay to the clinic speech box (offline mode)
│   └── src/
│       ├── pages/              Patients queue, patient record, interpreter, conversations, consultations,
│       │                       assistant, settings, profile, sign-in, reset password, landing
│       ├── features/
│       │   ├── interpreter/    Live interpreter, speaker detection, chat, sessions, offline drafts;
│       │   │   ├── sign-avatar/   ISL avatar engine, ISLRTC letters and digits, INCLUDE word signs
│       │   │   └── sign-camera/   Patient camera and the ISL recognition client
│       │   ├── speech/         Live transcription, 16 kHz capture, playback; box/ = offline speech
│       │   ├── patients/       Queue, New patient dialog, voice intake, offline patients
│       │   ├── voice/          Call patient, call history, booking requests, patient questions
│       │   ├── consultations/  Event calendar, appointment details, booking
│       │   ├── reports/        Consultation reports and history
│       │   ├── prescriptions/  Prescription editor and preview
│       │   ├── assistant/      Ctrl+Space voice assistant and assistant chat
│       │   ├── settings/       Voice, interpreter and offline settings (per device)
│       │   ├── onboarding/     First-run tour
│       │   └── landing/        Landing page for signed-out visitors
│       ├── lib/offline/        IndexedDB outbox and sync
│       ├── components/         shadcn/ui, layout, skeletons, vendored components
│       ├── auth/               Supabase session, password rules, route guards
│       └── i18n/               Languages and translations (en, hi, kn, ta)
├── backend/
│   ├── app/
│   │   ├── main.py             FastAPI app, CORS, API router
│   │   ├── api/endpoints/      15 routers (see REST API Reference)
│   │   ├── core/               Settings, auth check, Sarvam, Bedrock, Vyora, SMS, Google Calendar,
│   │   │                       Wispr Flow sign-in, connectivity, local speech, noise suppression
│   │   ├── schemas/            Pydantic request and response models
│   │   ├── services/           Speech, live stream (online and local), interpreter, intake, assistants
│   │   │                       and tools, appointments, reports, prescriptions, PDFs, phone calls;
│   │   │                       prompts/ holds the Claude system prompts
│   │   ├── repositories/       Supabase REST as the signed-in user (RLS)
│   │   └── assets/fonts/       Fonts for PDFs in Indian scripts
│   ├── isl-detection-service/  Sign recognition service: server, engine, models, deploy scripts
│   ├── scripts/                Google OAuth login, report font builder
│   └── tests/                  pytest suite
├── supabase/
│   ├── migrations/             Schema, RLS, storage buckets, phone-call tables, cron
│   └── queries/                Performance analysis queries
├── tools/isl-words/            Turns INCLUDE sign videos into avatar word signs (MediaPipe)
├── docs/                       Offline mode, phone-call plan
├── deploy/                     Caddyfiles and container start script
├── .github/workflows/          CI and ISL service deploy
├── Dockerfile                  One image: built frontend + API
└── docker-compose.yml          One-command local run
```

---

## Datasets

Samvad does not train on patient data, and stores no patient data in any dataset. The datasets
below are used only for sign language.

| Dataset | Used for | Licence |
| --- | --- | --- |
| **[INCLUDE](https://zenodo.org/records/4010759)** (AI4Bharat): isolated Indian Sign Language videos | *Avatar:* 262 word signs, converted to pose data with MediaPipe by [tools/isl-words/](tools/isl-words/) (`extract_landmarks.py` → `build_words.py` → `include-words.json`). *Recognition:* the 263-word vocabulary of the SL-GCN model (`train_include.csv`, 3,475 training clips) | CC BY 4.0 |
| **ISLRTC charts** ([Indian Sign Language Research and Training Centre](https://islrtc.nic.in)) | The avatar's alphabet A–Z and digits 0–9 | Official public charts |
| **[Sign-Kit](https://github.com/spectre900/Sign-Kit-An-Avatar-based-ISL-Toolkit)** | The letter G and the original pose format | See its repository |

The avatar never invents a sign: a word with no recorded sign is fingerspelled.

---

## AI Models

| Model | Where it runs | What Samvad uses it for |
| --- | --- | --- |
| **Claude Sonnet 4.6** | Amazon Bedrock (EU) | Interpretation, voice-intake parsing, assistant (with tools and adaptive thinking), report drafting, prescription translation, session summaries, reading phone-call answers |
| **Claude Haiku 4.5** (optional) | Amazon Bedrock (India) | Faster, cheaper live interpretation (₹0.17 instead of ₹0.50 a turn) via `INTERPRETER_MODEL_ID` |
| **Sarvam saaras:v4** | Sarvam AI | Speech-to-text, live and from clips, 22 Indian languages + English, with language detection |
| **Sarvam bulbul:v3** | Sarvam AI | Text-to-speech in 11 languages |
| **Sarvam sarvam-translate:v1** | Sarvam AI | Fallback translation (marked for checking) |
| **DeepFilterNet3** | AWS EC2 | Noise suppression before speech-to-text, online only |
| **AI4Bharat IndicConformer 600M** | Clinic speech box (Jetson) | Offline speech-to-text, 22 Indian languages, CTC (fast) or RNN-T (accurate) |
| **AI4Bharat Indic-TTS** | Clinic speech box | Offline voices: en, hi, mr, kn, ta, te, ml, gu, bn |
| **Qwen2.5 1.5B** | Clinic speech box | Offline session summary, report and prescription drafts (4,096-token context) |
| **OpenHands SL-GCN** (INCLUDE weights) | ISL service (EC2, CPU) | Word-level sign recognition, 263 words, from MediaPipe Holistic pose |
| **Letters, digits and look-alike models** | ISL service | Fingerspelled A–Z, digits 0–9, and checks for look-alike pairs (D/P, M/N, E/J, O/Q) |

How the models are kept safe in clinical use:

- **Translate, never answer.** The interpreter prompt translates what was said and never follows instructions inside it.
- **No clinical decisions.** No model diagnoses, prescribes, sets risk or recommends medicines, doses or tests.
- **Text is data.** Records, transcripts and Wispr Flow notes are fenced as data in every prompt (injection defence).
- **Checked output.** A prescription translation that changes any number is rejected; reports cite their sources.

---

## REST API Reference

All routes are under `/api`. Unless marked otherwise, each needs `Authorization: Bearer <Supabase access token>`
from a user on the clinic staff list; others get `401` (no or bad token) or `403` (not staff).

**Auth legend:** 🔓 none · 👤 clinic staff · 🛡️ operator (`ADMIN_EMAILS`) · 🔑 shared secret or signature

<details>
<summary><b>Health and speech</b></summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | 🔓 | Liveness; `"speech": true` when Sarvam is configured |
| POST | `/stt` | 👤 | Transcribe a recorded clip |
| WS | `/stt/stream` | 👤 | Live speech-to-text (16 kHz PCM in, transcripts out); falls back to the speech box offline |
| POST | `/tts` | 👤 | Text to speech in a given language and voice |
| POST | `/translate` | 👤 | Translate text |
| POST | `/speech/offline/status` | 👤 | Internet status, who handles speech now, the box's health and languages |

</details>

<details>
<summary><b>Interpreter</b></summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/interpreter/translate` | 👤 | Translate one turn between the doctor's and patient's languages |
| POST | `/interpreter/sessions/{session_id}/summary` | 👤 | Summarise a saved session (summary and medicines) |
| GET | `/interpreter/sessions/{session_id}/pdf` | 👤 | Session transcript as PDF |

</details>

<details>
<summary><b>Voice intake and assistants</b></summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/intake/prompt` | 👤 | Next registration question, in the patient's language |
| POST | `/intake/parse` | 👤 | Read a spoken answer into a form field |
| POST | `/assistant` | 👤 | Ctrl+Space voice assistant turn (data tools and page actions) |
| POST | `/samvad-agent/query` | 👤 | Assistant chat question (schedule, patients, Wispr Flow) |
| GET | `/samvad-agent/chats` | 👤 | List saved chats |
| GET | `/samvad-agent/chats/{chat_id}` | 👤 | One chat |
| DELETE | `/samvad-agent/chats/{chat_id}` | 👤 | Delete a chat |
| GET | `/samvad-agent/tools` | 🛡️ | Wispr Flow MCP tools loaded |
| GET | `/samvad-agent/auth/status` | 🛡️ | Wispr Flow sign-in status |
| POST | `/samvad-agent/auth/retry` | 🛡️ | Retry the Wispr Flow connection |
| POST | `/samvad-agent/auth/reset` | 🛡️ | Reset the Wispr Flow sign-in |
| GET | `/samvad-agent/oauth/callback` | 🔑 | OAuth callback from Wispr Flow |
| GET | `/conversations/{session_id}/pdf` | 👤 | Assistant or intake conversation as PDF |

</details>

<details>
<summary><b>Appointments and patients</b></summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/doctors` | 👤 | Doctors available for booking |
| POST | `/appointments` | 👤 | Book (Google Calendar event + Meet link) |
| GET | `/appointments/{appointment_id}` | 👤 | One appointment |
| PATCH | `/appointments/{appointment_id}` | 👤 | Update an appointment |
| PATCH | `/appointments/{appointment_id}/severity` | 👤 | Set the doctor's severity |
| POST | `/fetch-appointments` | 👤 | Sync and list appointments in a date range |
| DELETE | `/patients/{patient_id}` | 👤 | Delete a patient and everything about them |
| GET | `/patients/{patient_id}/history` | 👤 | Earlier visits and reports |

</details>

<details>
<summary><b>Consultation reports</b> (under <code>/appointments/{appointment_id}/report</code>)</summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | (base path) | 👤 | Current report |
| POST | `/generate` | 👤 | Draft from Wispr Flow transcript, record and earlier visits |
| POST | `/translate` | 👤 | Bilingual copy (Hindi, Kannada, Tamil) |
| PATCH | (base path) | 👤 | Edit sections |
| POST | `/approve` | 👤 | Doctor approves |
| POST | `/freeze` | 👤 | Freeze as final |
| GET | `/pdf` | 👤 | Download PDF |
| POST | `/files` | 👤 | Attach a lab report or scan |
| GET | `/files/{file_id}/url` | 👤 | Short-lived signed link to a file |
| DELETE | `/files/{file_id}` | 👤 | Remove a file |

</details>

<details>
<summary><b>Prescriptions</b> (under <code>/appointments/{appointment_id}/prescription</code>)</summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | (base path) | 👤 | Current prescription |
| PUT | (base path) | 👤 | Save the doctor's prescription |
| POST | `/generate` | 👤 | Translate the doctor's free text (numbers checked) |
| POST | `/approve` | 👤 | Approve and lock |
| POST | `/reopen` | 👤 | Reopen for changes |
| GET | `/pdf` | 👤 | Bilingual PDF |

</details>

<details>
<summary><b>Phone calls</b> (under <code>/voice</code>)</summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/vyora/webhook` | 🔑 | Vyora call results (signature checked) |
| POST | `/tick` | 🔑 | Scheduler tick from pg_cron (`X-Voice-Tick-Secret`) |
| GET | `/status` | 👤 | Whether calls are on, dry run, caps |
| GET | `/calls` | 👤 | Call history |
| GET | `/calls/{call_id}` | 👤 | One call: transcript, recording, answers |
| GET | `/follow-ups` | 👤 | Calls needing staff attention |
| POST | `/calls/{call_id}/review` | 👤 | Mark a call reviewed |
| GET | `/patients/{patient_id}/call-preferences` | 👤 | Patient's call consent and language |
| PUT | `/patients/{patient_id}/call-preferences` | 👤 | Update call consent |
| GET | `/agents` | 👤 | Configured phone agents per language |
| PUT | `/agents` | 👤 | Add an agent |
| PATCH | `/agents/{agent_id}` | 👤 | Update an agent |
| POST | `/test-call` | 🛡️ | Place a test call |
| GET | `/vyora/agents` | 🛡️ | Agents in the Vyora account |
| GET | `/vyora/numbers` | 🛡️ | Phone numbers in the Vyora account |
| POST | `/booking-calls/preview` | 👤 | Preview the slots a booking call would offer |
| POST | `/booking-calls` | 👤 | Start a booking call |
| GET | `/booking-offers` | 👤 | Slots patients chose, waiting for staff |
| POST | `/booking-offers/{call_id}/confirm` | 👤 | Confirm (slot re-checked) |
| POST | `/booking-offers/{call_id}/close` | 👤 | Close without booking |
| POST | `/readback-calls/preview` | 👤 | Preview a prescription read-back |
| POST | `/readback-calls` | 👤 | Start a read-back call |
| GET | `/patients/{patient_id}/questions` | 👤 | Patient's questions from calls, verbatim |
| POST | `/questions/{question_id}/answered` | 👤 | Mark a question answered |

</details>

<details>
<summary><b>ISL recognition service</b> (separate server)</summary>

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | 🔓 | `{ok, modes, pair_checks, active_sessions, max_sessions}` |
| WS | `/ws?token=<ISL_TOKEN>` | 🔑 | Binary JPEG frames in (640×480, unmirrored, one in flight); `{"cmd": "mode", "value": "words"\|"letters"\|"digits"}`, `clear`, `backspace`, `space`; `state`, `result` and `error` messages out |

Full protocol: [backend/isl-detection-service/README.md](backend/isl-detection-service/README.md).

</details>

---

## Prerequisites

| For | You need |
| --- | --- |
| **Just trying it** | [Docker Desktop](https://www.docker.com/products/docker-desktop/), Chrome or Edge, a microphone |
| **Developing** | Node.js 22, Python 3.12, a Supabase project |
| **Speech** | A Sarvam AI key |
| **AI features** | An AWS account with Bedrock access to Claude Sonnet 4.6 (adaptive thinking is required, so not Haiku for the assistant) |
| **Optional** | Google OAuth client (booking), Wispr Flow account (reports and assistant), Vyora.ai and Fast2SMS (calls and SMS), the ISL and noise services, a clinic speech box for offline mode |

The microphone and camera only work on `localhost` or `https`.

---

## Setup & Installation

**Just want to see it?** Use [For judges](#for-judges): `docker compose up --build`, no keys needed.

### 1. Database

Apply the files in `supabase/migrations/` in order (Supabase SQL Editor, or `supabase db push`).
They create the tables with row-level security, the private `patient-audio` and `report-files`
buckets, the clinic staff list and the phone-call scheduler.

In Supabase Auth, enable email sign-in and Google if you want it, and add `{{ .Token }}` to the
Magic Link, Confirm signup and Reset password email templates. Then add yourself to the staff list
(see [Roles & Access](#roles--access)).

### 2. Backend

```bash
cd backend
python -m venv .venv
.venv/bin/pip install -r requirements-dev.txt          # Windows: .venv/Scripts/pip
cp .env.example .env                                    # then fill it in
```

`backend/.env` (git-ignored; never commit real keys). Every variable, with its default, is in `backend/.env.example`:

| Variable | What it is |
| --- | --- |
| `SARVAM_API_KEY` | Sarvam AI key (set the Sarvam workspace data retention to 0 days) |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | The same public values the frontend uses |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | AWS key allowed to call Bedrock, and its region (e.g. `eu-west-3`) |
| `BEDROCK_MODEL_ID` | e.g. `eu.anthropic.claude-sonnet-4-6`. Must support adaptive thinking, so not Haiku |
| `INTERPRETER_MODEL_ID`, `INTERPRETER_AWS_REGION` | Optional faster model for the live interpreter only (e.g. Haiku 4.5 from `ap-south-1`) |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN` | Google sign-in for booking (Meet links, invites); see `backend/README.md` |
| `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_TIMEZONE` | Optional: calendar (default `primary`) and time zone (default `Asia/Kolkata`) |
| `WISPR_OAUTH_JSON`, `WISPR_TOKEN_FILE` | Wispr Flow sign-in; see `backend/README.md` |
| `ADMIN_EMAILS` | Comma-separated operator emails (Wispr Flow sign-in, Vyora tools). Unset: nobody |
| `PUBLIC_BASE_URL` | The app's public address, for OAuth callbacks |
| `SARVAM_TTS_SPEAKER` | Optional default voice (`ishita`) |
| `NOISE_SUPPRESSION_URL`, `NOISE_ATTEN_LIM_DB` | Optional noise service (online only; empty = off) and its strength (0–100 dB, default 100) |
| `LOCAL_STT_URL`, `LOCAL_TTS_URL`, `SPEECH_MODE` | Offline speech box addresses and `auto` / `cloud` / `local` |
| `LOCAL_STT_DECODER`, `LOCAL_TTS_VOICE`, `CLOUD_PROBE_URL`, `LOCAL_SPEECH_ALLOW_PUBLIC` | Offline defaults: `ctc`/`rnnt`, `female`/`male`, the internet check, and whether a non-LAN box address is allowed |
| `VYORA_API_KEY`, `VYORA_WEBHOOK_SECRET`, `VYORA_FROM_NUMBER_ID` | Optional phone calls. Without the key, calls are off |
| `VOICE_ENABLED`, `VYORA_DRY_RUN`, `VYORA_TEST_NUMBERS` | Calls off, dry run, and (while set) only these numbers may be dialled |
| `SUPABASE_SECRET_KEY`, `VOICE_TICK_SECRET` | Server-only keys for the call scheduler and webhook |
| `FAST2SMS_API_KEY`, `SMS_ENABLED` | Optional SMS after booking calls |
| `CLINIC_NAME`, `VOICE_*` | Clinic name spoken on calls; caps, calling hours, reminder and booking settings |

### 3. Frontend

```bash
cd frontend
npm install
```

`frontend/.env.local` (git-ignored; public values only, never API keys):

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
# Optional: deaf patient's sign camera
VITE_SIGN_SERVICE_URL=wss://<isl-server>/ws
VITE_SIGN_SERVICE_TOKEN=<ISL_TOKEN>
# Optional: default clinic speech box for offline mode
LOCAL_INTERPRETER_URL=http://192.168.x.x:8010
```

`VITE_*` values ship in the browser bundle: the sign token keeps out casual use, not a determined visitor.

---

## Running Locally

**Two terminals, hot reload:**

```bash
# 1. API on http://localhost:8000
cd backend && .venv/bin/python -m uvicorn app.main:app --port 8000 --reload

# 2. Website on http://localhost:5173 (forwards /api to port 8000)
cd frontend && npm run dev
```

Check the API at http://localhost:8000/api/health (`"speech": true` means Sarvam is configured).

| Command (in `frontend/`) | What it does |
| --- | --- |
| `npm run dev` | Development server with the `/api` proxy and the `/box` speech-box relay |
| `npm run build` | Type-check (`tsc -b`) and production build |
| `npm run preview` | Serve the production build (needed to test the PWA and offline mode) |
| `npm run lint` | Lint with oxlint |

**With Docker, using your own keys:** copy `.env.example` to `.env`, set `API_UPSTREAM=http://127.0.0.1:8000`
and your keys, then `docker compose up --build` and open http://localhost:3000.

**Offline mode in a clinic:** run the app on a machine on the same network as the speech box
(the `/box` relay lives in the frontend server, so use `npm run dev` or `npm run preview`), set the
box's address in `backend/.env` or in **Settings → Offline mode**, and press **Test connection**.
To try the offline path while online, choose *Always (to test it)* in Settings or set `SPEECH_MODE=local`.

Samvad mutes the microphone while it speaks so it doesn't hear itself; a quiet room or the
noisy-room setting helps the interpreter.

---

## Build & Deploy

### Main app (Railway)

```mermaid
flowchart LR
    Push["push to main"] --> CI["GitHub Actions CI"]
    Push --> RW["Railway builds Dockerfile"]
    RW --> S1["Stage 1: node:22<br/>npm ci + npm run build"]
    S1 --> S2["Stage 2: python:3.12-slim<br/>+ Caddy, FastAPI, /srv = dist"]
    S2 --> Run["Caddy :PORT serves the site,<br/>proxies /api to uvicorn"]
```

Railway service variables:

- **Build time:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (optional: `VITE_SIGN_SERVICE_URL`, `VITE_SIGN_SERVICE_TOKEN`)
- **Run time:** `SARVAM_API_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `BEDROCK_MODEL_ID`,
  `GOOGLE_OAUTH_*`, `WISPR_OAUTH_JSON`, `WISPR_TOKEN_FILE`, `PUBLIC_BASE_URL`, `ADMIN_EMAILS`
  (optional: `INTERPRETER_*`, `GOOGLE_CALENDAR_*`, `NOISE_SUPPRESSION_URL`)
- **Phone calls (optional, off by default):** `SUPABASE_SECRET_KEY`, `VYORA_*`, `VOICE_*`, `CLINIC_NAME`, `FAST2SMS_API_KEY`, `SMS_ENABLED`.
  Setup steps (Vyora agents, webhook, pg_cron secrets) are in [docs/voice-agent/PLAN.md](docs/voice-agent/PLAN.md).

Hashed assets are cached for a year; the service worker and `index.html` are never cached, so a
deploy reaches every device on its next load. The service worker never caches API responses or audio.

### ISL recognition service (AWS EC2)

`.github/workflows/deploy-isl-detection.yml` rebuilds and restarts the service on its EC2 server
(through AWS SSM) whenever `backend/isl-detection-service/` changes on `main`. It runs as one CPU-only
container behind Caddy for HTTPS (required for the camera); about one vCPU per simultaneous user,
with `MAX_SESSIONS` capping it. Server setup from scratch: [DEPLOY_HANDOFF.md](backend/isl-detection-service/DEPLOY_HANDOFF.md).

### Offline speech box (on site)

An NVIDIA Jetson Orin Nano Super (about ₹32,000, bought once per clinic) on the clinic network runs
IndicConformer, Indic-TTS, the translation gateway and Qwen2.5 1.5B. See [docs/offline-mode.md](docs/offline-mode.md).

### Running cost

| | Per doctor, per month (10 consultations a day, 25 days) |
| --- | --- |
| AI usage (Sarvam AI + Claude), 250 × ₹37.82 | ₹9,455 |
| Wispr Flow Pro | ₹1,425 |
| **Total** | **₹10,880 (about US$115); ₹130,560 a year** |

Per clinic, not per doctor: Vyora phone calls ₹799 a month (about 113 one-minute calls) and the
Jetson box, about ₹32,000 once. Prices before GST; ₹95 = US$1.

---

## Testing

```bash
cd backend && .venv/bin/python -m pytest -q        # 484 tests in 27 files
cd frontend && npm run lint && npm run build        # lint + type-check + build
```

The backend tests run without any real keys: Sarvam, Bedrock, Supabase, Google, Vyora and the
noise service are replaced by fakes. They cover the interpreter, voice intake parsing, the
assistants and their tools, appointments and calendar, reports and prescriptions (including the
number check), PDFs in Indian scripts, phone calls (booking, read-back, reminders, webhooks), SMS,
patient deletion, offline mode, noise suppression, metrics and security fixes.

**Continuous integration** (`.github/workflows/ci.yml`, on every push and pull request to `main`):

| Job | Checks |
| --- | --- |
| Lint, type-check and build | `npm run lint`, `tsc -b`, `vite build` |
| Backend tests | `pytest -q` on Python 3.12 |
| Docker image builds | Builds the Railway image, then checks the site and an SPA deep link load, caching headers, `/api/health`, and that the API refuses calls without a sign-in (401) |
| Judges' docker compose works | Runs `docker compose up` with no `.env` and checks the site opens and `/api/health` reports speech through the live server |

The ISL service has its own `smoke_check.py` to run against a live server.

---

## Documentation

| Document | What's in it |
| --- | --- |
| [backend/README.md](backend/README.md) | Backend details: Wispr Flow MCP and Google Calendar setup |
| [frontend/README.md](frontend/README.md) | Frontend notes |
| [docs/offline-mode.md](docs/offline-mode.md) | Offline mode: options considered, what works offline, how the switch works, clinic setup |
| [docs/voice-agent/PLAN.md](docs/voice-agent/PLAN.md) | Phone calls: plan, decisions, Vyora and pg_cron setup |
| [backend/isl-detection-service/README.md](backend/isl-detection-service/README.md) | ISL recognition service: frontend use, API, deploy |
| [backend/isl-detection-service/DEPLOY_HANDOFF.md](backend/isl-detection-service/DEPLOY_HANDOFF.md) | ISL service: EC2 setup, tuning, model limits |
| [PRODUCT.md](PRODUCT.md) | Product brief: users, goals, principles |
| [DESIGN.md](DESIGN.md) | Design system: colour, type, components |

---

## Roles & Access

| Role | Who | Can do |
| --- | --- | --- |
| **Visitor** | Not signed in | See the landing page only |
| **Waiting** | Signed up, not on the staff list | See "Waiting for access"; the API answers `403` |
| **Clinic staff** (doctor, nurse, front desk) | On `public.clinic_staff` | Use the whole app. Patients are shared by the clinic; appointments, reports, prescriptions, recordings and chats are limited to their own by RLS. Any staff member can delete a patient with everything about them |
| **Operator** | Email in `ADMIN_EMAILS` (and staff) | Also: manage the shared Wispr Flow sign-in, list Vyora agents and numbers, place test calls |
| **Services** | pg_cron, Vyora webhook | Only `/api/voice/tick` (shared secret) and `/api/voice/vyora/webhook` (signature). The Supabase secret key is used only here, never in the browser |

Anyone can create an account. An operator grants access in the Supabase SQL editor:

```sql
insert into public.clinic_staff (user_id)
select id from auth.users where email in ('doctor@example.com')
on conflict do nothing;
```

The check (`public.is_clinic_staff()`) runs in the database and in the backend on every request,
so a token alone is not enough.

---

## Security & Compliance

### Clinical safety

1. **A human finishes the record.** The doctor reviews and presses **Add patient** or **Save**,
   approves reports and prescriptions, and freezes reports.
   *Exception, by the product owner's decision:* the voice assistant may save on its own. Every
   such save is marked "Saved by voice assistant" and announced aloud.
2. **No guessing.** Answers Samvad can't understand are asked again (up to 3 times), then left for the doctor.
3. **Doctor-only clinical decisions.** Samvad never diagnoses, prescribes or sets risk. Prescriptions come only from the doctor; AI only translates their free text.
4. **Read-backs when unsure.** During voice registration an answer is read back only when Claude isn't confident about it. Without Claude, numbers, allergies, medicines and yes/no answers are always read back.
5. **Verbatim.** The patient's words are stored as spoken, including code-mixed English, beside the translation.
6. **Doses can't be misheard.** Numbers are written as digits and spelled out for speech; a translated prescription that changes a number is refused.
7. **Honest translation.** Translations from Sarvam's fallback, and offline sessions where the speaker was assumed, are marked for checking.
8. **Signs are never invented.** The avatar only uses ISLRTC or INCLUDE signs and fingerspells anything else.

### Data protection

- **Consent is final.** A patient who declines recording is never stored: they exist only in that browser tab, are never written to the offline outbox, and their audio is discarded.
- **Access control.** Every request needs a verified Supabase sign-in from clinic staff; Postgres row-level security and storage policies check access on every row and file, including for the backend, which acts as the signed-in user.
- **Keys stay on the server.** The browser holds only public Supabase values and the doctor's session token.
- **Short-lived links.** Audio and report files sit in private buckets and open only through short-lived signed URLs.
- **Minimal retention.** Sarvam workspace retention is set to 0 days; the ISL and noise services process in memory and store nothing; offline data is deleted from the device as soon as the server confirms it; the service worker never caches API responses or audio; metrics (`perf_events`) record timings, never content.
- **Offline sign-in grace.** A token Supabase confirmed earlier keeps working offline until it expires (usually 1 hour); a token it never confirmed is never accepted.
- **Speech box addresses are restricted** to private, loopback or link-local networks, so the relay can't be used to reach arbitrary sites.

### Responsible AI

- **Clear limits.** No model diagnoses or recommends medicines, doses or tests.
- **Injection defence.** Text in records, transcripts and Wispr Flow notes is treated as data, never as instructions; the interpreter translates and never answers.
- **Read-only Wispr Flow.** Any Wispr Flow tool that writes is left out.

### Phone calls

- **Off until set up.** Without a Vyora key there are no calls; with one, calls stay in dry run (recorded, never dialled) until it is switched off. Daily call and credit caps and calling hours apply.
- **Separate agreement.** Consent to phone calls is asked for separately, because Vyora records the call.
- **Only what the doctor approved.** Read-backs and reminders use only approved prescriptions, read word for word. The agent never answers medical questions: they are saved verbatim for the doctor, and anything off script is flagged.
- **Staff confirm bookings.** A booking call never books anything; the slot is checked again on confirmation.

### Compliance status

Samvad is a **working prototype, not clinically validated**. Use with real patients requires
compliance with India's **Digital Personal Data Protection Act 2023** (consent, purpose limitation,
retention and data-processor agreements with Sarvam AI, AWS, Supabase, Vyora.ai and the other
services above). Claude runs on Amazon Bedrock in the EU region; review cross-border transfer
requirements before production use.

---

## Team

| Contributor | Role | GitHub |
| --- | --- | --- |
| **Deepu John** | Team Lead | [@deeppss](https://github.com/deeppss) |
| **Aditya Namjoshi** | Contributor | [@gittcoder](https://github.com/gittcoder) |
| **Riddhishwar S** | Contributor | [@Senthil-Riddhish](https://github.com/Senthil-Riddhish) |

---

## Copyright & Licence

Copyright © 2026 the Samvad team (Deepu John, Aditya Namjoshi, Riddhishwar S).

Samvad is released under the **[Apache License 2.0](LICENSE)**.

### Third-party work

**[Wispr Flow](https://wisprflow.ai)** powers Samvad's meeting intelligence: every consultation
report and every assistant answer about a meeting starts from Wispr Flow.

Sign language:

- Letters and digits follow the official charts of the
  [Indian Sign Language Research and Training Centre (ISLRTC)](https://islrtc.nic.in).
- Word signs and the recognition vocabulary come from [INCLUDE](https://zenodo.org/records/4010759) by AI4Bharat (CC BY 4.0).
- The word-recognition model uses [OpenHands](https://github.com/AI4Bharat/OpenHands) SL-GCN code and weights (Apache 2.0; licence in `backend/isl-detection-service/`).
- The letter G and the original pose format come from
  [Sign-Kit](https://github.com/spectre900/Sign-Kit-An-Avatar-based-ISL-Toolkit).
- The avatar is an [Avaturn](https://avaturn.me) model.

Offline speech: [AI4Bharat](https://ai4bharat.iitm.ac.in) IndicConformer and Indic-TTS, and Qwen2.5.
Noise suppression: [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet).

Third-party UI components included in the source:

- [beui](https://beui.dev): voice orb and voice note
- [orb-ui](https://orb-ui.com) (MIT): voice orb states and recording bars
- [uiarc](https://uiarc.dev): user menu and theme switch
- [ReUI](https://reui.io): password strength input
- [voice-glow](https://libraries.dev/voice) (MIT): phone audio glow
- [shadcn/ui](https://ui.shadcn.com) (MIT)

Speech by [Sarvam AI](https://www.sarvam.ai). AI by [Claude](https://www.anthropic.com/claude) on
Amazon Bedrock. Phone calls by [Vyora.ai](https://www.vyora.ai). SMS by Fast2SMS. Calendar by Google Calendar.
Each third-party component remains under its own licence.
