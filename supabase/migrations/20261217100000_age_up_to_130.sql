-- Ages from 0 to 130 (was 0 to 120), the user's decision on 2026-12-12. The forms, voice
-- registration and the voice assistant check the same range. Widening a CHECK keeps every
-- existing row valid.

alter table public.patients drop constraint patients_age_check;
alter table public.patients add constraint patients_age_check check (age between 0 and 130);

alter table public.appointments drop constraint appointments_patient_age_check;
alter table public.appointments add constraint appointments_patient_age_check check (patient_age between 0 and 130);
