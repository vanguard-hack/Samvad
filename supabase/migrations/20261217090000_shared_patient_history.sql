-- A patient's history is the clinic's, not one doctor's: every clinic staff member reads every
-- appointment, consultation report (with its files, links and translations) and prescription
-- (with its medicines and translations), whichever doctor booked it.
--
-- Writing is unchanged: the existing "own" policies still limit inserting, updating and
-- deleting to the doctor who booked the appointment (the API also refuses with a 403 that says
-- why). Only SELECT widens, and only for clinic staff (public.is_clinic_staff()); anonymous and
-- non-staff accounts still read nothing but their own rows.

-- ---- appointments and prescriptions: their own-only SELECT policy is replaced ----

drop policy if exists "Doctors read their own appointments" on public.appointments;
create policy "Clinic staff read every appointment"
on public.appointments for select
to authenticated
using ((select auth.uid()) = doctor_id or (select public.is_clinic_staff()));

drop policy if exists "Doctors read their own prescriptions" on public.prescriptions;
create policy "Clinic staff read every prescription"
on public.prescriptions for select
to authenticated
using ((select auth.uid()) = doctor_id or (select public.is_clinic_staff()));

-- ---- tables with one "manage" (ALL) policy: a read policy is added beside it ----

create policy "Clinic staff read every report"
on public.consultation_reports for select
to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read every report file"
on public.consultation_report_files for select
to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read every report link"
on public.consultation_report_links for select
to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read every report translation"
on public.consultation_report_translations for select
to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read every prescription medicine"
on public.prescription_medicines for select
to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read every prescription translation"
on public.prescription_translations for select
to authenticated
using ((select public.is_clinic_staff()));

create policy "Clinic staff read every medicine translation"
on public.prescription_medicine_translations for select
to authenticated
using ((select public.is_clinic_staff()));

-- ---- the report files themselves (Storage), so their download links can be signed ----

create policy "Clinic staff read every report file object"
on storage.objects for select
to authenticated
using (bucket_id = 'report-files' and (select public.is_clinic_staff()));
