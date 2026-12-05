# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Doctors in Indian clinics** (the only account role). They see patients who speak a different Indian language, often with low literacy, and need to run the consultation, register the patient, keep a work queue and write reports without a human interpreter in the room. They use it on a laptop, tablet or phone during clinic hours.
- **Patients** never sign in. They take part by voice: they speak in their own language and hear Samvad answer in it.
- **Hackathon judges** (current audience for the public landing page). They are evaluating Samvad for the hackathon sponsored by Wispr Flow, and need to understand what it does, see that it works, and reach the live app or repo quickly.

## Product Purpose

Samvad is a voice-first, two-way medical interpreter for Indian clinics. A doctor and a patient who speak different Indian languages complete a consultation together by voice. Around the interpreter, Samvad registers patients by voice in their language, keeps a prioritised patient work queue, shows consultations on a calendar, drafts reports and prescriptions in the patient's language, and gives the doctor a voice assistant that can operate the whole app.

Success means the consultation happens in the patient's language, the record stays accurate, and every clinical decision stays with the doctor.

## Positioning

- Live interpretation between **any pair** of 22 scheduled Indian languages, plus English and Bhojpuri (e.g. Tamil–Malayalam, Kannada–Bhojpuri), not just English-to-X. Samvad tells who is speaking from the language they speak.
- Built around clinical safety: a human finishes every record, the patient's own words are kept verbatim beside the translation, numbers are spoken out in words so doses are not misread, and a language without a voice gets text only. Samvad never fakes a translation or a voice.
- The doctor's Wispr Flow meetings, transcripts and notes feed consultation reports and the assistant's memory.

## Operating Context

- Clinic consultations in person or over Google Meet. The doctor works at a laptop; the patient talks to the device.
- Voice entry points: the live interpreter page, voice registration in the New patient dialog, and Ctrl+Space for the voice assistant on any page.
- The patient work queue is the home screen for signed-in doctors.
- Live app: https://samvad-production-6a445ae6.up.railway.app · Repo: https://github.com/vanguard-hack/Samvad
- Access: anyone can create an account, but patient data opens only for accounts on the clinic staff list ("Waiting for access" until added).

## Capabilities and Constraints

- **Live interpreter:** two-way, any language pair; translation by Claude (Sarvam translate only as a flagged fallback); spoken by Sarvam (bulbul:v3) in 11 languages; text only for the rest. It waits about 2 seconds (adjustable) for a pause before speaking. Each chat bubble shows the original words above the translation.
- **Voice registration:** asks each question aloud in the patient's language; Claude corrects speech slips (e.g. "Doro 650" becomes Dolo 650); reads an answer back only when unsure; keeps the patient's exact words.
- **Patient queue:** tabs (Needs action, In progress, Waiting, Completed), search, filters, sort by urgency or due time. The doctor sets severity; Samvad never does.
- **Consultations:** calendar with Month, Week, Day and Agenda views, synced with Google Calendar and Meet.
- **Reports:** drafted from the Wispr Flow meeting transcript, the patient record and earlier visits; the doctor edits, approves and freezes them. Bilingual for Hindi, Kannada and Tamil patients. PDF export.
- **Prescriptions:** written only by the doctor. Only the free text is translated; medicine names and doses never are, and a translation that changes a number is refused.
- **Voice assistant (Ctrl+Space):** works in any Indian language; opens patients, filters the queue, registers patients, finds appointments; it may save on its own, and every such save is labelled and announced.
- **Languages:** speech-to-text for 22 scheduled languages plus English; text-to-speech for 11; right-to-left scripts supported. Doctor UI in English, Hindi, Kannada and Tamil.
- **Stack:** React 19 + Vite + Tailwind v4 + shadcn (Base UI) frontend; FastAPI backend; Supabase Auth, Postgres with RLS, Storage; Sarvam AI speech; Claude Sonnet 4.6 on Amazon Bedrock; Wispr Flow MCP (read-only); Google Calendar; Docker on Railway.
- **Status:** prototype, not clinically validated. Patient audio and text are processed by Sarvam AI and by Claude on Amazon Bedrock (EU).

## Brand Commitments

- The name is **Samvad**, never "Samvaad".
- Logo: two overlapping speech bubbles, one blue (#0066cc) and one near-black (`frontend/public/favicon.svg`, `frontend/src/components/brand/logo.tsx`).
- "Powered by Wispr Flow" is a binding credit. Never say on the page that the hackathon is sponsored by Wispr Flow: the judges already know.
- Voice: plain, factual and calm; no hype; never overstate clinical ability.
- The doctor app is compact, light by default, and its sign-in pages show only the sign-in card.

## Evidence on Hand

- Real: the feature set above, the six safety principles, language coverage, the architecture, the live app, the repo, and the team (Deepu John, team leader; Aditya Namjoshi; Riddhishwar S).
- Absent, so never fabricate: customers, clinics, pilots, testimonials, usage numbers, accuracy benchmarks, clinical validation, pricing.
- Demonstration conversations or screens must be labelled as sample data.

## Product Principles

1. **The doctor decides.** Samvad interprets, drafts and organises; diagnosis, severity, prescriptions and final records belong to the doctor.
2. **Never fake it.** No invented translations, stand-in voices or guessed answers: ask again, show text only, or hand back to the doctor.
3. **The patient's own words stay.** They are stored verbatim, code-mixed English included, beside the translation.
4. **Any language, both directions.** Every language pair is treated the same, not as English-plus-others.
5. **Consent is final.** A patient who declines is never stored.

## Accessibility & Inclusion

- Patients may have low literacy, so voice is the main channel; patient-facing targets are large (64px).
- Every Indian script must render correctly (Noto fonts per script, right-to-left support).
- WCAG AA contrast; respect reduced motion without freezing or strobing animations (the main developer's Windows has reduced motion on).
