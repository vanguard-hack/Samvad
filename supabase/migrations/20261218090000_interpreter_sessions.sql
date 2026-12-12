-- Interpreter sessions saved to the patient's record (the user's decision, 2026-12-12).
--
-- Each time the doctor opens the Interpreter, they choose both languages, whether the patient is
-- deaf, the doctor and the patient. Pressing stop saves the session: every turn (what was said,
-- verbatim, and its translation), the whole recording (both people and Samvad's spoken
-- translations), and then an AI summary Claude writes from the turns. The patient's record shows
-- it, plays the recording and exports it as a PDF.
--
-- Consent: only registered patients can be chosen, and a patient who declines recording is never
-- registered (they stay in the browser tab), so every session belongs to someone who agreed.
--
-- Like the rest of the patient record, any clinic staff member reads it; only the person who
-- recorded a session adds it and saves its summary. Deleting the patient removes the sessions
-- (cascade) and their recordings (paths returned to the backend, as for the other files).

create table public.interpreter_sessions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id) on delete cascade,
  doctor_id uuid references public.doctors (id) on delete set null,
  -- The doctor's name as chosen, kept even if the doctors list changes.
  doctor_name text not null check (char_length(btrim(doctor_name)) between 1 and 80),
  recorded_by uuid default auth.uid() references auth.users (id) on delete set null,
  doctor_language text not null check (char_length(doctor_language) between 2 and 4),
  -- Null for a deaf patient: they get Indian Sign Language from the avatar.
  patient_language text check (char_length(patient_language) between 2 and 4),
  deaf boolean not null default false,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  -- [{speaker, language, target, text, translation, engine, sure, at}], in order.
  turns jsonb not null default '[]'::jsonb
    check (jsonb_typeof(turns) = 'array' and octet_length(turns::text) <= 2000000),
  audio_path text check (char_length(audio_path) <= 300),
  audio_type text check (char_length(audio_type) <= 60),
  summary text check (char_length(summary) <= 12000),
  -- pending: being written; ready; failed: Claude couldn't (the record says so); none: nothing was said.
  summary_status text not null default 'pending' check (summary_status in ('pending', 'ready', 'failed', 'none')),
  summary_at timestamptz,
  created_at timestamptz not null default now(),
  check (ended_at >= started_at),
  check (deaf or patient_language is not null)
);

comment on table public.interpreter_sessions is
  'Interpreter sessions saved under a patient: turns, recording and an AI summary. Clinic staff read; the recorder writes.';

create index interpreter_sessions_patient_idx on public.interpreter_sessions (patient_id, started_at desc);
create index interpreter_sessions_doctor_idx on public.interpreter_sessions (doctor_id);
create index interpreter_sessions_recorded_by_idx on public.interpreter_sessions (recorded_by);

alter table public.interpreter_sessions enable row level security;

revoke all on public.interpreter_sessions from anon;
grant select, insert, update on public.interpreter_sessions to authenticated;

create policy "Clinic staff read interpreter sessions"
on public.interpreter_sessions for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff save their own interpreter sessions"
on public.interpreter_sessions for insert to authenticated
with check ((select public.is_clinic_staff()) and recorded_by = (select auth.uid()));

create policy "The recorder updates their interpreter session"
on public.interpreter_sessions for update to authenticated
using ((select public.is_clinic_staff()) and recorded_by = (select auth.uid()))
with check ((select public.is_clinic_staff()) and recorded_by = (select auth.uid()));

-- The recordings: private, under <recorder's user id>/..., any staff member can play them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'consultation-audio', 'consultation-audio', false, 52428800,
  array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav']
)
on conflict (id) do nothing;

create policy "Clinic staff play consultation recordings"
on storage.objects for select to authenticated
using (bucket_id = 'consultation-audio' and (select public.is_clinic_staff()));

create policy "Clinic staff upload their own consultation recordings"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'consultation-audio'
  and (select public.is_clinic_staff())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Clinic staff delete their own consultation recordings"
on storage.objects for delete to authenticated
using (bucket_id = 'consultation-audio' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Deleting a patient: also return their recordings' paths, so the backend removes the files.
create or replace function private.delete_patient(p_patient_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number bigint;
  v_appointments uuid[];
  v_prescriptions uuid[];
  v_calls uuid[];
  v_result jsonb;
begin
  if not public.is_clinic_staff() then
    raise sqlstate 'PT403' using message = 'Only clinic staff can delete patients';
  end if;

  select p.patient_number into v_number from public.patients p where p.id = p_patient_id for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Patient not found';
  end if;

  select coalesce(array_agg(a.id), '{}') into v_appointments
  from public.appointments a
  where a.patient_id = p_patient_id or (a.patient_id is null and a.patient_number = 'SMV-' || v_number);

  select coalesce(array_agg(rx.id), '{}') into v_prescriptions
  from public.prescriptions rx where rx.appointment_id = any(v_appointments);

  select coalesce(array_agg(c.id), '{}') into v_calls
  from public.voice_calls c
  where c.patient_id = p_patient_id or c.appointment_id = any(v_appointments) or c.prescription_id = any(v_prescriptions);

  v_result := jsonb_build_object(
    'appointments', cardinality(v_appointments),
    'calls', cardinality(v_calls),
    'interpreter_sessions', (select count(*) from public.interpreter_sessions s where s.patient_id = p_patient_id),
    'calendar_event_ids', coalesce((
      select jsonb_agg(a.calendar_event_id) from public.appointments a
      where a.id = any(v_appointments) and a.calendar_event_id is not null
    ), '[]'::jsonb),
    'audio_paths', coalesce((
      select jsonb_agg(e ->> 'audio_path')
      from public.patients p, jsonb_array_elements(case when jsonb_typeof(p.intake_log) = 'array' then p.intake_log else '[]'::jsonb end) e
      where p.id = p_patient_id and e ->> 'audio_path' is not null
    ), '[]'::jsonb),
    'report_file_paths', coalesce((
      select jsonb_agg(f.storage_path)
      from public.consultation_report_files f join public.consultation_reports r on r.id = f.report_id
      where r.appointment_id = any(v_appointments)
    ), '[]'::jsonb),
    'session_audio_paths', coalesce((
      select jsonb_agg(s.audio_path) from public.interpreter_sessions s
      where s.patient_id = p_patient_id and s.audio_path is not null
    ), '[]'::jsonb)
  );

  delete from public.vyora_webhook_events w
  where w.vyora_call_id in (select c.vyora_call_id from public.voice_calls c where c.id = any(v_calls) and c.vyora_call_id is not null);
  delete from public.voice_calls c where c.id = any(v_calls);
  delete from public.appointments a where a.id = any(v_appointments);
  delete from public.interpreter_sessions s where s.patient_id = p_patient_id;
  delete from public.patients p where p.id = p_patient_id;
  return v_result;
end;
$$;
