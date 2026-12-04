-- is_clinic_staff() only needs the caller's own clinic_staff row, which RLS already lets
-- them read ("Users see their own staff entry"), so it can run with the caller's rights.
-- Clears the Supabase advisor warning about a SECURITY DEFINER function callable via the API.
alter function public.is_clinic_staff() security invoker;
