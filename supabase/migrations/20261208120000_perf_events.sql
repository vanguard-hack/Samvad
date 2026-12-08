-- Performance events: how long the AI, speech and other non-CRUD work takes, to monitor the
-- application's health and speed. The backend writes them (backend/app/core/metrics.py) in
-- batches, as the signed-in doctor. Never content: no transcript, prompt, reply or patient
-- text, only timings, sizes, models, token counts, languages and outcomes.
--
-- One row per event; the events of one API call share request_id:
--   request        a whole API call of a monitored feature (an interpreter turn, a voice orb
--                  turn, an assistant question, TTS, a report draft, ...). Plain CRUD calls
--                  (list, read, edit, delete) are not recorded.
--   external_call  one HTTP call to a provider inside it (Bedrock, Sarvam, Google Calendar).
--                  A retried call is one row per attempt (attempt = 0, 1, ...).
--   stage          a step measured in code: an assistant tool call, a live speech-to-text
--                  session, the wait from the end of speech to its final transcript.
--
-- Reading: doctors may only insert their own rows and can read none. Analyse in the SQL
-- editor (or any role that bypasses RLS) with the perf_* views at the end.
-- Retention: public.prune_perf_events(keep_days), run daily by pg_cron when it is enabled.

create table public.perf_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),  -- when the event started
  doctor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  request_id uuid not null,
  event_type text not null check (event_type in ('request', 'external_call', 'stage')),
  feature text not null check (char_length(feature) between 1 and 40),
  operation text not null check (char_length(operation) between 1 and 120),
  provider text check (char_length(provider) <= 40),
  model text check (char_length(model) <= 120),
  region text check (char_length(region) <= 40),
  -- fallback: answered, but by the backup path (e.g. Sarvam's translator instead of Claude).
  outcome text not null check (outcome in ('ok', 'error', 'timeout', 'cancelled', 'fallback')),
  http_status smallint check (http_status between 100 and 599),
  error_type text check (char_length(error_type) <= 80),  -- exception class only, never its message
  duration_ms integer not null check (duration_ms between 0 and 86400000),
  ttfb_ms integer check (ttfb_ms between 0 and 86400000),  -- time to the first byte / first result
  attempt smallint check (attempt between 0 and 100),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  cache_read_tokens integer check (cache_read_tokens >= 0),
  cache_write_tokens integer check (cache_write_tokens >= 0),
  request_bytes integer check (request_bytes >= 0),
  response_bytes integer check (response_bytes >= 0),
  input_chars integer check (input_chars >= 0),
  output_chars integer check (output_chars >= 0),
  source_language text check (char_length(source_language) <= 16),
  target_language text check (char_length(target_language) <= 16),
  engine text check (char_length(engine) <= 40),
  environment text not null default 'production' check (char_length(environment) between 1 and 20),
  app_version text check (char_length(app_version) <= 40),
  instance text check (char_length(instance) <= 64),
  -- Small extras (stop reason, tool names, counts). Bounded, always an object.
  meta jsonb not null default '{}'::jsonb
    check (jsonb_typeof(meta) = 'object' and pg_column_size(meta) <= 4096)
);

comment on table public.perf_events is
  'Timings of AI, speech and other non-CRUD work (no content). Written by the backend; read with the perf_* views.';

-- Time-range scans over an append-only log: a BRIN index is tiny and stays fast.
create index perf_events_occurred_brin on public.perf_events using brin (occurred_at);
-- Latency of one feature or operation over time (percentiles, trends).
create index perf_events_feature_op_time_idx on public.perf_events (feature, operation, occurred_at desc);
-- Provider and model comparisons (Bedrock models, Sarvam endpoints).
create index perf_events_provider_time_idx on public.perf_events (provider, model, occurred_at desc)
  where event_type = 'external_call';
-- Error monitoring stays fast however rare errors are.
create index perf_events_problems_idx on public.perf_events (occurred_at desc) where outcome <> 'ok';
-- Every event of one API call.
create index perf_events_request_idx on public.perf_events (request_id);
-- Per-doctor analysis, and deleting a user (the foreign key cascades).
create index perf_events_doctor_time_idx on public.perf_events (doctor_id, occurred_at desc);

alter table public.perf_events enable row level security;
revoke all on public.perf_events from anon, authenticated;
grant insert on public.perf_events to authenticated;
create policy "Doctors record their own performance events"
on public.perf_events for insert to authenticated
with check (doctor_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Analysis views (security_invoker: through the API they show nothing; use the SQL editor)
-- ---------------------------------------------------------------------------

-- Daily latency percentiles and error rate per feature, operation, provider and model.
create view public.perf_daily with (security_invoker = true) as
select
  date_trunc('day', occurred_at) as day,
  environment,
  event_type,
  feature,
  operation,
  provider,
  model,
  count(*) as events,
  count(*) filter (where outcome in ('error', 'timeout')) as errors,
  count(*) filter (where outcome = 'fallback') as fallbacks,
  round(100.0 * count(*) filter (where outcome in ('error', 'timeout')) / count(*), 2) as error_pct,
  percentile_cont(0.50) within group (order by duration_ms)::integer as p50_ms,
  percentile_cont(0.90) within group (order by duration_ms)::integer as p90_ms,
  percentile_cont(0.95) within group (order by duration_ms)::integer as p95_ms,
  percentile_cont(0.99) within group (order by duration_ms)::integer as p99_ms,
  max(duration_ms) as max_ms,
  round(avg(duration_ms))::integer as avg_ms,
  sum(input_tokens) as input_tokens,
  sum(output_tokens) as output_tokens,
  sum(cache_read_tokens) as cache_read_tokens
from public.perf_events
group by 1, 2, 3, 4, 5, 6, 7;

-- The same, per hour, for the last 7 days (watching a change or an incident).
create view public.perf_hourly with (security_invoker = true) as
select
  date_trunc('hour', occurred_at) as hour,
  environment,
  event_type,
  feature,
  operation,
  provider,
  model,
  count(*) as events,
  count(*) filter (where outcome in ('error', 'timeout')) as errors,
  percentile_cont(0.50) within group (order by duration_ms)::integer as p50_ms,
  percentile_cont(0.95) within group (order by duration_ms)::integer as p95_ms,
  max(duration_ms) as max_ms
from public.perf_events
where occurred_at > now() - interval '7 days'
group by 1, 2, 3, 4, 5, 6, 7;

-- Errors, timeouts and fallbacks of the last 7 days, newest first.
create view public.perf_recent_problems with (security_invoker = true) as
select occurred_at, environment, event_type, feature, operation, provider, model, outcome,
       http_status, error_type, duration_ms, request_id, doctor_id
from public.perf_events
where outcome <> 'ok' and occurred_at > now() - interval '7 days'
order by occurred_at desc;

revoke all on public.perf_daily, public.perf_hourly, public.perf_recent_problems from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------
create or replace function public.prune_perf_events(keep_days integer default 90)
returns bigint
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.perf_events
    where occurred_at < now() - make_interval(days => greatest(keep_days, 1))
    returning 1
  )
  select count(*) from gone;
$$;

revoke all on function public.prune_perf_events(integer) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('prune-perf-events', '17 3 * * *', 'select public.prune_perf_events(90)');
  end if;
end;
$$;
