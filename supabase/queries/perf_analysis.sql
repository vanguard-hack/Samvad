-- Performance analysis for public.perf_events (see migrations/20261208120000_perf_events.sql).
-- Run in the Supabase SQL editor (doctors can't read this table through the API).
-- Times are in milliseconds. Change the intervals to look further back.

-- 1. Health at a glance: every monitored feature, last 24 hours.
select feature, operation, count(*) as calls,
       percentile_cont(0.50) within group (order by duration_ms)::int as p50_ms,
       percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms,
       max(duration_ms) as max_ms,
       round(100.0 * count(*) filter (where outcome in ('error', 'timeout')) / count(*), 1) as error_pct,
       count(*) filter (where outcome = 'fallback') as fallbacks
from public.perf_events
where event_type = 'request' and occurred_at > now() - interval '24 hours'
group by 1, 2
order by p95_ms desc;

-- 2. Where an interpreter turn's time goes: the request vs the Claude call inside it.
select r.request_id, r.occurred_at, r.duration_ms as turn_ms, r.engine,
       r.source_language || '->' || r.target_language as langs,
       c.duration_ms as claude_ms, c.ttfb_ms as claude_ttfb_ms, c.model, c.input_tokens, c.output_tokens,
       r.duration_ms - coalesce(c.duration_ms, 0) as backend_overhead_ms
from public.perf_events r
left join public.perf_events c on c.request_id = r.request_id and c.event_type = 'external_call' and c.provider = 'bedrock'
where r.event_type = 'request' and r.feature = 'interpreter' and r.occurred_at > now() - interval '24 hours'
order by r.occurred_at desc
limit 100;

-- 3. Live speech: how long after the speaker stops until the final transcript arrives.
select date_trunc('hour', occurred_at) as hour, count(*) as utterances,
       percentile_cont(0.50) within group (order by duration_ms)::int as p50_ms,
       percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms
from public.perf_events
where feature = 'stt_stream' and operation = 'final_after_speech_end' and occurred_at > now() - interval '7 days'
group by 1 order by 1 desc;

-- 4. Models and providers compared (Bedrock model, Sarvam endpoint, Google Calendar).
select provider, model, region, operation, count(*) as calls,
       percentile_cont(0.50) within group (order by duration_ms)::int as p50_ms,
       percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms,
       round(avg(input_tokens)) as avg_in_tokens, round(avg(output_tokens)) as avg_out_tokens,
       count(*) filter (where http_status = 429) as throttled,
       count(*) filter (where attempt > 0) as retries
from public.perf_events
where event_type = 'external_call' and occurred_at > now() - interval '7 days'
group by 1, 2, 3, 4
order by calls desc;

-- 5. Assistant / voice orb: steps and tools per question, and the slowest tools.
select feature, (meta ->> 'steps')::int as steps, count(*) as questions,
       percentile_cont(0.50) within group (order by duration_ms)::int as p50_ms
from public.perf_events
where event_type = 'request' and feature in ('assistant', 'voice_orb') and occurred_at > now() - interval '7 days'
group by 1, 2 order by 1, 2;

select feature, operation as tool, provider, count(*) as calls,
       percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms,
       count(*) filter (where outcome <> 'ok') as failed
from public.perf_events
where event_type = 'stage' and operation like 'tool:%' and occurred_at > now() - interval '7 days'
group by 1, 2, 3 order by p95_ms desc;

-- 6. Problems: errors, timeouts and fallbacks (the view keeps the last 7 days).
select * from public.perf_recent_problems limit 100;

-- 7. Did a deploy change anything? p50/p95 per app version (Railway commit).
select app_version, feature, count(*) as calls,
       percentile_cont(0.50) within group (order by duration_ms)::int as p50_ms,
       percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms
from public.perf_events
where event_type = 'request' and environment = 'production' and occurred_at > now() - interval '30 days'
group by 1, 2 order by 2, min(occurred_at);

-- 8. Daily trend (precomputed view).
select * from public.perf_daily where event_type = 'request' and day > now() - interval '14 days' order by day desc, feature;

-- 9. Tags: what is slow, retried or falling back, and from which page.
select * from public.perf_tags_daily where day > now() - interval '7 days' order by events desc limit 50;

-- Interpreter turns that fell back to Sarvam's translator, by page and language pair:
select tags, source_language, target_language, count(*), percentile_cont(0.5) within group (order by duration_ms)::int as p50_ms
from public.perf_events
where event_type = 'request' and feature = 'interpreter' and tags @> array['fallback_translator']
  and occurred_at > now() - interval '7 days'
group by 1, 2, 3 order by 4 desc;

-- Bedrock time split by purpose (translate vs detect_language vs drafts vs agent steps):
select t.tag as purpose, count(*) as calls,
       percentile_cont(0.50) within group (order by e.duration_ms)::int as p50_ms,
       percentile_cont(0.95) within group (order by e.duration_ms)::int as p95_ms,
       sum(e.input_tokens) as input_tokens, sum(e.output_tokens) as output_tokens
from public.perf_events e cross join lateral unnest(e.tags) as t(tag)
where e.provider = 'bedrock' and e.event_type = 'external_call'
  and t.tag in ('translate', 'detect_language', 'intake_parse', 'agent_step', 'draft_report', 'draft_translation')
  and e.occurred_at > now() - interval '7 days'
group by 1 order by p95_ms desc;

-- TTS per page (interpreter vs intake vs assistant):
select (select t from unnest(tags) t where t like 'page:%' limit 1) as page, count(*),
       percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms
from public.perf_events
where event_type = 'request' and feature = 'tts' and occurred_at > now() - interval '7 days'
group by 1 order by 2 desc;

-- Cold starts: first Wispr Flow session, Sarvam live connect, sign-in checks.
select operation, count(*), percentile_cont(0.95) within group (order by duration_ms)::int as p95_ms
from public.perf_events
where tags && array['cold_start', 'cache_miss'] and occurred_at > now() - interval '7 days'
group by 1;

-- Retention (pg_cron is not enabled on this project, so run this now and then, or enable pg_cron):
-- select public.prune_perf_events(90);
