-- SAMPLE DATA for the fictional demo doctors: made-up qualifications, and registration numbers
-- that say SAMPLE so a printed prescription cannot pass for a real one. Not a migration: run it
-- by hand on demo databases only. Replace with real credentials before real use.
-- Safe to re-run: it never overwrites credentials that are already set.
update public.doctors d
set qualifications = s.qualifications,
    registration_number = 'SAMPLE-' || d.code
from (values
  ('DOC-01', 'MBBS, MD (General Medicine)'),
  ('DOC-02', 'MBBS, MD (General Medicine), DM (Cardiology)'),
  ('DOC-03', 'MBBS, MD (General Medicine), DM (Endocrinology)'),
  ('DOC-04', 'MBBS, MS (Orthopaedics)'),
  ('DOC-05', 'MBBS, MD (Respiratory Medicine)')
) as s (code, qualifications)
where d.code = s.code and d.qualifications is null and d.registration_number is null;
