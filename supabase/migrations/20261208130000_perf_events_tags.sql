-- Tags on performance events (see 20261208120000_perf_events.sql): short labels that say what a
-- row is for and what stands out about it, so rows that look alike can be told apart and filtered.
--   purpose:  translate, detect_language, fallback_translator, intake_parse, prompt_tts,
--             draft_report, draft_translation, agent_step, step_3, tool, wispr, samvad_db, pdf, ...
--   origin:   page:interpreter, page:patients, ... (the app page that made the call)
--   flags:    slow (over the feature's limit), retry, throttled, server_error, client_error,
--             timeout, fallback, cache_miss, audio_cache_hit, cold_start, unavailable
-- Lower-case, at most 16 per row, each at most 40 characters. Filter with the GIN index:
--   where tags @> array['slow']            rows tagged slow
--   where tags && array['retry', 'throttled']  rows with either tag

alter table public.perf_events
  add column tags text[] not null default '{}'
    check (cardinality(tags) <= 16 and array_to_string(tags, ',') ~ '^[a-z0-9_:.,\-]*$');

create index perf_events_tags_idx on public.perf_events using gin (tags);

-- Problems now show their tags.
create or replace view public.perf_recent_problems with (security_invoker = true) as
select occurred_at, environment, event_type, feature, operation, provider, model, outcome,
       http_status, error_type, duration_ms, request_id, doctor_id, tags
from public.perf_events
where (outcome <> 'ok' or tags && array['slow', 'retry', 'throttled'])
  and occurred_at > now() - interval '7 days'
order by occurred_at desc;

-- How often each tag occurs per day and feature, with the latency of those rows.
create view public.perf_tags_daily with (security_invoker = true) as
select
  date_trunc('day', e.occurred_at) as day,
  e.environment,
  e.feature,
  t.tag,
  count(*) as events,
  percentile_cont(0.50) within group (order by e.duration_ms)::integer as p50_ms,
  percentile_cont(0.95) within group (order by e.duration_ms)::integer as p95_ms
from public.perf_events e
cross join lateral unnest(e.tags) as t(tag)
group by 1, 2, 3, 4;

revoke all on public.perf_recent_problems, public.perf_tags_daily from anon, authenticated;
