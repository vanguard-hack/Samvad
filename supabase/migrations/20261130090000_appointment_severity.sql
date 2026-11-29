-- How severe the case was at an appointment, set by the doctor from the patient's history.
-- Optional: null until the doctor picks one. The existing "Doctors update their own
-- appointments" policy already limits who can change it.
alter table public.appointments
  add column if not exists severity text
  check (severity in ('mild', 'moderate', 'severe', 'critical'));

comment on column public.appointments.severity is
  'Case severity chosen by the doctor: mild, moderate, severe or critical (null = not set).';
