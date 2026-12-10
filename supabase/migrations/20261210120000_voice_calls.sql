-- Phone calls placed by Samvad through Vyora.ai (outbound only). Foundation for:
--   A daily medicine reminders, B follow-up reminders, C booking calls, D prescription read-back.
-- Plan: docs/voice-agent/PLAN.md.
--
-- Who writes what:
--   * Clinic staff record a patient's phone-call opt-in (their own token, RLS below).
--   * Everything else (call log, schedules, webhook inbox) is written only by the backend with
--     the Supabase secret key (service_role), from the scheduler tick and the Vyora webhook,
--     which have no signed-in user. Staff can read the call log and schedules.
--   * voice_agents (language -> Vyora agent) is edited in the Supabase SQL editor by an operator.
--
-- The phone-call opt-in is separate from patients.consent (recording consent for the
-- consultation): Vyora records every call and keeps it for up to 60 days, and the patient agrees
-- to that, and to automated calls, on its own.

-- ---------------------------------------------------------------------------
-- Phone-call opt-in, one row per patient. No row = never called.
-- ---------------------------------------------------------------------------
create table public.patient_call_preferences (
  patient_id uuid primary key references public.patients (id) on delete cascade,
  opted_in boolean not null default false,
  opted_in_at timestamptz,
  opted_in_by uuid references auth.users (id) on delete set null,
  opt_in_method text check (opt_in_method in ('verbal_in_clinic', 'written')),
  -- Which wording the patient agreed to (the app shows it; see voice-api.ts OPT_IN_TEXT).
  opt_in_text_version text check (char_length(btrim(opt_in_text_version)) between 1 and 40),
  purposes text[] not null default '{}'
    check (purposes <@ array['medicine_reminder', 'follow_up', 'booking', 'prescription_readback']),
  call_phone text check (call_phone ~ '^\+91[6-9][0-9]{9}$'),
  call_language text check (char_length(call_language) between 2 and 4),
  -- Daily reminder time, inside the calling window (TRAI: 9 AM-9 PM; Samvad keeps 9:30-8:30).
  preferred_time time check (preferred_time between '09:30' and '20:30'),
  opted_out_at timestamptz,
  opt_out_source text check (opt_out_source in ('staff', 'patient_on_call')),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patient_call_preferences_opt_in_complete check (
    not opted_in or (
      opted_in_at is not null and opt_in_method is not null and opt_in_text_version is not null
      and call_phone is not null and call_language is not null and cardinality(purposes) > 0
    )
  )
);

comment on table public.patient_call_preferences is
  'Phone-call opt-in for automated Vyora calls; separate from recording consent (patients.consent).';

-- Who and when come from the session, never from the request. Opting out keeps the old opt-in
-- details for the audit trail; opting in again starts a new one.
create or replace function public.stamp_call_preferences()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.opted_in and (tg_op = 'INSERT' or not old.opted_in) then
    new.opted_in_at := now();
    new.opted_in_by := auth.uid();
    new.opted_out_at := null;
    new.opt_out_source := null;
  elsif tg_op = 'UPDATE' and old.opted_in and not new.opted_in then
    new.opted_out_at := now();
    new.opt_out_source := coalesce(new.opt_out_source, 'staff');
  elsif tg_op = 'UPDATE' and not old.opted_in and not new.opted_in then
    -- Already opted out: keep when and how (a second "stop" never rewrites the audit trail).
    new.opted_out_at := old.opted_out_at;
    new.opt_out_source := old.opt_out_source;
  end if;
  if tg_op = 'UPDATE' and old.opted_in and new.opted_in then
    -- An edit (purposes, time, phone) keeps the original opt-in stamp.
    new.opted_in_at := old.opted_in_at;
    new.opted_in_by := old.opted_in_by;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

create trigger patient_call_preferences_stamp
before insert or update on public.patient_call_preferences
for each row execute function public.stamp_call_preferences();

-- ---------------------------------------------------------------------------
-- Language -> Vyora agent. A language is called only when its row is active and Samvad's fixed
-- wording for it has been reviewed by a native speaker. Never a stand-in language.
-- ---------------------------------------------------------------------------
create table public.voice_agents (
  id uuid primary key default gen_random_uuid(),
  language text not null check (char_length(language) between 2 and 4),
  vyora_locale text not null check (vyora_locale ~ '^[a-z]{2}-[A-Z]{2}$'),
  vyora_agent_id text not null check (char_length(btrim(vyora_agent_id)) between 1 and 100),
  role text not null check (role in ('production', 'staging')),
  script_version text not null default 'v1' check (char_length(script_version) between 1 and 40),
  wording_reviewed boolean not null default false,
  active boolean not null default false,
  notes text check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (language, role)
);

comment on table public.voice_agents is 'Vyora agent per language (one thin-script agent per language). Operator-edited.';

create trigger voice_agents_set_updated_at
before update on public.voice_agents
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Reminder schedules, built only from APPROVED prescriptions (Critical Rule 1).
-- ---------------------------------------------------------------------------
create table public.reminder_schedules (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id) on delete cascade,
  kind text not null check (kind in ('medicine', 'follow_up')),
  prescription_id uuid not null references public.prescriptions (id) on delete cascade,
  -- The approved version it was built from; a reminder is never read from another version.
  prescription_version integer not null check (prescription_version >= 1),
  local_time time not null check (local_time between '09:30' and '20:30'),
  start_date date not null,
  end_date date not null,
  every_n_days smallint not null default 1 check (every_n_days between 1 and 31),
  status text not null default 'active' check (status in ('active', 'paused', 'ended')),
  paused_reason text check (char_length(paused_reason) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reminder_schedules_dates check (end_date >= start_date)
);

create index reminder_schedules_due_idx on public.reminder_schedules (status, local_time) where status = 'active';
create index reminder_schedules_prescription_idx on public.reminder_schedules (prescription_id);
create index reminder_schedules_patient_idx on public.reminder_schedules (patient_id);

create trigger reminder_schedules_set_updated_at
before update on public.reminder_schedules
for each row execute function public.set_updated_at();

-- Reopening a prescription (approved -> draft) pauses its reminders at once: nobody is reminded
-- of a prescription the doctor is changing. Runs as the table owner: doctors cannot write schedules.
create or replace function public.pause_reminders_on_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status <> 'approved' then
    update public.reminder_schedules
    set status = 'paused', paused_reason = 'prescription_reopened'
    where prescription_id = new.id and status = 'active';
  end if;
  return new;
end;
$$;

revoke all on function public.pause_reminders_on_reopen() from public, anon, authenticated;

create trigger prescriptions_pause_reminders
after update of status on public.prescriptions
for each row execute function public.pause_reminders_on_reopen();

-- ---------------------------------------------------------------------------
-- Call log: one row per attempted call (dry runs and blocked attempts included).
-- ---------------------------------------------------------------------------
create table public.voice_calls (
  id uuid primary key default gen_random_uuid(),
  -- e.g. 'A:<schedule>:<date>'. The unique index is the lock that stops a double dial.
  idempotency_key text not null unique check (char_length(idempotency_key) between 1 and 200),
  patient_id uuid references public.patients (id) on delete set null,
  purpose text not null
    check (purpose in ('medicine_reminder', 'follow_up', 'booking', 'prescription_readback', 'test')),
  language text not null check (char_length(language) between 2 and 4),
  vyora_agent_id text check (char_length(vyora_agent_id) <= 100),
  -- The full number stays in patient_call_preferences.
  to_phone_last4 text check (to_phone_last4 ~ '^[0-9]{4}$'),
  -- Exactly what the agent was told to say: the audit trail.
  custom_args jsonb not null default '{}'::jsonb check (jsonb_typeof(custom_args) = 'object'),
  source_version integer,
  requested_by uuid references auth.users (id) on delete set null,  -- null: the scheduler
  mode text not null check (mode in ('dry_run', 'live')),
  status text not null default 'planned' check (status in (
    'planned', 'blocked', 'dry_run', 'dialing', 'registered', 'ongoing', 'completed', 'no_answer', 'voicemail', 'failed'
  )),
  blocked_reason text check (char_length(blocked_reason) <= 300),
  vyora_call_id text unique check (char_length(vyora_call_id) <= 100),
  vyora_status text check (char_length(vyora_status) <= 60),
  dialed_at timestamptz,
  completed_at timestamptz,
  duration_seconds integer check (duration_seconds >= 0),
  billed_credits_estimate integer check (billed_credits_estimate >= 0),
  -- The patient's words verbatim (Critical Rule 6); Vyora's analysis is unverified.
  transcript jsonb,
  analysis jsonb,
  outcome text check (outcome in (
    'acknowledged', 'not_taken', 'wants_reschedule', 'chose_slot', 'question_for_doctor', 'opt_out', 'wrong_person', 'unclear'
  )),
  needs_review boolean not null default false,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  error text check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.voice_calls is 'Every automated call Samvad attempted through Vyora (dry runs and blocked attempts too).';

create index voice_calls_created_idx on public.voice_calls (created_at desc);
create index voice_calls_patient_idx on public.voice_calls (patient_id, created_at desc);
create index voice_calls_open_idx on public.voice_calls (status, dialed_at) where status in ('dialing', 'registered', 'ongoing');

create trigger voice_calls_set_updated_at
before update on public.voice_calls
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Webhook inbox: every signed delivery, stored before it is processed (idempotent per call+event).
-- Holds transcripts, so only the backend reads it.
-- ---------------------------------------------------------------------------
create table public.vyora_webhook_events (
  id bigint generated always as identity primary key,
  vyora_call_id text check (char_length(vyora_call_id) <= 100),
  event text not null check (char_length(event) between 1 and 60),
  received_at timestamptz not null default now(),
  payload jsonb not null,
  processed_at timestamptz,
  error text check (char_length(error) <= 500),
  unique (vyora_call_id, event)
);

create index vyora_webhook_events_unprocessed_idx on public.vyora_webhook_events (received_at) where processed_at is null;

-- ---------------------------------------------------------------------------
-- C (booking) and D (read-back) side tables. Filled from Phase C / D on.
-- ---------------------------------------------------------------------------
create table public.voice_slot_offers (
  call_id uuid primary key references public.voice_calls (id) on delete cascade,
  -- [{"index": 1, "date": "2026-12-18", "start": "10:00", "end": "10:15", "doctor_code": "DOC-01"}, ...]
  slots jsonb not null check (jsonb_typeof(slots) = 'array'),
  chosen_index smallint check (chosen_index between 1 and 5),
  booked_appointment_id uuid references public.appointments (id) on delete set null,
  confirmed_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.patient_call_questions (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.voice_calls (id) on delete cascade,
  patient_id uuid references public.patients (id) on delete cascade,
  question text not null check (char_length(btrim(question)) between 1 and 2000),  -- verbatim
  language text not null check (char_length(language) between 2 and 4),
  status text not null default 'open' check (status in ('open', 'answered')),
  answered_by uuid references auth.users (id) on delete set null,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);

create index patient_call_questions_open_idx on public.patient_call_questions (status, created_at) where status = 'open';

-- ---------------------------------------------------------------------------
-- Grants and row-level security.
-- ---------------------------------------------------------------------------
alter table public.patient_call_preferences enable row level security;
alter table public.voice_agents enable row level security;
alter table public.reminder_schedules enable row level security;
alter table public.voice_calls enable row level security;
alter table public.vyora_webhook_events enable row level security;
alter table public.voice_slot_offers enable row level security;
alter table public.patient_call_questions enable row level security;

revoke all on public.patient_call_preferences, public.voice_agents, public.reminder_schedules, public.voice_calls,
  public.vyora_webhook_events, public.voice_slot_offers, public.patient_call_questions from anon, authenticated;

-- The backend's secret key (service_role) bypasses RLS; granted explicitly so it never depends on defaults.
grant all on public.patient_call_preferences, public.voice_agents, public.reminder_schedules, public.voice_calls,
  public.vyora_webhook_events, public.voice_slot_offers, public.patient_call_questions to service_role;

grant select, insert, update on public.patient_call_preferences to authenticated;
grant select on public.voice_agents, public.reminder_schedules, public.voice_calls, public.voice_slot_offers to authenticated;
grant select, update (status, answered_by, answered_at) on public.patient_call_questions to authenticated;

create policy "Clinic staff read call preferences"
on public.patient_call_preferences for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff record call preferences"
on public.patient_call_preferences for insert to authenticated
with check ((select public.is_clinic_staff()));

create policy "Clinic staff change call preferences"
on public.patient_call_preferences for update to authenticated
using ((select public.is_clinic_staff()))
with check ((select public.is_clinic_staff()));

create policy "Clinic staff read voice agents"
on public.voice_agents for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read reminder schedules"
on public.reminder_schedules for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read the call log"
on public.voice_calls for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read slot offers"
on public.voice_slot_offers for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read patient questions"
on public.patient_call_questions for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff answer patient questions"
on public.patient_call_questions for update to authenticated
using ((select public.is_clinic_staff()))
with check ((select public.is_clinic_staff()));
