-- What Claude picks out of an Interpreter session for the patient's details (the user's decision,
-- 2026-12-12): the medicines the doctor prescribed and the doctor's critical remarks.
--
-- Written with the AI summary by the backend (services/interpreter_session_service.py), shown on
-- Patient details marked as picked out by AI, never added to a prescription. Each item names the
-- doctor's turn it came from; the backend keeps only items from turns the doctor certainly spoke
-- (Critical Rule 4) whose numbers all appear in that turn.
--
-- {"medicines": [{"text", "turn", "at"}], "remarks": [{"text", "turn", "at"}]}; null until written.
-- The existing update policy already limits writing it to the person who recorded the session.

alter table public.interpreter_sessions
  add column findings jsonb
    check (findings is null or (jsonb_typeof(findings) = 'object' and octet_length(findings::text) <= 40000));

comment on column public.interpreter_sessions.findings is
  'Medicines the doctor prescribed and the doctor''s critical remarks, picked out by Claude from the turns.';
