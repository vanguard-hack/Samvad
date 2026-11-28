-- Consultation reports: an AI-drafted clinical report per appointment that the
-- doctor edits, approves and finally freezes (read-only from then on), with
-- uploaded files, follow-up details and links to the patient's earlier
-- appointments. Also: a 'cancelled' appointment status, and appointments
-- linked to the patient row (for the patient's history).
--
-- Each doctor sees only their own reports, as with appointments (RLS below).

-- ---------------------------------------------------------------------------
-- Appointments: 'cancelled' status, and a real link to the patient.
-- ---------------------------------------------------------------------------
alter table public.appointments drop constraint if exists appointments_status_check;
alter table public.appointments add constraint appointments_status_check
  check (status in ('scheduled', 'active', 'needsReview', 'followUp', 'closed', 'cancelled'));

-- patient_number ('SMV-1001') is what the calendar event carries; patient_id is
-- the foreign key the database keeps in step with it (trigger below).
alter table public.appointments
  add column patient_id uuid references public.patients (id) on delete set null;

create or replace function public.link_appointment_patient()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.patient_id := (
    select p.id from public.patients p
    where p.patient_number = nullif(substring(new.patient_number from '^SMV-([0-9]+)$'), '')::bigint
  );
  return new;
end;
$$;

create trigger appointments_link_patient
before insert or update of patient_number on public.appointments
for each row execute function public.link_appointment_patient();

update public.appointments a
set patient_id = p.id
from public.patients p
where p.patient_number = nullif(substring(a.patient_number from '^SMV-([0-9]+)$'), '')::bigint;

-- A patient's history, newest first.
create index appointments_patient_date_idx
  on public.appointments (patient_id, appointment_date desc, start_time desc)
  where patient_id is not null;

-- ---------------------------------------------------------------------------
-- Reports: one per appointment.
-- status: draft (AI or doctor edits) -> approved (doctor signed off; editing
-- again returns it to draft) -> frozen (final, never changes again).
-- ---------------------------------------------------------------------------
create table public.consultation_reports (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments (id) on delete cascade,
  -- The patient is the appointment's (appointments.patient_id); not repeated here.
  doctor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'approved', 'frozen')),
  -- Sections of the report (plain text, in English). Allergies, medical history and
  -- current medications are the values confirmed at this consultation: a signed
  -- clinical record keeps them as they were then, even if the patient record changes.
  chief_complaint text check (char_length(chief_complaint) <= 2000),
  present_illness text check (char_length(present_illness) <= 4000),
  medical_history text check (char_length(medical_history) <= 4000),
  allergies text check (char_length(allergies) <= 1000),
  current_medications text check (char_length(current_medications) <= 2000),
  examination text check (char_length(examination) <= 4000),
  assessment text check (char_length(assessment) <= 4000),
  doctor_notes text check (char_length(doctor_notes) <= 4000),
  -- Follow-up.
  follow_up_needed boolean not null default false,
  follow_up_date date,
  follow_up_instructions text check (char_length(follow_up_instructions) <= 1000),
  -- Where the AI draft came from, and its raw delimited output (kept for audit).
  ai_sources text check (char_length(ai_sources) <= 1000),
  ai_raw text check (char_length(ai_raw) <= 40000),
  generated_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  frozen_at timestamptz,
  frozen_by uuid references auth.users (id) on delete set null,
  -- The doctor confirmed the freeze disclaimer (final, AI-assisted, their responsibility).
  disclaimer_acknowledged boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint consultation_reports_follow_up check (follow_up_needed or follow_up_date is null),
  constraint consultation_reports_frozen check (
    status <> 'frozen' or (frozen_at is not null and approved_at is not null and disclaimer_acknowledged)
  ),
  constraint consultation_reports_approved check (status = 'draft' or approved_at is not null)
);

comment on table public.consultation_reports is
  'Clinical report per appointment: AI-drafted, edited and approved by the doctor, then frozen.';

create index consultation_reports_doctor_idx on public.consultation_reports (doctor_id, updated_at desc);

create trigger consultation_reports_set_updated_at
before update on public.consultation_reports
for each row execute function public.set_updated_at();

-- A frozen report never changes and is never deleted (except with its appointment).
create or replace function public.guard_frozen_report()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'frozen' and pg_trigger_depth() = 1 then
      raise exception 'A frozen report cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  if old.status = 'frozen' then
    raise exception 'A frozen report cannot be changed' using errcode = '42501';
  end if;
  if new.status = 'frozen' and old.status <> 'approved' then
    raise exception 'Approve the report before freezing it' using errcode = '23514';
  end if;
  if new.doctor_id is distinct from old.doctor_id or new.appointment_id is distinct from old.appointment_id then
    raise exception 'A report cannot move to another doctor or appointment' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger consultation_reports_guard_frozen
before update or delete on public.consultation_reports
for each row execute function public.guard_frozen_report();

-- ---------------------------------------------------------------------------
-- Earlier appointments a report refers to (the patient's previous visits).
-- ---------------------------------------------------------------------------
create table public.consultation_report_links (
  report_id uuid not null references public.consultation_reports (id) on delete cascade,
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  doctor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (report_id, appointment_id)
);

create index consultation_report_links_appointment_idx on public.consultation_report_links (appointment_id);

-- ---------------------------------------------------------------------------
-- Uploaded files (lab results, scans, letters). The file itself lives in the
-- private "report-files" bucket under <doctor_id>/<report_id>/...
-- ---------------------------------------------------------------------------
create table public.consultation_report_files (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.consultation_reports (id) on delete cascade,
  doctor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  storage_path text not null unique check (char_length(storage_path) <= 400),
  file_name text not null check (char_length(btrim(file_name)) between 1 and 200),
  content_type text not null check (char_length(content_type) <= 100),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  created_at timestamptz not null default now()
);

create index consultation_report_files_report_idx on public.consultation_report_files (report_id, created_at);

-- Files and links of a frozen report are fixed too.
create or replace function public.guard_frozen_report_child()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  rid uuid := case when tg_op = 'DELETE' then old.report_id else new.report_id end;
begin
  -- Deleting with the report (cascade) is allowed; changing a frozen report's children is not.
  if pg_trigger_depth() = 1
     and exists (select 1 from public.consultation_reports r where r.id = rid and r.status = 'frozen') then
    raise exception 'A frozen report cannot be changed' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger consultation_report_links_guard_frozen
before insert or delete on public.consultation_report_links
for each row execute function public.guard_frozen_report_child();

create trigger consultation_report_files_guard_frozen
before insert or delete on public.consultation_report_files
for each row execute function public.guard_frozen_report_child();

-- ---------------------------------------------------------------------------
-- The report in the patient's language (Hindi, Kannada or Tamil), next to the
-- English one in consultation_reports. Same sections; English stays the
-- reference text. At most one row per report and language.
-- ---------------------------------------------------------------------------
create table public.consultation_report_translations (
  report_id uuid not null references public.consultation_reports (id) on delete cascade,
  language text not null check (language in ('hi', 'kn', 'ta')),
  doctor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  chief_complaint text check (char_length(chief_complaint) <= 4000),
  present_illness text check (char_length(present_illness) <= 8000),
  medical_history text check (char_length(medical_history) <= 8000),
  allergies text check (char_length(allergies) <= 2000),
  current_medications text check (char_length(current_medications) <= 4000),
  examination text check (char_length(examination) <= 8000),
  assessment text check (char_length(assessment) <= 8000),
  doctor_notes text check (char_length(doctor_notes) <= 8000),
  follow_up_instructions text check (char_length(follow_up_instructions) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (report_id, language)
);

comment on table public.consultation_report_translations is
  'A consultation report in the patient''s language; the English text is in consultation_reports.';

create trigger consultation_report_translations_set_updated_at
before update on public.consultation_report_translations
for each row execute function public.set_updated_at();

create trigger consultation_report_translations_guard_frozen
before insert or update or delete on public.consultation_report_translations
for each row execute function public.guard_frozen_report_child();

-- ---------------------------------------------------------------------------
-- Row-level security: a doctor's own reports, on their own appointments.
-- ---------------------------------------------------------------------------
alter table public.consultation_reports enable row level security;
alter table public.consultation_report_links enable row level security;
alter table public.consultation_report_files enable row level security;
alter table public.consultation_report_translations enable row level security;

revoke all on public.consultation_reports, public.consultation_report_links, public.consultation_report_files,
  public.consultation_report_translations from anon;
grant select, insert, update, delete
  on public.consultation_reports, public.consultation_report_links, public.consultation_report_files,
     public.consultation_report_translations
  to authenticated;

create policy "Doctors manage their own reports"
on public.consultation_reports for all to authenticated
using ((select auth.uid()) = doctor_id)
with check (
  (select auth.uid()) = doctor_id
  and exists (select 1 from public.appointments a where a.id = consultation_reports.appointment_id and a.doctor_id = (select auth.uid()))
);

create policy "Doctors manage links of their own reports"
on public.consultation_report_links for all to authenticated
using ((select auth.uid()) = doctor_id)
with check (
  (select auth.uid()) = doctor_id
  and exists (select 1 from public.consultation_reports r where r.id = consultation_report_links.report_id and r.doctor_id = (select auth.uid()))
  and exists (select 1 from public.appointments a where a.id = consultation_report_links.appointment_id and a.doctor_id = (select auth.uid()))
);

create policy "Doctors manage translations of their own reports"
on public.consultation_report_translations for all to authenticated
using ((select auth.uid()) = doctor_id)
with check (
  (select auth.uid()) = doctor_id
  and exists (select 1 from public.consultation_reports r where r.id = consultation_report_translations.report_id and r.doctor_id = (select auth.uid()))
);

create policy "Doctors manage files of their own reports"
on public.consultation_report_files for all to authenticated
using ((select auth.uid()) = doctor_id)
with check (
  (select auth.uid()) = doctor_id
  and exists (select 1 from public.consultation_reports r where r.id = consultation_report_files.report_id and r.doctor_id = (select auth.uid()))
);

-- ---------------------------------------------------------------------------
-- Storage: private bucket, each doctor limited to their own folder.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-files', 'report-files', false, 10485760,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain']
)
on conflict (id) do nothing;

create policy "Doctors read their own report files"
on storage.objects for select to authenticated
using (bucket_id = 'report-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Doctors upload their own report files"
on storage.objects for insert to authenticated
with check (bucket_id = 'report-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Doctors delete their own report files"
on storage.objects for delete to authenticated
using (bucket_id = 'report-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
