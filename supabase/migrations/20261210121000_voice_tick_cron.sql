-- The phone-call scheduler: every 5 minutes pg_cron asks the backend to run one "tick"
-- (POST /api/voice/tick). The tick is idempotent (each call has a unique idempotency key), so a
-- late, repeated or overlapping tick never dials twice. See docs/voice-agent/PLAN.md, section 6.
--
-- Turns on pg_cron and pg_net (Supabase extensions). The URL and the shared secret live in
-- Supabase Vault, never in this file. Until both secrets exist the job runs and does nothing:
--
--   select vault.create_secret('https://<railway host>/api/voice/tick', 'voice_tick_url');
--   select vault.create_secret('<same value as the VOICE_TICK_SECRET Railway variable>', 'voice_tick_secret');
--
-- Stop the scheduler:  select cron.unschedule('samvad-voice-tick');
-- See its runs:        select * from cron.job_run_details order by start_time desc limit 20;
--                      select * from net._http_response order by created desc limit 20;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create or replace function public.voice_tick()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  tick_url text;
  tick_secret text;
  request_id bigint;
begin
  select decrypted_secret into tick_url from vault.decrypted_secrets where name = 'voice_tick_url';
  select decrypted_secret into tick_secret from vault.decrypted_secrets where name = 'voice_tick_secret';
  if tick_url is null or tick_secret is null then
    return null;  -- not configured yet
  end if;
  select net.http_post(
    url := tick_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Voice-Tick-Secret', tick_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  ) into request_id;
  return request_id;
end;
$$;

revoke all on function public.voice_tick() from public, anon, authenticated;

-- Same name again replaces the job, so re-running this migration is harmless.
select cron.schedule('samvad-voice-tick', '*/5 * * * *', 'select public.voice_tick()');
