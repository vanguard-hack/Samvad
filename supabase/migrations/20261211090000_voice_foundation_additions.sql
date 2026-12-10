-- Phone-call foundation, additions (docs/voice-agent/PLAN.md):
--   * the exact opt-in wording shown to the patient is stored with the opt-in (not just its version);
--   * a call keeps Vyora's recording_url as a reference only: recordings are never copied into
--     Samvad's storage (Vyora keeps them up to 60 days);
--   * clinic staff (and only clinic staff) can map a language to a Vyora agent and turn it on or off.
--     Whether Samvad's wording for a language has been reviewed by a native speaker
--     (wording_reviewed) stays an operator decision made in the SQL editor.

alter table public.patient_call_preferences
  add column opt_in_text text check (char_length(btrim(opt_in_text)) between 1 and 2000);

comment on column public.patient_call_preferences.opt_in_text is
  'The exact wording shown and read to the patient when they agreed (with opt_in_text_version).';

alter table public.patient_call_preferences
  drop constraint patient_call_preferences_opt_in_complete,
  add constraint patient_call_preferences_opt_in_complete check (
    not opted_in or (
      opted_in_at is not null and opt_in_method is not null and opt_in_text_version is not null
      and opt_in_text is not null and call_phone is not null and call_language is not null
      and cardinality(purposes) > 0
    )
  ) not valid;  -- rows opted in before this column existed keep their version only

alter table public.voice_calls
  add column recording_url text check (char_length(recording_url) <= 1000);

comment on column public.voice_calls.recording_url is
  'Vyora''s link to the call recording (kept by Vyora up to 60 days). A reference only: never downloaded.';

grant insert (language, vyora_locale, vyora_agent_id, role, script_version, active, notes) on public.voice_agents to authenticated;
-- The API saves a mapping as an upsert on (language, role), which also writes those columns.
-- wording_reviewed is not granted: only an operator marks wording reviewed.
grant update (language, vyora_locale, vyora_agent_id, role, script_version, active, notes) on public.voice_agents to authenticated;

create policy "Clinic staff add voice agents"
on public.voice_agents for insert to authenticated
with check ((select public.is_clinic_staff()) and not wording_reviewed);

create policy "Clinic staff change voice agents"
on public.voice_agents for update to authenticated
using ((select public.is_clinic_staff()))
with check ((select public.is_clinic_staff()));

-- Pointing a language at a different Vyora agent puts it back to "not reviewed": a new agent's
-- script reaches patients only after an operator has checked it again.
create or replace function public.unreview_changed_voice_agent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.vyora_agent_id is distinct from old.vyora_agent_id then
    new.wording_reviewed := false;
  end if;
  return new;
end;
$$;

create trigger voice_agents_unreview_on_change
before update on public.voice_agents
for each row execute function public.unreview_changed_voice_agent();
