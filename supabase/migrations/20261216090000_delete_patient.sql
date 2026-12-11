-- Deleting a patient removes everything about them, in one transaction (the user's decision,
-- 2026-12-11): their registration, every appointment (with its prescription, consultation report,
-- report links/files rows and translations, by cascade), their automated calls (with booking
-- offers, questions and Vyora's webhook deliveries for those calls), call settings and assistant
-- sessions. Any clinic staff member may do it (also the user's decision), not only the doctor who
-- registered the patient.
--
-- Most of these tables are private to each doctor under RLS, so the work runs as SECURITY DEFINER
-- in the unexposed `private` schema, after checking the caller is clinic staff. The public wrapper
-- is SECURITY INVOKER: it is the only way in, and only for signed-in users.
--
-- Files and calendar events can't be removed inside the database (Storage and Google Calendar are
-- APIs): the function returns their paths and event ids, and the backend removes them right after.
-- The frozen-report and approved-prescription guards already let a cascade through (pg_trigger_depth > 1).

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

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

  -- Their visits: linked by id, or by the patient code an unlinked appointment still carries.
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
    ), '[]'::jsonb)
  );

  delete from public.vyora_webhook_events w
  where w.vyora_call_id in (select c.vyora_call_id from public.voice_calls c where c.id = any(v_calls) and c.vyora_call_id is not null);
  delete from public.voice_calls c where c.id = any(v_calls);
  delete from public.appointments a where a.id = any(v_appointments);
  delete from public.patients p where p.id = p_patient_id;
  return v_result;
end;
$$;

revoke all on function private.delete_patient(uuid) from public, anon;
grant execute on function private.delete_patient(uuid) to authenticated;

create or replace function public.delete_patient(p_patient_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.delete_patient(p_patient_id);
$$;

revoke all on function public.delete_patient(uuid) from public, anon;
grant execute on function public.delete_patient(uuid) to authenticated;
