-- Phone calls, feature C: booking calls (docs/voice-agent/PLAN.md, "Phase C as built").
-- voice_slot_offers (created with the call log) holds the 2-3 slots a booking call offered. Added:
--   * state: offered (the call is on) -> proposed (the transcript names a slot; UNVERIFIED) or
--     manual (none suit, unclear, no answer: staff call by hand) -> confirmed or closed (by staff);
--   * the doctor, the appointment being moved (if any) and the follow-up call it came from (if any);
--   * which slot staff confirmed (may differ from the one read from the transcript).
-- Booking itself is never done here: staff press Confirm and the backend books through the existing
-- appointment service, after checking the slot is still free.

alter table public.voice_slot_offers
  add column state text not null default 'offered'
    check (state in ('offered', 'proposed', 'manual', 'confirmed', 'closed')),
  add column doctor_code text check (doctor_code ~ '^DOC-[0-9]{2,}$'),
  add column doctor_name text check (char_length(btrim(doctor_name)) between 1 and 80),
  add column replaces_appointment_id uuid references public.appointments (id) on delete set null,
  add column follow_up_call_id uuid references public.voice_calls (id) on delete set null,
  add column confirmed_index smallint check (confirmed_index between 1 and 5);

comment on column public.voice_slot_offers.chosen_index is
  'The option the patient picked, as read from the transcript by Claude: unverified until staff confirm.';

-- The "Needs review" list.
create index voice_slot_offers_open_idx on public.voice_slot_offers (created_at desc)
  where state in ('offered', 'proposed', 'manual');

-- Staff confirm or close a request, in their own name, only while it is open.
grant update (state, confirmed_index, booked_appointment_id, confirmed_by, confirmed_at) on public.voice_slot_offers to authenticated;

create policy "Clinic staff settle booking requests"
on public.voice_slot_offers for update to authenticated
using ((select public.is_clinic_staff()) and state in ('offered', 'proposed', 'manual'))
with check ((select public.is_clinic_staff()) and confirmed_by = (select auth.uid()) and state in ('confirmed', 'closed'));
