# Samvad phone voice agent (Vyora.ai): plan

Status: **approved 10 Dec 2026 with the recommended defaults (D1–D15).** Phase 1 (foundation) is built
and committed, its migrations are applied, the English staging agent exists. Phase A (medicine
reminders) is built and tested in dry run. Not deployed; no calls placed.
Discovery date: 10 Dec 2026. Vyora facts below come from the `vyora` MCP connector (read-only tools)
and the public API docs; anything marked *unconfirmed* is a question for Vyora support (section 9).

Features, all calls placed by Samvad (Vyora is outbound-only), in build order:

| | Feature | Trigger | What the patient hears | What we capture |
|---|---|---|---|---|
| A | Daily medicine reminder | Scheduler, from an **approved** prescription | Today's doses, read from fixed wording | Acknowledged / not, question for the doctor (unverified) |
| B | Follow-up appointment reminder | Scheduler, from `follow_up_date` on an **approved** prescription, or a booked follow-up appointment | Date, time, doctor | Will attend / wants to change |
| C | Booking call | Staff, or a B call where the patient wants another time | 2–3 free slots computed by Samvad | Chosen slot (staff confirm, see D6) |
| D | Prescription read-back | Staff, when the patient asked a question | That patient's approved prescription, read only | The patient's question, logged for the doctor |

---

## 1. Vyora account (read 10 Dec 2026, 8:15 PM IST)

| | |
|---|---|
| Workspace | "DJ's Workspace", role owner |
| Plan | **Builder** |
| Credits | **1,705** (≈ 113 billed minutes) |
| Billing | 15 credits per started 60-second block. A 5-second answered call costs 15. Unanswered and failed calls are free. **Voicemail is charged like an answered call.** Agent evaluation simulations are charged like calls. Credits never expire. |
| Agent slots | 7 on Builder. In use: **Aditi** (ta-IN, outbound) and **Nisha** (hi-IN, outbound). **Arjun** (hi-IN) is archived; whether archived agents still hold a slot is unconfirmed. So 5 free, or 4. |
| Numbers | Calls go out from the **shared Vyora number +91 80314 51321**. No own numbers, no pending orders. |
| Place calls | Allowed now. |
| Campaigns | **Blocked** until the owner verifies their phone number once in the Vyora dashboard. Campaigns dial only 9 AM–9 PM IST. |
| Last 30 days | 3 calls, all answered, 45 credits, avg 42 s. |

### Languages: Samvad's 24 vs Vyora voices (`list_voices`)

| Samvad language | Vyora locale | Voices | Phone calls possible? |
|---|---|---|---|
| English | en-IN | 97 | Yes |
| Hindi | hi-IN | 94 | Yes |
| Tamil | ta-IN | 58 | Yes |
| Kannada | kn-IN | 42 | Yes |
| Telugu | te-IN | 40 | Yes |
| Marathi | mr-IN | 38 | Yes |
| Bengali | bn-IN | 32 | Yes |
| Gujarati | gu-IN | 32 | Yes |
| **Malayalam** | **ml-IN** | **32** (e.g. Anjali, Gauri 2, Ankita 2, Anuja 2, plus many multilingual voices) | **Yes, voices exist.** Creating an ml-IN agent is still unconfirmed. |
| Punjabi | pa-IN | 27 | Yes |
| Odia | **od-IN** (not the standard `or-IN`, which returns 0) | 8 | Yes, with a code mapping `or → od-IN` |
| Urdu, Assamese, Nepali, Kashmiri, Sindhi, Sanskrit | ur/as/ne/ks/sd/sa-IN | 0 | **No** |
| Maithili, Santali, Konkani, Dogri, Manipuri, Bodo, Bhojpuri | (3-letter codes; the API only takes `xx-XX`) | — | **No** |

So Vyora covers exactly Samvad's 11 Sarvam "voice" languages, and none of the others. As in the
interpreter, a patient whose language has no voice is **never called in a stand-in language**; staff
call them, or they get no automated call.

---

## 2. Agent design

### What an agent is (from `get_agent` on Aditi and Nisha)

- A script is free text in five sections (objective, guidelines, task, FAQs, sample conversations)
  read by an LLM. Variables are `{{name}}` placeholders. Vyora derives
  `variables_needed_per_call` from them: **every call must supply all of them**.
  Auto-filled: `callee_name`, `callee_first_name`, `mobile_number`, `previous_context`, `opening_line`.
- "Branching" exists only as prose the LLM follows ("If YES: Move to Step 2"). There is **no
  deterministic switch on a variable** (no `{{#if}}`). Vyora also adds hidden "managed rules"
  (date/time, objection handling, booking where enabled).
- Both existing agents are appointment-confirmation scripts for a generic clinic, with variables
  `appointment_date`, `appointment_time` (+ `required_documents` for Aditi).
- **Safety flag:** both scripts tell the agent *not* to admit being an AI when first asked. For a
  clinic calling patients, the agent should say at the start that this is an automated call from the
  clinic (decision D11).

### Can one agent per language serve A–D by branching on `{{purpose}}`?

Only through prompt instructions ("if `{{purpose}}` is REMINDER do X"), which an LLM may not follow
every time. For clinical content that isn't good enough. **Recommended design: a "thin" agent that
doesn't need to branch.** Samvad composes everything server-side, in the patient's language, from fixed
wording, and the agent only:

1. Says who is calling ("automated call from {{clinic_name}}") and asks for `{{callee_name}}`.
2. If the purpose needs it (D only), asks the identity question in `{{identity_question}}`; if the answer
   is not `{{identity_answer_hint}}`-like, says it will ask staff to call, and ends (see D7).
3. Reads `{{message}}` **word for word**, numbers already written as words.
4. Asks `{{question}}` (one question, e.g. "Did you take this morning's medicine?" or
   "Which of these times suits you: one, two or three?"), reads the answer back
   (Critical Rule 5), and records it.
5. Takes any other question as a note for the doctor and **never answers medical questions**.
6. Closes with `{{closing}}`.

Per-call variables: `clinic_name, purpose_label, message, question, closing, identity_question,
identity_answer_hint` (unused ones sent as a short neutral value such as "-", if Vyora allows it).
Purpose then decides only *what Samvad writes into those variables*, not what the agent decides.

**Agent count = number of languages.**

Must be tested before relying on it (cheap: see section 8): does the agent read a 60–90-word
`{{message}}` verbatim in Tamil/Kannada, or paraphrase it? Is there a length limit on a variable?

### Fallback if verbatim reading or long variables fail

Two agents per language: **Notify** (A + B: fixed script, short variables like `medicine_1_name`,
`medicine_1_when` … up to a small fixed number, yes/no question) and **Converse** (C + D: slot
offer, read-back, question capture). That is **2 × languages**: with 7 slots, 3 languages + 1 test agent.
Per-purpose agents (4 × languages) would fit only one language, so they are not an option on Builder.

### Which languages first (7 slots)

Recommended: **Hindi, Tamil, Kannada, English** (4 agents) + **1 staging agent** (a copy used only
for test calls to allowlisted numbers, so script edits are tried before they reach patients) = 5.
Reasons: they are the only languages with Samvad's reviewed fixed medicine wording
(`prescription_wording.py`: en/hi/kn/ta) and with prescription translations (hi/kn/ta), and
Hindi/Tamil agents already exist and can be rewritten instead of created (decision D4).

**Malayalam next** (slot 6): Vyora has voices, but Samvad has no Malayalam fixed wording yet. It needs
`FREQUENCY`/`ROUTE`/`_UNITS`/`_OPEN` rows reviewed by a native speaker before any Malayalam call reads
a prescription (patients act on that wording). Slot 7 stays free (Telugu or Bengali later, or a spare).

---

## 3. What the code tells us (read 10 Dec 2026)

| Area | Fact | Consequence for calls |
|---|---|---|
| `patients` | `phone` is a 10-digit Indian mobile (`^[6-9][0-9]{9}$`), optional. `language` is a 2–4 letter Samvad code. `consent = 'given'` is **recording consent for the consultation**; patients without it are never stored. | Phone → `+91…` for Vyora. Language → Vyora locale via a table (`or → od-IN`). A phone-call opt-in must be a **separate** record. |
| `appointments` | Mirrored from Google Calendar (calendar wins). `patient_id` linked by trigger. `status` includes `cancelled`, `followUp`. Language falls back to `en` if not in `STT_REST`. | B reads date/time from the row; re-check the calendar before calling. |
| `prescriptions` | One per appointment; `draft → approved` (locked, `approved_at`, initials); reopening returns it to draft and bumps `version`. `follow_up_date`, `follow_up_instructions`. | A, B and D use **only `status = 'approved'`**, and remember the `version` they were built from. Reopening must pause schedules. |
| `prescription_medicines` | `frequency` codes: `once, onceDaily, twiceDaily, threeTimesDaily, fourTimesDaily, every4Hours, every6Hours, every8Hours, every12Hours, morning, bedtime, alternateDays, weekly, asNeeded, other`. `duration_unit`: `days, weeks, months, singleDose, untilReview, longTerm`. `dosage` and `name` are free English text. | Reminder schedule comes from codes (section 4.3). `other` and `asNeeded` never get automatic reminders. |
| `prescription_wording.py` | Fixed wording for frequency, route, duration in **en, hi, kn, ta only**. Free text is translated only to hi/kn/ta. | Calls read codes from this table, never machine-translated. Other languages wait for reviewed wording. |
| Sarvam lesson (memory) | Indic TTS misread digits ("Dolo 650" → "Dolo 6"). | Samvad writes numbers as words in `{{message}}`; must also be checked with Vyora's TTS. |
| `appointment_service.py` / `google_calendar.py` | Booking: check overlaps on the clinic calendar under an in-process lock, insert row, create Meet event. `booked_between()` lists busy slots for all doctors. Calendar is one server-side Google account. | C can compute free slots server-side. **There are no doctor working hours anywhere** (doctors table: code, name, department, active), so clinic hours and slot length need a new setting. |
| `supabase_rest.py`, `security.py`, `metrics.py` | **Every DB call runs as the signed-in doctor's JWT (RLS); there is no service-role key.** The only background task (metrics) uses a doctor's token captured from a request. | A scheduler and a webhook have no user. They need a server identity (decision D1). |
| `config.py` | Settings from env (Railway variables / `backend/.env.local`). | Add `VYORA_*` and `VOICE_*` settings here. |
| Deploy | One Railway service: root `Dockerfile` → Python 3.12 + Caddy; `deploy/start.sh` runs uvicorn on 127.0.0.1:8000 and Caddy on `$PORT`; Caddy forwards `/api/*` (12 MB body cap, `no-store`). | Webhook = `POST /api/voice/vyora/webhook`, public through Caddy, protected by HMAC. One replica today. |
| pg_cron | Not enabled (`perf_events` migration checks for it and says so). | Must be enabled for option 5a. |

---

## 4. Data model (new migration; all tables RLS on, clinic staff read, writes through the backend)

### 4.1 `patient_call_preferences`: phone-call opt-in (separate from recording consent)

| Column | Notes |
|---|---|
| `patient_id` uuid PK → patients | |
| `opted_in` boolean | false by default; no row = no calls |
| `opted_in_at`, `opted_in_by` (staff user) | who recorded it |
| `opt_in_method` | `verbal_in_clinic` / `written` |
| `opt_in_text_version` | which wording the patient agreed to. It must say: automated calls, from a shared number, **recorded and kept by Vyora for up to 60 days** |
| `purposes` text[] | subset of `medicine_reminder, follow_up, booking, prescription_readback` |
| `call_phone` | defaults to `patients.phone`; stored as E.164 |
| `call_language` | defaults to `patients.language`; must have an active agent |
| `preferred_time` time | daily reminder time, inside the calling window |
| `opted_out_at`, `opt_out_source` | `staff`, or `patient_on_call` (from a call outcome, applied at once) |

A patient who says "don't call me" on a call is opted out by the webhook processing, before any human review.

### 4.2 `voice_agents`: language → Vyora agent

`language` (Samvad code, PK) · `vyora_locale` (`hi-IN`, `od-IN` …) · `vyora_agent_id` ·
`role` (`production` / `staging`) · `script_version` · `wording_reviewed` (bool: Samvad's fixed wording
for this language has been reviewed by a native speaker) · `active`. A language is callable only when
`active and wording_reviewed`. Admin-only writes (`ADMIN_EMAILS`).

### 4.3 `reminder_schedules`

`id` · `patient_id` · `kind` (`medicine` / `follow_up`) · `prescription_id` + `prescription_version`
(the approved version it was built from) · `local_time` · `start_date` · `end_date` · `every_n_days`
(1 daily, 2 alternate days, 7 weekly) · `status` (`active / paused / ended`) · `paused_reason`.

Built when a prescription is **approved**; a trigger pauses every schedule of a prescription when it
is reopened (status back to `draft`), so nobody is reminded of a prescription the doctor is changing.

**One call per patient per day at most** (cost and annoyance), at `preferred_time`, listing that day's doses:

| Frequency code | In the daily call | Own schedule? |
|---|---|---|
| `onceDaily, twiceDaily, threeTimesDaily, fourTimesDaily, every4/6/8/12Hours, morning, bedtime` | "Name, dosage, *fixed wording*" | daily |
| `alternateDays` | included on its days only | every 2 days |
| `weekly` | included on its day only | every 7 days |
| `once`, `asNeeded`, `other` | **never** (free text or no schedule) | none |

End date from duration: `days/weeks/months` → approval date + duration; `untilReview` → `follow_up_date`
(or next appointment); `longTerm` → a cap the doctor sets (decision D5); `singleDose` → none.
Follow-up (B): one call the day before the follow-up appointment if one is booked; if only a
`follow_up_date` exists and nothing is booked, the B call offers to book (becomes a C call).

### 4.4 `voice_calls`: call log (one row per attempted call)

`id` · `idempotency_key` **unique** (e.g. `A:<schedule_id>:<date>`, `B:<prescription_id>:<date>`,
`C|D:<staff request id>`) · `patient_id` · `purpose` · `language` · `vyora_agent_id` ·
`to_phone_last4` (full number stays in the preferences row) · `custom_args` jsonb (exactly what the agent
was told to say: the audit trail) · `source_version` (prescription version) · `requested_by`
(staff user or `scheduler`) · `mode` (`dry_run / live`) · `status` (`planned, blocked, dry_run, dialing,
in_progress, completed, no_answer, voicemail, failed`) · `blocked_reason` · `vyora_call_id` **unique** ·
`dialed_at, completed_at, duration_seconds, billed_credits_estimate` · `transcript` (verbatim, Critical
Rule 6) · `analysis` jsonb (Vyora's, **unverified**) · `outcome` (normalised: `acknowledged,
not_taken, wants_reschedule, chose_slot, question_for_doctor, opt_out, wrong_person, unclear`) ·
`needs_review`, `reviewed_by`, `reviewed_at`.

Recordings are never copied into Samvad; only Vyora's `recording_url` link is kept on the call (Vyora keeps the audio up to 60 days) (decision D9, amended 11 Dec 2026).

### 4.5 `vyora_webhook_events`: inbox

`id` · `vyora_call_id` · `event` · `received_at` · `payload` jsonb · `processed_at` · `error`.
Unique `(vyora_call_id, event)`. Events for calls we did not place (dashboard tests, MCP calls) are kept
but never acted on.

### 4.6 C and D side tables

- `voice_slot_offers`: `call_id`, `slots` jsonb (the 2–3 slots offered, numbered), `chosen_index`,
  `booked_appointment_id`, `confirmed_by`. A slot is booked only by the normal `book_appointment`
  path (calendar re-check under the lock), after decision D6.
- `patient_call_questions`: `call_id`, `patient_id`, `question` (verbatim), `language`, `status`
  (`open / answered`), shown to the doctor. The agent never answers them.

---

## 5. Backend pieces

### 5.1 Vyora client: `backend/app/core/vyora.py`

- `httpx.AsyncClient`, base `https://api.vyora.ai`, header `X-API-KEY` from **`VYORA_API_KEY`
  (Railway variable only; never in the repo, never sent to the browser, never logged)**.
- Methods: `list_agents`, `get_agent`, `list_numbers`, `get_call`, and `place_call` (the **only**
  function in the codebase that can dial).
- Client-side rate limit under 60 requests/min; errors mapped to `HTTPException` like `google_calendar.py`;
  timed with `metrics.timed_client("vyora")`.
- On start (and in a health check), `get_agent` for each active agent: refuse to dial an agent whose
  declared variables differ from what Samvad sends (undeclared `custom_args` are silently dropped by Vyora).

### 5.2 Call service: `backend/app/services/voice_call_service.py`

`plan_call(purpose, patient, …) → voice_calls row (planned)`, then `dispatch(row)`, which runs every
guard in order and records the first one that fails as `blocked_reason`:

1. `VOICE_ENABLED` kill switch (default off).
2. Patient opted in, purpose allowed, not opted out.
3. Language has an active, reviewed agent; never a stand-in language.
4. Source still valid: prescription still `approved` at the same `version`; appointment not cancelled.
5. Calling window (default 09:30–20:30 IST; TRAI allows 9–21) and not on a clinic holiday.
6. Idempotency key not used yet (the unique index is the real lock).
7. Per-patient cap: 1 call/day (A+B together), retries counted.
8. Daily cap: `VOICE_DAILY_CALL_CAP` (default 10) and `VOICE_DAILY_CREDIT_CAP` (estimate, default 150).
9. **Allowlist:** if `VYORA_TEST_NUMBERS` is set, only those numbers can be dialled.
10. **Dry run** (`VYORA_DRY_RUN`, on unless set to exactly `false`): store `custom_args` and status `dry_run`; stop.
11. Live: status `dialing`, `place_call`, store `vyora_call_id`.

Message composition (`voice_wording.py`, next to `prescription_wording.py`): fixed sentence templates
per language and purpose, medicine wording from the existing tables, numbers as words, reviewed by a
native speaker per language. Free text (doctor's notes, `frequency_other`) is **not** read on calls in
phase 1.

### 5.3 Webhook: `POST /api/voice/vyora/webhook`

- No user auth; **HMAC check first**: read the raw body, compute
  `"sha256=" + HMAC_SHA256(VYORA_WEBHOOK_SECRET, raw_body)`, compare with `X-Vyora-Signature` using
  `hmac.compare_digest`. Missing or wrong → 401, nothing stored.
- Parse, `insert … on conflict (vyora_call_id, event) do nothing` into the inbox, **return 200 within
  5 s**, and process in a background task (and again from the next scheduler tick if that task died).
- Processing is **idempotent by `call_id`**: update `voice_calls` only if its status is not final;
  map Vyora status → our status; store transcript verbatim; derive `outcome` from `analysis` and mark
  `needs_review`. `opt_out` is applied immediately. Nothing from a call is written to the clinical
  record: outcomes are "patient-reported, unverified" (Critical Rules 1 and 2: Vyora returns no
  confidence for what it heard).
- Replay: the signature has no timestamp (unconfirmed); idempotency makes a replay harmless.

### 5.4 Staff endpoints (clinic staff JWT, like the rest of the API)

Opt-in record/withdraw; preview "what this call would say"; request a C or D call; call log and review
queue; confirm a chosen slot; mark a doctor question answered.

### 5.5 Server identity (decision D1)

The scheduler and webhook have no doctor token. Recommended: a **Supabase secret key** (`sb_secret_…`,
`SUPABASE_SECRET_KEY` on Railway) used **only** by a small `voice_repository.py` that touches the voice
tables and reads approved prescriptions; never by the existing doctor-facing code paths. Alternative:
`security definer` RPCs callable by an internal role, which is more SQL but no service key.

---

## 6. Running the daily job (there is no scheduler yet)

Whatever triggers it, the job is a **tick**: `POST /api/voice/tick` (protected by `VOICE_TICK_SECRET`)
finds calls due in the next interval, plans them and dispatches them. Because of the idempotency keys a
tick can run twice, late, or in parallel without double-dialling, so the trigger only has to be "often enough".

| | pg_cron + pg_net → backend | Railway cron service | In-process (asyncio in FastAPI lifespan) |
|---|---|---|---|
| How | `cron.schedule('*/5 * * * *', net.http_post('…/api/voice/tick', secret from Vault))` | Second Railway service, same image, start command `python -m app.jobs.voice_tick`, cron schedule | Loop started in `lifespan`, like `metrics.start()` |
| Survives redeploys/restarts | Yes (lives in Postgres) | Yes | **No**: ticks are lost during restarts; must catch up on boot |
| Double runs with more replicas | No (one DB job) | No | **Yes**, unless leader-locked |
| Visibility | `cron.job_run_details`, `net._http_response` | Railway logs per run | App logs only |
| Setup | Enable `pg_cron` + `pg_net`; secret in Vault; job in a migration | Extra service (cost), configured in the Railway UI (no config-as-code since railway.json was removed), duplicate env vars | None |
| Failure mode | Backend down → tick fails, next tick catches up | Image build or env drift between services | App sleeping or crashed → no calls, silently |

**Recommendation: pg_cron + pg_net every 5 minutes**, with the tick idempotent and also run once at
backend start-up. It's one moving part in a system we already have, it's visible in SQL, and it doesn't
depend on the web process staying up. In-process stays as the local-dev trigger only
(`VOICE_INPROCESS_TICK=true`).

---

## 7. Cost guards (defaults ship safe)

| Guard | Default | Where |
|---|---|---|
| `VOICE_ENABLED` | `false` | nothing dials or even plans live calls |
| `VYORA_DRY_RUN` | `true` (anything but `false`) | full pipeline, no Vyora call |
| `VYORA_TEST_NUMBERS` | the owner's own number(s) | only these can be dialled while set |
| `VOICE_DAILY_CALL_CAP` | 10 | count of `dialing+` rows today |
| `VOICE_DAILY_CREDIT_CAP` | 150 (≈ 10 one-minute calls) | estimate: 15 × ceil(expected seconds / 60) |
| Per-patient | 1 call/day; 1 retry for no-answer (decision D10) | service |
| Calling window | 09:30–20:30 IST | service (Vyora enforces 9–21 for campaigns only, unconfirmed for single calls) |
| Max call length | script asks for brevity; alert if a call bills > 3 blocks | webhook |
| Credit floor | stop live dialling below 200 credits, if Vyora exposes the balance by API (unconfirmed) | service |
| Voicemail | charged, so the script hangs up on voicemail at once (unconfirmed it can) | agent script |

Rough budget: the current 1,705 credits are about 113 one-minute calls. A daily reminder for one patient
for 30 days is ~450 credits; ten such patients cost more than one Builder month. Medicine reminders must
be opt-in and time-limited (decision D5).

---

## 8. Testing without spending credits

1. **Unit tests** (pytest, existing `backend/tests` style): schedule builder over every frequency and
   duration code; message composer per language (snapshot the exact text); guard order; idempotency keys.
2. **Fake Vyora**: `httpx.MockTransport` for `place_call`/`get_call`/`get_agent`; assert `place_call`
   is never reached in dry-run, outside the window, over the cap, or for a non-allowlisted number.
3. **Webhook tests**: payloads signed with a test secret; wrong signature → 401; duplicate → one update;
   unknown `call_id` → stored, ignored; reprocessing after a crash.
4. **Dry-run in production**: enable the scheduler with `VYORA_DRY_RUN=true` for a few days; review the
   `voice_calls` rows (who would have been called, what they would have heard) in the staff UI.
5. **Free live reads**: `GET /v1/agents` to check declared variables match; `GET /v1/calls` to reconcile.
6. **Vyora dashboard test calls**: the overview shows 1 test call with 0 credits charged in the last 30
   days, so browser test calls may be free (unconfirmed; ask support). Note: evaluation *simulations*
   are charged.
7. **First live calls**: allowlist = the owner's phone, cap 3/day, staging agent, about 10 calls total
   (≤ 150 credits) to check: verbatim reading of `{{message}}`, numbers in Tamil/Kannada, voicemail
   behaviour, webhook arrival and signature format.

---

## 9. Questions for Vyora support

1. **Variables:** is there a maximum length for a `custom_args` value? Will the agent read a 60–90-word
   variable verbatim? Any conditional syntax in scripts? Must every declared variable be sent on every
   call, and may a value be empty?
2. Are `custom_args` echoed in the webhook payload, including undeclared ones (so we can pass our own call id)?
3. **Webhook:** event types besides `call_completed` (no answer, failed, voicemail)? Retries and backoff?
   Is a timestamp signed (replay protection)? Source IP ranges? Exact signature header format?
4. Is there an API endpoint for the **credit balance** (for a credit floor)?
5. Concurrency limit on Builder? Does the 60 requests/min limit include `POST /v1/calls`?
6. Does the **9 AM–9 PM IST** rule apply to single API calls too? How are **DND/NCPR** and TRAI
   rules handled for transactional healthcare reminders?
7. **Recordings:** can recording be turned off per agent or per call? Can retention be shorter than
   60 days? Can we delete a call's recording/transcript by API? Where is data stored (India?), which
   sub-processors (LLM, TTS) hear the calls, is call content used for training, and is there a
   **DPDP Act** data-processing agreement?
8. **Malayalam:** can an agent be created with `ml-IN`? Confirm `od-IN` is the Odia code. Plans for Urdu or Assamese?
9. **Shared number:** what happens when a patient calls +91 80314 51321 back? Price of a dedicated
   number on Builder; caller-ID name?
10. Do **archived agents** count toward the 7-agent limit? Can they be deleted?
11. **Voicemail detection:** can the agent hang up on voicemail (it's charged)?
12. Are **dashboard browser test calls** free? Is there a sandbox or test API key that never dials or charges?
13. Can the post-call **analysis** use our own schema (e.g. `chose_slot: 1|2|3`, `opt_out: bool`)?
14. Mid-call HTTP tools / function calling (to check a slot live): on the roadmap?
15. Can the hidden "managed rules" be limited, e.g. make sure an agent never books through its own
    Google Calendar integration?
16. Can `secondary_language` be set to none, so a Tamil call never drifts into English or Hindi?
17. How reliably are digits spoken in ta-IN / kn-IN / ml-IN, or should we always send numbers as words?

---

## 10. Decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| D1 | Server identity for scheduler and webhook | Supabase secret key, used only by the voice repository |
| D2 | Scheduler | pg_cron + pg_net every 5 min, calling an idempotent tick |
| D3 | First languages | hi, ta, kn, en + 1 staging agent; Malayalam after native review of its fixed wording |
| D4 | Existing agents Nisha (hi) and Aditi (ta) | Rewrite them to the thin script (keeps slots) rather than create new |
| D5 | Medicine reminders | One call/day per patient, combined doses, opt-in, capped (e.g. first 14 days, or a doctor-set end date for `longTerm`) |
| D6 | Booking (C): who confirms the chosen slot | Staff confirm in phase 1 (outcome is AI-heard and unverified); auto-book later if accurate |
| D7 | Identity check before a prescription read-back (D) | Agent asks for the patient's age or year of birth before reading; no match → no read-back, staff call back. D only on staff request |
| D8 | Opt-in wording and who records it | Staff record a verbal or written opt-in with a fixed text version that mentions Vyora's 60-day recordings |
| D9 | Recordings and transcripts | Store transcripts (verbatim, Rule 6); don't store or download recordings |
| D10 | No-answer retry | One retry 30 min later, inside the window |
| D11 | AI disclosure | Agent says "automated call from <clinic>" at the start; drop the "don't admit being AI" lines in the current scripts |
| D12 | Shared vs dedicated number | Shared for the pilot; dedicated before real patients if support says call-backs go nowhere |
| D13 | Clinic hours and slot length for C | New setting (no working hours exist today), e.g. Mon–Sat 09:00–17:00, 15-min slots |
| D14 | Caps and allowlist values | 10 calls/day, 150 credits/day, allowlist = the owner's phone until go-live |
| D15 | Clinic name spoken on calls | Needed for `{{clinic_name}}` |

## 11. Build phases (after approval)

1. **Foundation:** migration (4.1–4.6, RLS), settings, Vyora client, guards, dry-run, webhook + inbox,
   tick endpoint, pg_cron job, staff opt-in UI, call log page. No live calls.
2. **A** medicine reminders (dry-run → allowlisted live → pilot patients).
3. **B** follow-up reminders.
4. **C** booking calls (slot computation + staff confirm).
5. **D** prescription read-back (identity check, question log).

Each phase ends with a pause and summary (what works, what's mocked, risks) before the next.

### Phase 1 as built (10 Dec 2026)

| Piece | Where |
|---|---|
| Tables, RLS, opt-in stamping trigger, pause-on-reopen trigger | `supabase/migrations/20261210120000_voice_calls.sql` |
| pg_cron + pg_net job calling the tick every 5 min (reads Vault secrets `voice_tick_url`, `voice_tick_secret`; does nothing until both exist) | `supabase/migrations/20261210121000_voice_tick_cron.sql` |
| Settings (all off / dry run by default) | `backend/app/core/config.py`, `backend/.env.example` |
| Vyora client (the only `place_call`), guards, wording, dispatch / webhook processing / tick | `backend/app/core/vyora.py`, `backend/app/services/voice_*.py` |
| Endpoints `/api/voice/*` (webhook, tick, status, calls, opt-in, operator test call, agent/number lookups) | `backend/app/api/endpoints/voice.py` |
| Tests (fake Supabase + fake Vyora; assert nothing dials when it mustn't) | `backend/tests/test_voice.py` |
| Opt-in section on the patient page; Phone calls page (sidebar) | `frontend/src/features/voice/`, `frontend/src/pages/phone-calls-page.tsx` |

Not yet: staff review of calls, translations of the opt-in text (English only; other UI languages
fall back to it), the production thin-script agents (D4).

Done 10 Dec 2026 after Phase 1: both migrations applied to the live project (the cron job
`samvad-voice-tick` is scheduled and idles until its Vault secrets exist); staging agent
"Samvad staging (English)" created in Vyora (id `6d5996ad-e003-4576-af82-5863da5ae084`, voice Kashish 2,
the eight thin-script variables, "automated call" intro, no persona name) and registered in
`voice_agents` as `en`/staging, active, wording not reviewed (test calls only).
Still to set in the Vyora dashboard by hand: post-call analysis custom fields `outcome` (one of the
outcome values in 4.4) and `opt_out` (yes/no). Without them every answered call is "unclear" and needs
review, and a "stop calling" is only caught by staff reading the transcript.

### Phase D as built (14 Dec 2026, dry run only): prescription read-back calls

Decided with the user: English only for now (numbers in words are English-only; hi/kn/ta patients are
called by hand); identity check by age (the recorded age, one year either side). Patients cannot call in.

- Started by staff only: "Call with prescription" on the patient page, on a question from a medicine
  reminder call (patient page, Questions from calls) and on a reminder call answered with a question
  (Phone calls). `POST /api/voice/readback-calls/preview` shows exactly what will be read;
  `POST /api/voice/readback-calls` (with a `requestId`) reads the prescription again and dispatches through
  every guard. Needs the patient's `prescription_readback` opt-in. One read-back call per patient a day;
  it may follow that day's reminder call.
- What it carries (custom_args, to the registered call number; no Vyora knowledge base): ONLY the patient's
  current approved prescription, and of it only each medicine's name, dose, how often and how long, in words
  (`services/spoken_prescription.py`, `services/prescription_readback.py`). Never the doctor's notes,
  instructions, route or follow-up text; a medicine with instructions gets the fixed sentence "Your doctor also
  wrote instructions for this medicine on your printed prescription."
- Refused (staff call by hand): the latest prescription is a draft or reopened (an older approved one is never
  read instead); any dose that isn't one number and one known unit ("1-0-1", "500 mg + 125 mg"); free-text
  frequency; a ratio in a name ("500/125"); more than 8 medicines; no age on file; any language but English.
  All or nothing: never a partial list.
- On the call (the agent's existing script): name, then age, then the message word for word; anything else gets
  "I'll pass your question to the doctor, and the clinic will get back to you."
- After the call (all purposes, not just D): Claude reads the transcript; each question the patient raised is
  kept VERBATIM in `patient_call_questions` only if found word for word in a patient line, with the lines
  around it; the English is unverified. Claude also checks the agent's lines against the message: anything
  about medicines or health not in it is stored quoted (`voice_calls.off_script_quote`) and flagged on Phone
  calls. Either makes the call "Needs review".
- Patient page: "Questions from calls" lists them for the doctor; "Mark answered" is stamped with who and when.
- Migration `supabase/migrations/20261214090000_voice_readback.sql`.

### Phase C as built (13 Dec 2026, dry run only): booking calls

Decided with the user: slots from `VOICE_BOOKING_HOURS` (default Mon-Sat 09:30-13:00, 16:00-19:00),
30-minute slots, with the patient's last doctor (staff can change it), 3 slots on 3 different days from
tomorrow or the follow-up date within 14 days; moving an appointment: the Confirm dialog offers "Cancel
APT-####", ticked; a booking call needs the patient's `booking` opt-in. Patients cannot call in.

- Started by staff only: "Call to book" on the patient page (`patientId`), "Call to book a new time" on an
  appointment (`appointmentId`, APT-####) and on a follow-up answered "wants a different time"
  (`followUpCallId`). `POST /api/voice/booking-calls/preview` shows the slots and the exact words;
  `POST /api/voice/booking-calls` (with a `requestId`, so a double click is one call) works the slots out
  again on the server and dispatches through every guard. A booking call counts only against other booking
  calls that day (it may follow that day's follow-up call; one booking call per patient a day).
- Slots (`services/booking_calls.py`): clinic hours minus every non-cancelled appointment of that doctor
  or that patient in the Google Calendar (`appointment_service.booked_between`, GOOGLE_CALENDAR_ID); the
  first free slot of each of the first 3 days that have one; fewer than 2 means staff call by hand.
- What it says: "{doctor} has these times free for you. Option one: ... Option two: ...", then "Which of
  these times suits you ... Or say none of these." and "The clinic will confirm the time with you."
  No prescription, medicine or medical content. en final; hi/kn/ta DRAFTS.
- After the call (never during it): Claude reads the transcript (`call_answers`, booking choices,
  `chosen_option` checked against the number of slots offered). A clear pick makes the request
  `proposed` (unverified); none / unclear / no answer makes it `manual`.
- Staff: Phone calls → "Booking requests" (`GET /api/voice/booking-offers`). Confirm
  (`POST /api/voice/booking-offers/{call_id}/confirm`) books through `appointment_service.book_appointment`,
  which re-checks the slot against the calendar at that moment (409 "no longer free"); a request that came
  from a follow-up becomes a `followUp` appointment; the old appointment is cancelled if ticked. "Done by
  hand" closes it. Both are stamped with who and when.
- Migration `supabase/migrations/20261213090000_voice_booking.sql`: `voice_slot_offers.state`, doctor, the
  appointment being moved, the follow-up call, the confirmed slot; staff update grant and policy.
- Watch: Vyora adds its own "booking where enabled" rules to agents; Vyora's built-in booking must stay
  off, since Samvad books only after staff confirm. The patient is not told automatically once staff
  confirm: staff let them know (the follow-up reminder the day before also says the time).

### Phase B as built (12 Dec 2026, dry run only): follow-up visit reminders

Decided with the user: call the day before a booked follow-up; with only a `follow_up_date` and
nothing booked, call 3 days before; on a day with a follow-up call the medicine reminder is skipped
(logged as blocked "Skipped"); a transcript reading that the patient asked not to be called stops calls at once.

- Planner `services/follow_up_reminders.py` (runs before the medicine planner in each tick):
  - booked: appointment `status = 'followUp'` tomorrow (IST), at the patient's preferred time or 10:00;
    key `B:appt:<id>:<date>T<HH:MM>` (a moved appointment is a new call);
  - not booked: the latest APPROVED prescription's `follow_up_date` 1-3 days ahead, the day after the visit
    at the earliest, and no appointment (scheduled/followUp/active/needsReview) from today on; key
    `B:rx:<id>:v<version>:<date>`; one retry 30 min after no answer for both.
- What it says (`custom_args.message`, same thin-script agents, purpose `follow_up`): date and time in words,
  the doctor's name as written, the doctor's follow-up instructions as written (in hi/kn/ta only from
  the approved translation; over 300 characters or untranslated, "the instructions are on your
  prescription"), then "Will you be able to come at that time / on that day?". hi/kn/ta say quarter
  hours only; another minute blocks the call for staff. en final, hi/kn/ta DRAFTS (wording_reviewed gate).
- Reading the answer (Builder plan has no post-call fields): `services/call_answers.py`, Claude on
  Bedrock with a forced tool call, for follow-up and medicine-reminder calls, from the webhook's
  background task and every tick (48 h window). Checks: the quoted patient words must be in the
  patient's lines of the transcript, confidence < 0.4 is "unclear", < 0.7 needs review. Stored as
  `outcome_source = 'claude'` with confidence, the verbatim quote and an English note: UNVERIFIED
  until staff check it. Vyora's fields, if the plan ever has them, still win (`outcome_source = 'vyora'`).
- Staff: "Follow-up visits" on the Phone calls page (`GET /api/voice/follow-ups`, one row per visit),
  "Answer is right" or a one-click correction (`POST /api/voice/calls/{id}/review`, stamped with who
  and when). "Wants a different time" shows "Call to book a new time", disabled until feature C exists.
- Migration `supabase/migrations/20261212090000_voice_follow_up.sql`: the visit on each call, outcome
  `confirmed`, the outcome's source/confidence/evidence/note, and a staff update grant for checking.
- Not done: re-reading the Google Calendar before a call (the appointments mirror is used as synced),
  digits inside the doctor's instructions are read by the TTS as written.

### Foundation additions (11 Dec 2026)

Migration `supabase/migrations/20261211090000_voice_foundation_additions.sql` (**not applied yet**;
apply it before deploying this code, which reads its new columns):
- `patient_call_preferences.opt_in_text`: the exact wording shown, stored with its version.
- `voice_calls.recording_url`: Vyora's link only (D9 amended: keep the reference, never the audio).
- Clinic staff (only) can map a language to a Vyora agent and turn it on or off
  (`GET/PUT /api/voice/agents`, `PATCH /api/voice/agents/{id}`, switches on the Phone calls page).
  The API refuses an agent whose Vyora language isn't exactly that language's locale. Changing the
  agent id resets `wording_reviewed` (trigger); marking wording reviewed stays an operator step in SQL.

Behaviour:
- Setting names `VYORA_DRY_RUN` and `VYORA_TEST_NUMBERS` (the older `VOICE_*` names still work: dry run
  unless every name that is set says exactly `false`; both number lists count).
- No `VYORA_API_KEY` = phone calls off entirely, dry runs included (fail closed).
- Guards also refuse an agent row filed under another language; live calls also refuse a Vyora agent
  whose language differs (no stand-in voices).
- 429: wait Retry-After (or 1, 2, 4 s), up to 4 attempts and 30 s in all; safe for a dial too.
- Dry run logs the request's shape (agent, last 4 digits, variable names), not patient details; the
  full payload is on the call's row and shown in the call log.
- Patient page: warns when the call language has no enabled agent (no calls) vs. an unreviewed one,
  and lists the patient's last 5 calls.

### Phase A as built (10 Dec 2026, dry run only)

`backend/app/services/medicine_reminders.py`, registered as the tick's planner; tests in
`backend/tests/test_medicine_reminders.py`. Choices (the safer reading of D5 where the plan left room):
- Read only from the patient's **latest** approved prescription; earlier ones are never read.
- Day 0 = approval day (IST); calls from day 1, at the patient's preferred time (10:00 if none), to the
  end of each medicine's course, the follow-up date for `untilReview`, and at most
  `VOICE_REMINDER_MAX_DAYS` (14) days, which is the only limit for `longTerm`.
- `once`, `asNeeded`, `other` frequencies and `singleDose` never; `alternateDays` / `weekly` on their days.
- Name and dosage as written, frequency and route from `prescription_wording.py`; free text never read.
- More than 6 medicines due → blocked ("the clinic should call instead"), never a partial list.
- Languages en/hi/kn/ta only (others blocked with a reason). hi/kn/ta sentence templates are drafts
  and reach patients only once that language's production agent is `wording_reviewed`.
- Key `A:<prescription>:v<version>:<date>`; one retry 30 min after no answer (D10); nothing is planned
  outside calling hours, so a late tick doesn't use up the day.
- The call log shows each call's message ("What the call says"), dry runs included.
- `reminder_schedules` is not used by A: reminders are derived from the approved prescription at each
  tick, so reopening a prescription stops them at once without a stored schedule.

Before the first live test call, in order (each needs the owner):
1. Apply both migrations (enables `pg_cron` and `pg_net`).
2. Railway variables: `SUPABASE_SECRET_KEY`, `VYORA_API_KEY`, `VYORA_WEBHOOK_SECRET`,
   `VYORA_FROM_NUMBER_ID`, `VOICE_TICK_SECRET`, `CLINIC_NAME`, `VYORA_TEST_NUMBERS` (owner's phone),
   `VOICE_ENABLED=true`, still `VYORA_DRY_RUN=true`.
3. Vault secrets `voice_tick_url` (`https://<host>/api/voice/tick`) and `voice_tick_secret`.
4. Vyora dashboard: webhook URL `https://<host>/api/voice/vyora/webhook`, copy its `whsec_` secret.
5. D4: a staging thin-script agent with exactly the variables in `THIN_SCRIPT_VARIABLES`; a
   `voice_agents` row for it (role `staging`).
6. Dry-run test call (`POST /api/voice/test-call`), check the row, then `VYORA_DRY_RUN=false` for one
   allowlisted call.
