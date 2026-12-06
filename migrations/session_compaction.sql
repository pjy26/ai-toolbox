-- Session Compaction v1:
-- Chunked rolling session summary for long single-session conversations (>24 messages).
-- Stabilizes prefix cache for 10+ consecutive turns between compactions while preserving
-- scene objects, emotional arcs, and open threads beyond the 30-message raw window.
-- Automatically invalidated whenever any turn in the session is marked excluded.

begin;

create table if not exists public.chat_session_summaries (
  session_id uuid primary key references public.chat_sessions(id) on delete cascade,
  companion_id uuid not null references public.companions(id) on delete cascade,
  rolling_summary text not null check (char_length(rolling_summary) between 1 and 1200),
  summary_through_at timestamptz not null,
  summary_through_id uuid references public.chat_messages(id) on delete set null,
  summarized_count integer not null default 0 check (summarized_count >= 0),
  updated_at timestamptz not null default now()
);

create index if not exists chat_session_summaries_companion_idx
  on public.chat_session_summaries(companion_id, updated_at desc);

alter table public.chat_session_summaries enable row level security;
revoke all on public.chat_session_summaries from public, anon, authenticated;
grant all on public.chat_session_summaries to service_role;

create or replace function public.clear_session_summary_on_exclude() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  delete from public.chat_session_summaries where session_id = new.session_id;
  return new;
end $$;

revoke all on function public.clear_session_summary_on_exclude() from public, anon, authenticated;
drop trigger if exists clear_session_summary_on_exclude on public.chat_turns;
create trigger clear_session_summary_on_exclude
  after update of excluded on public.chat_turns
  for each row when (new.excluded and not old.excluded)
  execute function public.clear_session_summary_on_exclude();

insert into public.amara_schema_versions(version)
  values('session_compaction_v1')
  on conflict do nothing;

commit;
