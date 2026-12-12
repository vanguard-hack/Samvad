-- Phone calls, feature D: prescription read-back calls (docs/voice-agent/PLAN.md, "Phase D as built").
--   * voice_calls.prescription_id: the approved prescription a read-back call read (with source_version);
--   * voice_calls.off_script_quote: an agent line the transcript check found going beyond the message
--     it was given (anything about medicines, doses or health not in it), quoted for staff to review;
--   * patient_call_questions (from the foundation): the question the patient asked, verbatim (Critical
--     Rule 6), now with Claude's English rendering beside it and the transcript excerpt around it, for
--     the doctor on the patient page. Answering it is stamped in the staff member's own name.

alter table public.voice_calls
  add column prescription_id uuid references public.prescriptions (id) on delete set null,
  add column off_script_quote text check (char_length(off_script_quote) <= 500);

comment on column public.voice_calls.off_script_quote is
  'An agent line that went beyond the message it was given, as quoted by the transcript check (unverified).';

alter table public.patient_call_questions
  add column english text check (char_length(english) <= 500),
  add column excerpt jsonb not null default '[]'::jsonb check (jsonb_typeof(excerpt) = 'array'),
  add constraint patient_call_questions_once unique (call_id, question),
  add constraint patient_call_questions_answered check ((status = 'answered') = (answered_at is not null));

comment on column public.patient_call_questions.question is 'The patient''s words, verbatim from the transcript.';
comment on column public.patient_call_questions.english is 'English rendering by the assistant: unverified, shown beside the original.';
comment on column public.patient_call_questions.excerpt is 'The transcript lines around the question: [{who, text}], verbatim.';

create index patient_call_questions_patient_idx on public.patient_call_questions (patient_id, created_at desc);

-- Answering: only an open question, only by clinic staff, only in their own name.
drop policy "Clinic staff answer patient questions" on public.patient_call_questions;
create policy "Clinic staff answer patient questions"
on public.patient_call_questions for update to authenticated
using ((select public.is_clinic_staff()) and status = 'open')
with check ((select public.is_clinic_staff()) and status = 'answered' and answered_by = (select auth.uid()));
