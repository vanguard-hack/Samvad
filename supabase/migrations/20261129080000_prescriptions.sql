-- Prescriptions: one per appointment, written and approved by the doctor (never by AI).
--
-- Medicines are rows with coded frequency, route and duration, so those print in the
-- patient's language from fixed wording. Only the doctor's free text is translated
-- (Hindi, Kannada or Tamil), into the two translation tables.
--
-- status: draft -> approved (locked) -> draft again only by reopening it.
-- A save replaces the whole prescription in one transaction (save_prescription) and
-- removes its translations, so a translation never outlives the text it was made from.
-- `version` goes up with every change; a save or approval made from an older version
-- is refused (409), so two open tabs cannot overwrite each other.
--
-- Not repeated here: patient and doctor (through the appointment), doctor
-- qualifications (doctors). Each doctor sees only their own prescriptions.

alter table public.doctors
  add column qualifications text check (char_length(btrim(qualifications)) between 1 and 160),
  add column registration_number text check (char_length(btrim(registration_number)) between 1 and 60);

comment on column public.doctors.qualifications is 'As printed on prescriptions, e.g. "MBBS, MD (Medicine)".';

create table public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments (id) on delete cascade,
  doctor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  version integer not null default 1 check (version >= 1),
  doctor_notes text check (char_length(btrim(doctor_notes)) between 1 and 2000),
  follow_up_date date,
  follow_up_instructions text check (char_length(btrim(follow_up_instructions)) between 1 and 1000),
  -- Typed by the doctor when approving, after reviewing the preview.
  approved_initials text check (char_length(btrim(approved_initials)) between 1 and 8),
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prescriptions_approval check (
    (status = 'approved') = (approved_at is not null) and (status = 'approved') = (approved_initials is not null)
  )
);

comment on table public.prescriptions is 'Prescription per appointment, authored and approved by the doctor.';

create index prescriptions_doctor_idx on public.prescriptions (doctor_id);

create table public.prescription_medicines (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references public.prescriptions (id) on delete cascade,
  position smallint not null check (position between 1 and 30),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  dosage text not null check (char_length(btrim(dosage)) between 1 and 80),
  frequency text not null check (frequency in (
    'once', 'onceDaily', 'twiceDaily', 'threeTimesDaily', 'fourTimesDaily', 'every4Hours', 'every6Hours', 'every8Hours',
    'every12Hours', 'morning', 'bedtime', 'alternateDays', 'weekly', 'asNeeded', 'other'
  )),
  frequency_other text check (char_length(btrim(frequency_other)) between 1 and 120),
  duration_value smallint check (duration_value between 1 and 365),
  duration_unit text not null check (duration_unit in ('days', 'weeks', 'months', 'singleDose', 'untilReview', 'longTerm')),
  route text not null check (route in (
    'oral', 'sublingual', 'topical', 'inhalation', 'nasal', 'eye', 'ear', 'intravenous', 'intramuscular', 'subcutaneous',
    'rectal', 'vaginal', 'other'
  )),
  route_other text check (char_length(btrim(route_other)) between 1 and 80),
  instructions text check (char_length(btrim(instructions)) between 1 and 500),
  notes text check (char_length(btrim(notes)) between 1 and 500),
  unique (prescription_id, position),
  constraint prescription_medicines_frequency check ((frequency = 'other') = (frequency_other is not null)),
  constraint prescription_medicines_route check ((route = 'other') = (route_other is not null)),
  constraint prescription_medicines_duration check ((duration_unit in ('days', 'weeks', 'months')) = (duration_value is not null))
);

-- The doctor's free text in the patient's language. A prescription is translated when its
-- row here exists; medicines with nothing to translate have no row.
create table public.prescription_translations (
  prescription_id uuid not null references public.prescriptions (id) on delete cascade,
  language text not null check (language in ('hi', 'kn', 'ta')),
  doctor_notes text check (char_length(doctor_notes) <= 4000),
  follow_up_instructions text check (char_length(follow_up_instructions) <= 2000),
  created_at timestamptz not null default now(),
  primary key (prescription_id, language)
);

create table public.prescription_medicine_translations (
  medicine_id uuid not null references public.prescription_medicines (id) on delete cascade,
  language text not null check (language in ('hi', 'kn', 'ta')),
  frequency_other text check (char_length(frequency_other) <= 240),
  route_other text check (char_length(route_other) <= 160),
  instructions text check (char_length(instructions) <= 1000),
  notes text check (char_length(notes) <= 1000),
  primary key (medicine_id, language)
);

-- ---------------------------------------------------------------------------
-- An approved prescription is locked: reopening it is the only change allowed.
-- Errors use PTxxx codes, which the API returns as that HTTP status.
-- ---------------------------------------------------------------------------
create or replace function public.guard_prescription()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.doctor_id is distinct from old.doctor_id or new.appointment_id is distinct from old.appointment_id then
    raise sqlstate 'PT403' using message = 'A prescription cannot move to another doctor or appointment';
  end if;
  if old.status = 'approved' then
    if new.status = 'approved' then
      raise sqlstate 'PT409' using message = 'This prescription is approved. Reopen it to make changes';
    end if;
    if (new.doctor_notes, new.follow_up_date, new.follow_up_instructions)
       is distinct from (old.doctor_notes, old.follow_up_date, old.follow_up_instructions) then
      raise sqlstate 'PT409' using message = 'Reopen the prescription before changing it';
    end if;
  elsif new.status = 'approved' then
    if not exists (select 1 from public.prescription_medicines m where m.prescription_id = new.id) then
      raise sqlstate 'PT422' using message = 'Add at least one medicine before approving the prescription';
    end if;
    if exists (select 1 from public.appointments a where a.id = new.appointment_id and a.status = 'cancelled') then
      raise sqlstate 'PT409' using message = 'This appointment was cancelled, so its prescription cannot be approved';
    end if;
    -- Who and when come from the session, never from the request.
    new.approved_by := auth.uid();
    new.approved_at := now();
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;

create trigger prescriptions_guard
before update on public.prescriptions
for each row execute function public.guard_prescription();

create or replace function public.guard_prescription_child()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  row_data jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  parent uuid;
begin
  if pg_trigger_depth() > 1 then  -- removed together with its prescription or medicine
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  parent := coalesce(
    (row_data ->> 'prescription_id')::uuid,
    (select m.prescription_id from public.prescription_medicines m where m.id = (row_data ->> 'medicine_id')::uuid)
  );
  if exists (select 1 from public.prescriptions p where p.id = parent and p.status = 'approved') then
    raise sqlstate 'PT409' using message = 'This prescription is approved. Reopen it to make changes';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger prescription_medicines_guard
before insert or update or delete on public.prescription_medicines
for each row execute function public.guard_prescription_child();

create trigger prescription_translations_guard
before insert or update or delete on public.prescription_translations
for each row execute function public.guard_prescription_child();

create trigger prescription_medicine_translations_guard
before insert or update or delete on public.prescription_medicine_translations
for each row execute function public.guard_prescription_child();

-- ---------------------------------------------------------------------------
-- Saving: all or nothing. Runs as the caller, so row-level security applies.
-- ---------------------------------------------------------------------------
create or replace function public.save_prescription(p_appointment_id uuid, p_version integer, p_doc jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.prescriptions;
begin
  select * into current_row from public.prescriptions where appointment_id = p_appointment_id for update;
  if current_row.id is null then
    if p_version is not null then
      raise sqlstate 'PT404' using message = 'No prescription for this appointment yet';
    end if;
    insert into public.prescriptions (appointment_id, doctor_notes, follow_up_date, follow_up_instructions)
    values (p_appointment_id, p_doc ->> 'doctor_notes', (p_doc ->> 'follow_up_date')::date, p_doc ->> 'follow_up_instructions')
    returning * into current_row;
  else
    if current_row.status = 'approved' then
      raise sqlstate 'PT409' using message = 'This prescription is approved. Reopen it to make changes';
    end if;
    if p_version is distinct from current_row.version then
      raise sqlstate 'PT409' using message = 'This prescription was changed elsewhere. Reload it before saving';
    end if;
    delete from public.prescription_translations where prescription_id = current_row.id;
    delete from public.prescription_medicines where prescription_id = current_row.id;
    update public.prescriptions
    set doctor_notes = p_doc ->> 'doctor_notes',
        follow_up_date = (p_doc ->> 'follow_up_date')::date,
        follow_up_instructions = p_doc ->> 'follow_up_instructions'
    where id = current_row.id
    returning * into current_row;
  end if;

  insert into public.prescription_medicines (
    prescription_id, position, name, dosage, frequency, frequency_other, duration_value, duration_unit, route, route_other,
    instructions, notes
  )
  select current_row.id, m.position, m.item ->> 'name', m.item ->> 'dosage', m.item ->> 'frequency', m.item ->> 'frequency_other',
         (m.item ->> 'duration_value')::smallint, m.item ->> 'duration_unit', m.item ->> 'route', m.item ->> 'route_other',
         m.item ->> 'instructions', m.item ->> 'notes'
  from jsonb_array_elements(p_doc -> 'medicines') with ordinality as m (item, position);
  return current_row.version;
end;
$$;

-- The translation of one exact version. Does not change the version: the text is the same.
create or replace function public.save_prescription_translation(p_appointment_id uuid, p_version integer, p_language text, p_doc jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.prescriptions;
begin
  select * into current_row from public.prescriptions where appointment_id = p_appointment_id for update;
  if current_row.id is null then
    raise sqlstate 'PT404' using message = 'No prescription for this appointment yet';
  end if;
  if p_version is distinct from current_row.version then
    raise sqlstate 'PT409' using message = 'This prescription was changed elsewhere. Reload it and try again';
  end if;
  delete from public.prescription_medicine_translations t
  using public.prescription_medicines m
  where m.id = t.medicine_id and m.prescription_id = current_row.id;
  delete from public.prescription_translations where prescription_id = current_row.id;

  insert into public.prescription_translations (prescription_id, language, doctor_notes, follow_up_instructions)
  values (current_row.id, p_language, p_doc ->> 'doctor_notes', p_doc ->> 'follow_up_instructions');
  insert into public.prescription_medicine_translations (medicine_id, language, frequency_other, route_other, instructions, notes)
  select (t.item ->> 'medicine_id')::uuid, p_language, t.item ->> 'frequency_other', t.item ->> 'route_other',
         t.item ->> 'instructions', t.item ->> 'notes'
  from jsonb_array_elements(p_doc -> 'medicines') as t (item)
  join public.prescription_medicines m on m.id = (t.item ->> 'medicine_id')::uuid and m.prescription_id = current_row.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security: a doctor's own prescriptions, on their own appointments.
-- There is no delete grant on prescriptions: they go only with their appointment.
-- ---------------------------------------------------------------------------
alter table public.prescriptions enable row level security;
alter table public.prescription_medicines enable row level security;
alter table public.prescription_translations enable row level security;
alter table public.prescription_medicine_translations enable row level security;

revoke all on public.prescriptions, public.prescription_medicines, public.prescription_translations,
  public.prescription_medicine_translations from anon, authenticated;
grant select, insert, update on public.prescriptions to authenticated;
grant select, insert, delete on public.prescription_medicines, public.prescription_translations,
  public.prescription_medicine_translations to authenticated;

revoke all on function public.save_prescription(uuid, integer, jsonb) from public, anon;
revoke all on function public.save_prescription_translation(uuid, integer, text, jsonb) from public, anon;
grant execute on function public.save_prescription(uuid, integer, jsonb) to authenticated;
grant execute on function public.save_prescription_translation(uuid, integer, text, jsonb) to authenticated;

create policy "Doctors read their own prescriptions"
on public.prescriptions for select to authenticated
using ((select auth.uid()) = doctor_id);

create policy "Doctors add prescriptions to their own appointments"
on public.prescriptions for insert to authenticated
with check (
  (select auth.uid()) = doctor_id
  and status = 'draft'
  and exists (
    select 1 from public.appointments a
    where a.id = prescriptions.appointment_id and a.doctor_id = (select auth.uid()) and a.status <> 'cancelled'
  )
);

create policy "Doctors update their own prescriptions"
on public.prescriptions for update to authenticated
using ((select auth.uid()) = doctor_id)
with check ((select auth.uid()) = doctor_id);

create policy "Doctors manage medicines of their own prescriptions"
on public.prescription_medicines for all to authenticated
using (exists (select 1 from public.prescriptions p where p.id = prescription_medicines.prescription_id and p.doctor_id = (select auth.uid())))
with check (exists (select 1 from public.prescriptions p where p.id = prescription_medicines.prescription_id and p.doctor_id = (select auth.uid())));

create policy "Doctors manage translations of their own prescriptions"
on public.prescription_translations for all to authenticated
using (exists (select 1 from public.prescriptions p where p.id = prescription_translations.prescription_id and p.doctor_id = (select auth.uid())))
with check (exists (select 1 from public.prescriptions p where p.id = prescription_translations.prescription_id and p.doctor_id = (select auth.uid())));

create policy "Doctors manage medicine translations of their own prescriptions"
on public.prescription_medicine_translations for all to authenticated
using (exists (
  select 1 from public.prescription_medicines m join public.prescriptions p on p.id = m.prescription_id
  where m.id = prescription_medicine_translations.medicine_id and p.doctor_id = (select auth.uid())
))
with check (exists (
  select 1 from public.prescription_medicines m join public.prescriptions p on p.id = m.prescription_id
  where m.id = prescription_medicine_translations.medicine_id and p.doctor_id = (select auth.uid())
));
