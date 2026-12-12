-- Phone calls, feature B: follow-up visit reminders (docs/voice-agent/PLAN.md, "Phase B as built").
--   * a follow-up call remembers which visit it was about (the booked appointment, or only the
--     prescription's follow-up date), so staff see the list without opening each call;
--   * a new outcome, 'confirmed' (the patient said they will come);
--   * where the outcome came from. On Vyora's Builder plan there are no post-call fields, so Claude
--     reads the transcript: its reading is UNVERIFIED until a member of staff checks it, and it keeps
--     the patient's own words it relied on (outcome_evidence, verbatim) and its confidence;
--   * clinic staff can check a call's outcome (or correct it), stamped with who and when.

alter table public.voice_calls
  add column appointment_id uuid references public.appointments (id) on delete set null,
  add column follow_up_date date,
  add column follow_up_time time,  -- null when nothing is booked yet
  add column doctor_name text check (char_length(btrim(doctor_name)) between 1 and 80),
  add column outcome_source text check (outcome_source in ('vyora', 'claude', 'staff')),
  add column outcome_confidence numeric(3, 2) check (outcome_confidence between 0 and 1),
  add column outcome_evidence text check (char_length(outcome_evidence) <= 500),
  add column outcome_note text check (char_length(outcome_note) <= 300);

comment on column public.voice_calls.outcome_source is
  'vyora: Vyora''s post-call fields; claude: read from the transcript by Claude (unverified until reviewed_at); staff: set by staff.';
comment on column public.voice_calls.outcome_evidence is
  'The patient''s own words (verbatim, from the transcript) the outcome was read from.';
comment on column public.voice_calls.outcome_note is
  'A short English summary of the patient''s answer, written by Claude: unverified.';

alter table public.voice_calls
  drop constraint voice_calls_outcome_check,
  add constraint voice_calls_outcome_check check (outcome in (
    'acknowledged', 'confirmed', 'not_taken', 'wants_reschedule', 'chose_slot', 'question_for_doctor', 'opt_out',
    'wrong_person', 'unclear'
  ));

-- The follow-up list (newest first).
create index voice_calls_purpose_idx on public.voice_calls (purpose, created_at desc);
create index voice_calls_appointment_idx on public.voice_calls (appointment_id) where appointment_id is not null;

-- Staff check (or correct) an outcome. Only these columns, only clinic staff, and only in their own name.
grant update (outcome, outcome_source, needs_review, reviewed_by, reviewed_at) on public.voice_calls to authenticated;

create policy "Clinic staff check call outcomes"
on public.voice_calls for update to authenticated
using ((select public.is_clinic_staff()))
with check ((select public.is_clinic_staff()) and reviewed_by = (select auth.uid()));
