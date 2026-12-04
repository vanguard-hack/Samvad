-- Security hardening from the 2026-12 audit (see the audit's REPORT.md).
--
-- 1. Clinic staff allowlist. Signing in no longer makes someone clinic staff: shared
--    patient records (and the API) are only for accounts listed in public.clinic_staff.
--    Add people from the SQL editor (they must have signed up first):
--      insert into public.clinic_staff (user_id)
--      select id from auth.users where email in ('you@example.com', 'colleague@example.com')
--      on conflict do nothing;
--    Remove someone: delete from public.clinic_staff where user_id = '<uuid>';
-- 2. A doctor who did not register a patient can change only the queue details
--    (what the shared_patients migration always intended), not their health record.
-- 3. Consultation reports: who approved or froze a report comes from the session, a
--    report can only be created as a draft, and a frozen report's files stay fixed.

-- ---------------------------------------------------------------------------
-- 1. Clinic staff
-- ---------------------------------------------------------------------------
create table if not exists public.clinic_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

comment on table public.clinic_staff is
  'Accounts allowed to use Samvad (shared patients, the API). Managed by the operator in SQL only.';

alter table public.clinic_staff enable row level security;
revoke all on public.clinic_staff from anon, authenticated;
-- Nobody manages the list through the API; a user may only see their own entry.
grant select on public.clinic_staff to authenticated;
create policy "Users see their own staff entry"
on public.clinic_staff for select to authenticated
using (user_id = (select auth.uid()));

-- Security definer so policies can use it without granting reads on the whole list.
create or replace function public.is_clinic_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.clinic_staff s where s.user_id = (select auth.uid()));
$$;

revoke all on function public.is_clinic_staff() from public, anon;
grant execute on function public.is_clinic_staff() to authenticated;

-- Everyone who already has an account when this runs keeps access, so applying it
-- doesn't lock the team out. Check the list afterwards and remove anyone unexpected:
--   select u.email from public.clinic_staff s join auth.users u on u.id = s.user_id;
insert into public.clinic_staff (user_id)
select id from auth.users where coalesce(is_anonymous, false) = false
on conflict do nothing;

-- Patients: every policy now also needs staff membership.
drop policy if exists "Signed-in users read all patients" on public.patients;
drop policy if exists "Signed-in users update all patients" on public.patients;
drop policy if exists "Doctors add their own patients" on public.patients;
drop policy if exists "Doctors delete their own patients" on public.patients;

create policy "Clinic staff read all patients"
on public.patients for select to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff update all patients"
on public.patients for update to authenticated
using ((select public.is_clinic_staff()))
with check ((select public.is_clinic_staff()));

create policy "Clinic staff add their own patients"
on public.patients for insert to authenticated
with check ((select public.is_clinic_staff()) and (select auth.uid()) = doctor_id);

create policy "Clinic staff delete their own patients"
on public.patients for delete to authenticated
using ((select public.is_clinic_staff()) and (select auth.uid()) = doctor_id);

-- ---------------------------------------------------------------------------
-- 2. Only the registering doctor edits a patient's record; others edit the queue
-- ---------------------------------------------------------------------------
create or replace function public.limit_shared_patient_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  queue_columns constant text[] := array[
    'clinic', 'reason', 'priority', 'queue_status', 'due_at', 'last_event', 'last_event_at', 'updated_at'
  ];
begin
  -- SQL editor / service role (no session) and the registering doctor may change anything.
  if auth.uid() is null or old.doctor_id = auth.uid() then
    return new;
  end if;
  if (to_jsonb(new) - queue_columns) is distinct from (to_jsonb(old) - queue_columns) then
    raise exception 'Only the doctor who registered this patient can change their record; others can change queue details'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists patients_limit_shared_update on public.patients;
create trigger patients_limit_shared_update
before update on public.patients
for each row execute function public.limit_shared_patient_update();

-- ---------------------------------------------------------------------------
-- 3. Consultation reports
-- ---------------------------------------------------------------------------
create or replace function public.stamp_report_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Reports start as AI drafts; approval and freezing happen only through updates.
    if new.status <> 'draft' then
      raise exception 'A new report must be a draft' using errcode = '42501';
    end if;
    new.approved_at := null;
    new.approved_by := null;
    new.frozen_at := null;
    new.frozen_by := null;
    return new;
  end if;
  -- Who and when come from the session, never from the request.
  if new.status = 'approved' and old.status <> 'approved' then
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif new.status = 'frozen' and old.status <> 'frozen' then
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
    new.frozen_by := auth.uid();
    new.frozen_at := now();
  elsif new.status = old.status and new.status <> 'draft' then
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
    new.frozen_by := old.frozen_by;
    new.frozen_at := old.frozen_at;
  end if;
  return new;
end;
$$;

drop trigger if exists consultation_reports_stamp_review on public.consultation_reports;
create trigger consultation_reports_stamp_review
before insert or update on public.consultation_reports
for each row execute function public.stamp_report_review();

-- A frozen report's files can't be renamed or repointed either (insert/delete were already blocked).
drop trigger if exists consultation_report_files_guard_frozen_update on public.consultation_report_files;
create trigger consultation_report_files_guard_frozen_update
before update on public.consultation_report_files
for each row execute function public.guard_frozen_report_child();

-- A file row can only point into its own doctor's and report's folder.
alter table public.consultation_report_files
  drop constraint if exists consultation_report_files_path_scope;
alter table public.consultation_report_files
  add constraint consultation_report_files_path_scope
  check (storage_path like doctor_id::text || '/' || report_id::text || '/%') not valid;

-- The stored bytes of a frozen report's files can't be deleted from Storage directly.
drop policy if exists "Doctors delete their own report files" on storage.objects;
create policy "Doctors delete their own report files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'report-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and not exists (
    select 1 from public.consultation_reports r
    where r.id::text = (storage.foldername(name))[2] and r.status = 'frozen'
  )
);
