-- Interaction Memory v1 (Incremental):
-- Allows Amara to learn how to respond to a specific user from verified past interaction
-- feedback without adding global intimacy scores, extra synchronous LLM calls, or static prompt bloat.
--
-- 1) Adds a shared server-monotonic sequence (`public.interaction_event_seq`) and `chat_turns.turn_seq`
--    so async extraction writes always carry original turn order (never out-of-order worker finish time),
--    and synchronous deletions/retractions always receive a strictly higher sequence number.
-- 2) Adds `public.interaction_events` scoped strictly to (user_id, companion_id, topic_key, scene_key)
--    with contentless `erase` tombstones, idempotent unique key per (companion_id, source_message_id, topic_key, scene_key, op),
--    and strict server-only RLS (`service_role` only).
-- Idempotent upgrade after memory_architecture_v7.sql.

begin;

create sequence if not exists public.interaction_event_seq;
grant usage, select on sequence public.interaction_event_seq to service_role;

alter table public.chat_turns
  add column if not exists turn_seq bigint default nextval('public.interaction_event_seq');

-- Backfill existing turns deterministically in chronological creation order.
with ordered as (
  select id, row_number() over (order by created_at asc, id asc) as rn
  from public.chat_turns
  where turn_seq is null
)
update public.chat_turns t
set turn_seq = nextval('public.interaction_event_seq')
from ordered o
where t.id = o.id and t.turn_seq is null;

create index if not exists chat_turns_companion_turn_seq_idx
  on public.chat_turns(companion_id, turn_seq desc);

create table if not exists public.interaction_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  companion_id uuid not null references public.companions on delete cascade,
  session_id uuid references public.chat_sessions on delete set null,
  seq bigint not null,
  topic_key text not null check (topic_key ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  scene_key text not null check (scene_key ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  topic_label text,
  scope_owner text not null default 'self',
  scope_keywords text[] not null default '{}',
  op text not null check (op in ('adopt', 'preference', 'repair', 'retire', 'resetStyle', 'pause', 'resume', 'erase')),
  source_message_id uuid,
  source_role text not null default 'user' check (source_role in ('user', 'system')),
  prior_reply_id uuid,
  origin_message_id uuid,
  evidence_kind text,
  literal text check (literal is null or length(literal) <= 32),
  meaning text check (meaning is null or length(meaning) <= 120),
  preference_value text check (preference_value is null or preference_value in ('listen', 'start', 'celebrate', 'noProbe')),
  explicit_future boolean not null default false,
  verified boolean not null default false,
  until_seq bigint,
  expires_at timestamptz,
  topic_embedding vector(1024),
  created_at timestamptz not null default now()
);

create index if not exists interaction_events_companion_seq_idx
  on public.interaction_events(companion_id, seq asc);

create index if not exists interaction_events_companion_scope_idx
  on public.interaction_events(companion_id, topic_key, scene_key, seq asc);

-- Idempotent per-source deduplication (mirrors policy.mjs [sourceId, op] within a scope).
create unique index if not exists interaction_events_source_op_uniq
  on public.interaction_events(companion_id, topic_key, scene_key, source_message_id, op)
  where source_message_id is not null;

alter table public.interaction_events enable row level security;
revoke all on public.interaction_events from public, anon, authenticated;
grant all on public.interaction_events to service_role;

-- Atomic server-side sequence allocator for synchronous erase markers (e.g. memory deletion).
create or replace function public.next_interaction_seq()
returns bigint
language sql
volatile
set search_path = public, pg_temp as $$
  select nextval('public.interaction_event_seq');
$$;

revoke all on function public.next_interaction_seq() from public, anon, authenticated;
grant execute on function public.next_interaction_seq() to service_role;

-- Contentless erase helper: inserts a higher-seq erase tombstone for specified scopes and scrubs
-- literal/meaning/topic_label/embedding from superseded rows without keeping sensitive copies.
create or replace function public.erase_interaction_scope(
  p_user uuid,
  p_companion uuid,
  p_topic_key text,
  p_scene_key text
)
returns bigint
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_seq bigint;
begin
  perform 1 from public.companions where id = p_companion and user_id = p_user for update;
  if not found then
    return null;
  end if;

  v_seq := nextval('public.interaction_event_seq');

  update public.interaction_events
    set literal = null,
        meaning = null,
        topic_label = null,
        scope_keywords = '{}',
        topic_embedding = null
  where companion_id = p_companion
    and user_id = p_user
    and topic_key = p_topic_key
    and scene_key = p_scene_key
    and seq < v_seq;

  insert into public.interaction_events (
    user_id, companion_id, seq, topic_key, scene_key,
    op, source_role, evidence_kind, verified
  ) values (
    p_user, p_companion, v_seq, p_topic_key, p_scene_key,
    'erase', 'system', 'retraction', true
  );

  return v_seq;
end $$;

revoke all on function public.erase_interaction_scope(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.erase_interaction_scope(uuid, uuid, text, text) to service_role;

insert into public.amara_schema_versions(version)
  values('interaction_memory_v1')
  on conflict do nothing;

commit;
