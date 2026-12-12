-- The phone-call scheduler (backend VoiceServiceStore, secret key = service_role) reads who to call
-- and what to say from the clinic tables. service_role had no SELECT on them in this project (the
-- default grants were not applied), so every tick failed with "permission denied for table patients".
-- Read only: the scheduler never writes to these tables (staff actions use the staff's own token).
grant select on public.patients, public.appointments, public.prescriptions, public.prescription_medicines,
  public.prescription_translations to service_role;
