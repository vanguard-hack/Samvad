-- Samvad Assistant (agent) chat history, kept in the existing conversation tables.
-- A session of kind 'agent' is one chat on the Samvad Assistant page; its
-- assistant messages keep the structured answer (paragraphs, appointment cards,
-- suggestions) in `details`, so a past chat reopens exactly as it was shown.
-- RLS is unchanged: each user sees only their own sessions and messages.

alter table public.assistant_sessions
  drop constraint if exists assistant_sessions_kind_check;
alter table public.assistant_sessions
  add constraint assistant_sessions_kind_check check (kind in ('assistant', 'intake', 'agent'));

-- When the chat was last active, so the history lists recently continued chats first.
alter table public.assistant_sessions
  add column last_message_at timestamptz;
update public.assistant_sessions s
set last_message_at = coalesce((select max(m.created_at) from public.assistant_messages m where m.session_id = s.id), s.started_at);
alter table public.assistant_sessions
  alter column last_message_at set default now(),
  alter column last_message_at set not null;

-- The structured answer of an agent reply (bounded, always a JSON object).
alter table public.assistant_messages
  add column details jsonb
    check (details is null or (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 65536));

create or replace function public.touch_assistant_session()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.assistant_sessions set last_message_at = new.created_at where id = new.session_id;
  return new;
end;
$$;

create trigger assistant_messages_touch_session
after insert on public.assistant_messages
for each row execute function public.touch_assistant_session();

-- The history sidebar: one user's agent chats, most recently active first.
create index assistant_sessions_doctor_kind_recent_idx
  on public.assistant_sessions (doctor_id, kind, last_message_at desc);
