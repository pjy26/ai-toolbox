-- Safety & Memory Reliability v6:
-- 1) Unified Ephemeral ("Off the record") Scope (P1-01):
--    - Adds explicit `chat_turns.is_ephemeral` distinct from global `allow_memory`.
--    - `begin_companion_turn` accepts optional `p_ephemeral boolean default false` (backward-compatible).
--    - `turn_history` isolates ephemeral turns from normal-mode context: when the current turn is
--      non-ephemeral, all prior `is_ephemeral = true` turns are excluded from LLM history and worker context.
--    - `memory_eligible_messages` excludes `is_ephemeral = true` turns so session compaction,
--      dreams, letters, and insights never ingest off-the-record content.
-- 2) Entity-Level Memory Retraction Tombstones (P1-03):
--    - Adds `public.memory_retractions` storing ONLY hashed entity/key tokens (zero raw PII) so
--      delayed/in-flight memory extraction cannot resurrect forgotten entities under synonym keys.
--    - `edit_trusted_memory` (on forget) and `clear_session_summary_on_exclude` invalidate
--      companion-wide `chat_session_summaries` even for manually created cards with null source_message_id.
-- 3) Associative Semantic Recall Floor (P2-01):
--    - Adjusts `match_memory_summaries_v2` cosine floor from 0.48 -> 0.42 while keeping weighted ranking.
-- Idempotent upgrade after memory_reliability_v5.sql / prompt_debug_v1.sql.

begin;

-- =====================================================================
-- 1. Ephemeral scope column & memory retraction tombstone table
-- =====================================================================

alter table public.chat_turns
  add column if not exists is_ephemeral boolean not null default false;

create index if not exists chat_turns_companion_ephemeral_idx
  on public.chat_turns(companion_id)
  where is_ephemeral;

create table if not exists public.memory_retractions (
  id bigint generated always as identity primary key,
  companion_id uuid not null references public.companions on delete cascade,
  memory_key_hash text,
  entity_hashes text[] not null default '{}',
  retracted_at timestamptz not null default now()
);

create index if not exists memory_retractions_companion_at_idx
  on public.memory_retractions(companion_id, retracted_at desc);

alter table public.memory_retractions enable row level security;
revoke all on public.memory_retractions from public, anon, authenticated;
grant all on public.memory_retractions to service_role;
grant usage, select on sequence public.memory_retractions_id_seq to service_role;

-- =====================================================================
-- 2. begin_companion_turn: atomic is_ephemeral + allow_memory initialization
-- =====================================================================

drop function if exists public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid);
drop function if exists public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text);
drop function if exists public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text, boolean);

create or replace function public.begin_companion_turn(
  p_id uuid,
  p_user uuid,
  p_companion uuid,
  p_session uuid,
  p_text text,
  p_locale text,
  p_lease uuid,
  p_timezone text default null,
  p_ephemeral boolean default false
) returns jsonb
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  t public.chat_turns;
  sid uuid := p_session;
  mid uuid;
  saved text;
  v_prev_active_at timestamptz;
  v_tz text := nullif(trim(coalesce(p_timezone, '')), '');
  v_ephemeral boolean := coalesce(p_ephemeral, false);
begin
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  select * into t from public.chat_turns where id = p_id for update;
  if found then
    if t.user_id <> p_user or t.companion_id <> p_companion
      or (sid is not null and sid <> t.session_id)
      or not exists(select 1 from public.chat_messages where id = t.user_message_id and content = p_text)
    then
      return '{"state":"conflict"}';
    end if;
    if t.assistant_message_id is not null then
      select content into strict saved from public.chat_messages where id = t.assistant_message_id;
      return jsonb_build_object(
        'state', 'complete', 'session_id', t.session_id,
        'message_id', t.user_message_id, 'reply_id', t.assistant_message_id, 'reply', saved
      );
    end if;
    if t.request_until > now() then return '{"state":"busy"}'; end if;
    update public.chat_turns
      set request_lease = p_lease, request_until = now() + interval '35 seconds'
      where id = p_id;
    return jsonb_build_object('state', 'claimed', 'session_id', t.session_id, 'message_id', t.user_message_id);
  end if;

  -- Lock companion first and snapshot its pre-turn last_active_at before onPersist mutates it.
  select c.last_active_at into v_prev_active_at
    from public.companions c
    where c.id = p_companion and c.user_id = p_user
    for update;
  if not found then return '{"state":"missing"}'; end if;

  if sid is null then
    sid := public.ensure_primary_session(p_user, p_companion);
  elsif not exists (
    select 1 from public.chat_sessions s
    where s.id = sid and s.user_id = p_user and s.companion_id = p_companion
  ) then
    return '{"state":"missing"}';
  end if;
  if sid is null then return '{"state":"missing"}'; end if;

  insert into public.chat_messages(session_id, role, content)
    values (sid, 'user', p_text)
    returning id into mid;
  insert into public.chat_turns(
    id, user_id, companion_id, session_id, user_message_id,
    request_lease, request_until, locale, allow_memory, is_ephemeral,
    prev_active_at, timezone
  ) values (
    p_id, p_user, p_companion, sid, mid, p_lease,
    now() + interval '35 seconds', p_locale,
    case
      when v_ephemeral then false
      else coalesce((select memory_enabled from public.user_settings where user_id = p_user), true)
    end,
    v_ephemeral,
    v_prev_active_at,
    coalesce(v_tz, (select nullif(timezone, '') from public.user_settings where user_id = p_user), 'UTC')
  );
  return jsonb_build_object('state', 'claimed', 'session_id', sid, 'message_id', mid);
end $$;

revoke all on function public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text, boolean) to service_role;

-- =====================================================================
-- 3. turn_history & memory_eligible_messages: enforce ephemeral scope boundary
-- =====================================================================

drop function if exists public.turn_history(uuid, uuid);
create function public.turn_history(p_turn uuid, p_user uuid)
returns table(id uuid, role text, content text, created_at timestamptz)
language sql stable
set search_path = public, extensions, pg_temp as $$
  select m.id, m.role, m.content, m.created_at
  from public.chat_turns t
  join public.chat_messages source on source.id = t.user_message_id
  join public.chat_sessions current_session on current_session.id = t.session_id
  join public.chat_sessions message_session
    on message_session.companion_id = current_session.companion_id
    and message_session.user_id = current_session.user_id
  join public.chat_messages m on m.session_id = message_session.id
  where t.id = p_turn and t.user_id = p_user
    and (m.created_at, m.id) < (source.created_at, source.id)
    and not exists (
      select 1 from public.chat_turns x
      where x.companion_id = t.companion_id
        and (x.excluded or (not t.is_ephemeral and x.is_ephemeral))
        and m.id in (x.user_message_id, x.assistant_message_id)
    )
  order by m.created_at desc, m.id desc
  limit 30;
$$;

revoke all on function public.turn_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.turn_history(uuid, uuid) to service_role;

create or replace view public.memory_eligible_messages as
select m.*, s.companion_id, s.user_id
from public.chat_messages m
join public.chat_sessions s on s.id = m.session_id
where not exists (
  select 1 from public.chat_turns t
  where t.companion_id = s.companion_id
    and (t.excluded or t.is_ephemeral)
    and m.id in (t.user_message_id, t.assistant_message_id)
);

revoke all on public.memory_eligible_messages from public, authenticated, anon;
grant select on public.memory_eligible_messages to service_role;

-- =====================================================================
-- 4. Companion-wide compaction invalidation on forget / turn exclusion
-- =====================================================================

create or replace function public.clear_session_summary_on_exclude()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  delete from public.chat_session_summaries
    where companion_id = new.companion_id or session_id = new.session_id;
  return new;
end $$;

revoke all on function public.clear_session_summary_on_exclude() from public, anon, authenticated;

create or replace function public.edit_trusted_memory(p_user uuid, p_memory uuid, p_revision int, p_text text)
returns text
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  m public.memory_summaries;
  cid uuid;
begin
  select s.companion_id into cid
    from public.memory_summaries s
    join public.companions c on c.id = s.companion_id
    where s.id = p_memory and c.user_id = p_user;
  if cid is null then return 'missing'; end if;
  perform 1 from public.companions where id = cid for update;
  select * into m from public.memory_summaries where id = p_memory for update;
  if not found then return 'missing'; end if;
  if p_revision is not null and p_revision <> m.revision then return 'conflict'; end if;
  if p_text is not null and length(trim(p_text)) not between 1 and 1000 then return 'invalid'; end if;

  insert into public.memory_versions(companion_id, memory_id, memory_key, revision, summary, source_message_id, status)
    values (cid, m.id, m.memory_key, m.revision, m.summary, m.source_message_id, case when p_text is null then 'deleted' else 'superseded' end)
    on conflict (memory_id, revision) do nothing;

  if p_text is null then
    update public.chat_turns
      set excluded = true
      where companion_id = cid and user_message_id in (
        select source_message_id from public.memory_versions where memory_id = m.id
        union
        select message_id from public.memory_evidence where memory_id = m.id
      );
    -- Also invalidate companion-wide rolling session summary even for manually created cards
    -- whose source_message_id is NULL.
    delete from public.chat_session_summaries where companion_id = cid;
    update public.memory_versions set summary = null, memory_key = md5(m.memory_key) where memory_id = m.id;
    delete from public.memory_summaries where id = m.id;
  else
    update public.memory_summaries
      set summary = trim(p_text),
          revision = revision + 1,
          provenance = 'user_edit',
          embedding = null,
          effective_at = clock_timestamp()
      where id = m.id;
  end if;
  return 'ok';
end $$;

revoke all on function public.edit_trusted_memory(uuid, uuid, int, text) from public, anon, authenticated;
grant execute on function public.edit_trusted_memory(uuid, uuid, int, text) to service_role;

-- =====================================================================
-- 5. Associative semantic recall floor (0.48 -> 0.42)
-- =====================================================================

drop function if exists public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float);

create or replace function public.match_memory_summaries_v2(
  p_companion_id uuid,
  p_query_embedding vector(1024) default null,
  p_limit int default 6,
  p_w_importance float default 0.3,
  p_w_cosine float default 0.5,
  p_w_recency float default 0.2,
  p_half_life_days float default 30
)
returns table (
  id uuid,
  summary text,
  importance smallint,
  updated_at timestamptz,
  effective_at timestamptz,
  is_pinned boolean,
  event_date date,
  valid_until timestamptz,
  score float
)
language sql stable
set search_path = public, extensions, pg_temp as $$
  select
    m.id,
    m.summary,
    m.importance,
    m.updated_at,
    coalesce(m.effective_at, m.created_at, m.updated_at) as effective_at,
    coalesce(m.is_pinned, false) as is_pinned,
    m.event_date,
    m.valid_until,
    p_w_importance * (m.importance::float / 5.0)
    + p_w_cosine * (1 - (m.embedding <=> p_query_embedding))
    + p_w_recency * power(
        0.5,
        greatest(0, extract(epoch from (now() - coalesce(m.effective_at, m.created_at, m.updated_at)))) / 86400.0 / p_half_life_days
      )
    as score
  from public.memory_summaries m
  where m.companion_id = p_companion_id
    and p_query_embedding is not null
    and m.embedding is not null
    and 1 - (m.embedding <=> p_query_embedding) >= 0.42
  order by score desc
  limit p_limit;
$$;

revoke all on function public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float) from public, anon;
grant execute on function public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float) to authenticated, service_role;

insert into public.amara_schema_versions(version)
  values('safety_memory_v6')
  on conflict do nothing;

commit;
