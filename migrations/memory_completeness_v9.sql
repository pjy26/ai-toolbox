-- Memory Completeness v9:
-- 1) Explicit `chat_turns.memory_paused` snapshot so turns sent while `user_settings.memory_enabled = false`
--    stay excluded from `memory_eligible_messages` (Dreams, Letters, Insights) and `voice_memory_sources`
--    even after the user re-enables long-term memory later.
-- 2) Peer-scoped QQ private chat continuity (`voice_peer_sessions`): `/new` resets the 15-turn context
--    and short-term topic focus while preserving long-term `voice_memory_entries` for that exact QQ OpenID
--    private peer, keeping Web, QQ groups, and different QQ OpenIDs strictly isolated.
-- 3) Atomic server-owned RPCs `exclude_companion_turn` (post-send single-turn memory exclusion) and
--    `clear_companion_memories` (one-click companion memory reset with anti-resurrection cutoffs).

begin;
set local search_path = public, extensions, pg_temp;

-- =====================================================================
-- 1. Per-turn memory_paused snapshot & updated eligibility views
-- =====================================================================

alter table public.chat_turns
  add column if not exists memory_paused boolean not null default false;

-- v4 marked *all* turns allow_memory=false to bypass the legacy queue.
-- Before snapshots, only a durable job, entry or focus proves those turns
-- were accepted with memory on. Quarantine ambiguous history once, without
-- deleting messages or hiding them from the short chat window.
do $$
begin
  if not exists (select from public.amara_schema_versions where version='voice_consent_snapshot_v9') then
    update public.chat_turns t set memory_paused=true
      where not t.allow_memory and not t.excluded and not t.is_ephemeral and not t.memory_paused
        and not exists (select from public.voice_memory_entries e where e.source=t.id)
        and not exists (select from public.voice_memory_focus f where f.source=t.id)
        and not exists (select from public.voice_memory_jobs j where j.source=t.id);
    insert into public.amara_schema_versions(version) values('voice_consent_snapshot_v9');
  end if;
end $$;

create index if not exists chat_turns_companion_memory_paused_idx
  on public.chat_turns(companion_id)
  where memory_paused;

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
  v_memory_enabled boolean;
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

  select coalesce((select memory_enabled from public.user_settings where user_id=p_user),true)
    into v_memory_enabled;
  insert into public.chat_messages(session_id, role, content)
    values (sid, 'user', p_text)
    returning id into mid;
  insert into public.chat_turns(
    id, user_id, companion_id, session_id, user_message_id,
    request_lease, request_until, locale, allow_memory, is_ephemeral,
    memory_paused, prev_active_at, timezone
  ) values (
    p_id, p_user, p_companion, sid, mid, p_lease,
    now() + interval '35 seconds', p_locale,
    (not v_ephemeral) and v_memory_enabled,
    v_ephemeral,
    (not v_ephemeral) and (not v_memory_enabled),
    v_prev_active_at,
    coalesce(v_tz, (select nullif(timezone, '') from public.user_settings where user_id = p_user), 'UTC')
  );
  return jsonb_build_object('state', 'claimed', 'session_id', sid, 'message_id', mid);
end $$;

create or replace view public.memory_eligible_messages as
select m.*, s.companion_id, s.user_id
from public.chat_messages m
join public.chat_sessions s on s.id = m.session_id
where not exists (
  select 1 from public.chat_turns t
  where t.companion_id = s.companion_id
    and (t.excluded or t.is_ephemeral or t.memory_paused)
    and m.id in (t.user_message_id, t.assistant_message_id)
);

revoke all on public.memory_eligible_messages from public, authenticated, anon;
grant select on public.memory_eligible_messages to service_role;

create or replace view public.voice_memory_sources as
  select t.id, t.companion_id, t.user_id, t.session_id, t.user_message_id, t.created_at,
         q.content as question, a.content as answer
    from public.chat_turns t
    join public.chat_sessions s on s.id = t.session_id and s.user_id = t.user_id and s.companion_id = t.companion_id
    join public.chat_messages q on q.id = t.user_message_id and q.session_id = t.session_id and q.role = 'user'
    join public.chat_messages a on a.id = t.assistant_message_id and a.session_id = t.session_id and a.role = 'assistant'
    where not t.excluded and not t.is_ephemeral and not t.allow_memory and not t.memory_paused;

revoke all on public.voice_memory_sources from public, anon, authenticated;
grant select on public.voice_memory_sources to service_role;

drop trigger if exists voice_source_withdrawn on public.chat_turns;
create trigger voice_source_withdrawn
  after update of excluded, is_ephemeral, allow_memory, memory_paused, assistant_message_id on public.chat_turns
  for each row
  when (new.excluded or new.is_ephemeral or new.allow_memory or new.memory_paused or new.assistant_message_id is null)
  execute function public.clear_voice_source();

-- =====================================================================
-- 2. QQ c2c peer continuity across `/new` resets (strictly isolated per OpenID)
-- =====================================================================

create or replace function public.voice_peer_sessions(p_user uuid, p_companion uuid, p_session uuid)
returns uuid[]
language plpgsql
stable
set search_path = public, pg_temp as $$
declare
  v_title text;
  v_prefix text;
  v_peers uuid[];
begin
  select s.title into v_title
    from public.chat_sessions s
    where s.id = p_session and s.user_id = p_user and s.companion_id = p_companion;
  if v_title is not null and v_title ~ '^QQ · 新对话 · 私聊 [0-9a-f]{16}( · [0-9]+)?$' then
    v_prefix := substring(v_title from '^(QQ · 新对话 · 私聊 [0-9a-f]{16})');
    select array_agg(s.id order by s.created_at desc, s.id) into v_peers
      from public.chat_sessions s
      where s.user_id = p_user
        and s.companion_id = p_companion
        and (s.title = v_prefix or s.title like v_prefix || ' · %');
    if v_peers is not null and cardinality(v_peers) > 0 then
      return v_peers;
    end if;
  end if;
  return array[p_session];
end $$;

create or replace function public.apply_voice_job(p_id uuid, p_lease uuid, p_changes jsonb)
returns integer
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  t chat_turns;
  j voice_memory_jobs;
  peers uuid[];
  item jsonb;
  p jsonb;
  prev voice_memory_entries;
  current_entry voice_memory_entries;
  k text;
  q text;
  original text;
  kind_prefix text;
  winners text[] := '{}';
  newer boolean;
  chain text;
begin
  -- Same lock order as clear/exclude, including callers using the legacy RPC.
  perform 1 from companions where id=(select companion_id from chat_turns where id=p_id) for update;
  select * into t from chat_turns where id = p_id for update;
  select * into j from voice_memory_jobs where source = p_id and lease = p_lease and due > now() for update;
  if not found then return 0; end if;
  if not exists(select from voice_memory_sources where id = p_id) or
     not coalesce((select memory_enabled from user_settings where user_id = t.user_id), true) then
    delete from voice_memory_jobs where source = p_id;
    return 0;
  end if;

  peers := public.voice_peer_sessions(t.user_id, t.companion_id, t.session_id);

  for item in select value from jsonb_array_elements(p_changes) loop
    if item ? 'vectorFor' then
      update voice_memory_entries e set embedding = (item->>'embedding')::vector
        where e.id = item->>'vectorFor' and e.user_id = t.user_id and e.companion_id = t.companion_id
          and e.session_id = any(peers) and e.active and e.embedding is null
          and exists(select from voice_memory_sources v where v.id = e.source and v.session_id = e.session_id);
      continue;
    end if;
    p := item->'pointer';
    select * into prev from voice_memory_entries
      where id = item->>'prior' and session_id = any(peers)
        and companion_id = t.companion_id and user_id = t.user_id;
    if item->>'prior' is not null and prev.id is null then continue; end if;
    if item->>'done' = 'true' then
      update voice_memory_entries set active = false, embedding = null
        where id = prev.id and active
          and pointer->>'kind' in ('plan', 'interest')
          and (occurred_at, source) < (t.created_at, t.id);
      continue;
    end if;
    if p->>'kind' not in ('shared', 'view', 'plan', 'interest') or
       (prev.id is not null and (prev.pointer->>'kind' <> p->>'kind'
         or coalesce(prev.pointer->>'userQuote' = 'true', false) <> coalesce(p->>'userQuote' = 'true', false))) then
      continue;
    end if;
    select voice_span(case when p->>'userQuote' = 'true' then question else answer end,
      (p->>'start')::int, (p->>'length')::int), question
      into q, original from voice_memory_sources where id = p_id;
    if q is null then continue; end if;
    k := case when p->>'kind' = 'shared' and p->>'userQuote' = 'true' then voice_fact_key(q) end;
    if p->>'kind' = 'shared' and p->>'userQuote' = 'true' and q ~ '^(现在|目前)(已经)?(搬到|搬去了|住在)' then
      k := voice_fact_key('我' || q);
    end if;
    if prev.id is not null and prev.fact_key is distinct from k then continue; end if;
    if k is not null and not voice_asserts_fact(original, (p->>'start')::int, q) then continue; end if;

    kind_prefix := (p->>'kind') || case when p->>'userQuote' = 'true' then ':user:' else ':amara:' end;
    if exists (
      select 1 from voice_memory_cutoffs c
      where c.session_id = any(peers)
        and c.removed_at >= t.created_at
        and (
          (k is not null and c.fact_key = k)
          or c.fact_key = voice_quote_key(c.session_id, q)
          or c.fact_key = kind_prefix || voice_quote_key(c.session_id, q)
        )
    ) then
      continue;
    end if;

    if prev.id is null and k is null and exists (
      select 1 from voice_memory_entries e
      join voice_memory_sources v on v.id = e.source and v.session_id = e.session_id
        and v.user_id = e.user_id and v.companion_id = e.companion_id
      where e.user_id = t.user_id and e.companion_id = t.companion_id and e.session_id = any(peers)
        and e.active and e.pointer->>'kind' = p->>'kind'
        and coalesce(e.pointer->>'userQuote' = 'true', false) = coalesce(p->>'userQuote' = 'true', false)
        and voice_span(case when e.pointer->>'userQuote' = 'true' then v.question else v.answer end,
          (e.pointer->>'start')::int, (e.pointer->>'length')::int) = q
    ) then
      continue;
    end if;

    select * into current_entry from voice_memory_entries
      where session_id = any(peers) and active
        and case when prev.id is not null then lineage = prev.lineage else fact_key = k end
      order by occurred_at desc, source desc limit 1;
    if prev.id is not null and current_entry.id is null then continue; end if;
    if k is not null and exists(
      select from voice_memory_entries
      where session_id = any(peers) and active and fact_key = k
        and lineage is distinct from current_entry.lineage
    ) then
      continue;
    end if;

    chain := coalesce(current_entry.lineage, p->>'id');
    newer := current_entry.id is null or (t.created_at, t.id) > (current_entry.occurred_at, current_entry.source);
    if newer and current_entry.id is not null then
      update voice_memory_entries set active = false, embedding = null where id = current_entry.id;
    end if;
    insert into voice_memory_entries(id, lineage, source, session_id, companion_id, user_id, occurred_at, active, pointer, fact_key, embedding)
      values(p->>'id', chain, p_id, t.session_id, t.companion_id, t.user_id, t.created_at, newer,
        p || jsonb_build_object('at', t.created_at), k, case when newer then (item->>'embedding')::vector end);
    if newer then winners := array_append(winners, p->>'id'); end if;
  end loop;

  insert into voice_memory_focus(source, session_id, occurred_at, focus)
    values(p_id, t.session_id, t.created_at, jsonb_strip_nulls(jsonb_build_object(
      'messageId', t.user_message_id, 'session', t.session_id, 'at', t.created_at,
      'used', coalesce((select jsonb_agg(e.id order by u.ord)
        from jsonb_array_elements_text(j.context->'used') with ordinality as u(id, ord)
        join voice_memory_entries e on e.id = u.id and e.session_id = any(peers) and e.active), '[]'::jsonb) || to_jsonb(winners),
      'invited', j.context->>'mode' = 'invited',
      'action', case
        when j.context#>>'{decision,action,ref}' is null or exists(
          select from voice_memory_entries e where e.id = j.context#>>'{decision,action,ref}'
          and e.session_id = any(peers) and e.active) then j.context#>'{decision,action}' end)));
  delete from voice_memory_focus where source in (
    select source from voice_memory_focus where session_id = t.session_id order by occurred_at desc, source desc offset 24);
  delete from voice_memory_jobs where source = p_id;
  return cardinality(winners);
end $$;

-- Compare the original people array under the same companion lock as memory
-- deletion. No stale profile snapshot can restore data after a concurrent edit.
create or replace function public.replace_voice_people(
  p_user uuid, p_companion uuid, p_expected jsonb, p_people jsonb
) returns boolean language plpgsql set search_path=public,pg_temp as $$
declare
  existing jsonb;
begin
  perform 1 from companions where id=p_companion and user_id=p_user for update;
  if not found or jsonb_typeof(p_people) is distinct from 'array' then return false; end if;
  select profile->'important_people' into existing from user_profiles where companion_id=p_companion for update;
  if nullif(existing,'null'::jsonb) is distinct from nullif(p_expected,'null'::jsonb) then return false; end if;
  insert into user_profiles(companion_id,profile) values(p_companion,jsonb_build_object('important_people',p_people))
    on conflict(companion_id) do update
      set profile=coalesce(user_profiles.profile,'{}'::jsonb) || excluded.profile;
  return true;
end $$;

-- A zero count is valid when the turn only supplied mood or a person. Check
-- the lease itself, then commit all of the turn's writes in one transaction.
create or replace function public.commit_voice_job(
  p_id uuid, p_lease uuid, p_changes jsonb, p_effects jsonb
) returns jsonb language plpgsql set search_path=public,extensions,pg_temp as $$
declare
  t chat_turns;
  owner companions;
  n int;
  mood jsonb := p_effects->'emotion';
  rel jsonb := p_effects->'relationship';
  peers uuid[];
  people jsonb := p_effects->'people';
  blocked record;
begin
  select * into owner from companions where id=(select companion_id from chat_turns where id=p_id) for update;
  if not found then return '{"status":"stale"}'; end if;
  select * into t from chat_turns where id=p_id and user_id=owner.user_id and companion_id=owner.id for update;
  if not found then return '{"status":"stale"}'; end if;
  perform 1 from voice_memory_jobs where source=p_id and companion_id=t.companion_id
    and lease=p_lease and due > now() for update;
  if not found then return '{"status":"stale"}'; end if;
  if not exists (select from voice_memory_sources where id=p_id) or
     not coalesce((select memory_enabled from user_settings where user_id=t.user_id),true) then
    delete from voice_memory_jobs where source=p_id;
    return '{"status":"stale"}';
  end if;
  if rel is not null and (
    owner.relationship_state is distinct from nullif(rel->'previous','null'::jsonb)
    or owner.relationship_stage is distinct from (rel->>'stageBefore')::int
  ) then return '{"status":"conflict"}'; end if;
  if people is not null then
    peers := voice_peer_sessions(t.user_id,t.companion_id,t.session_id);
    -- Retried duplicates must obey the same deletion cutoffs as the index.
    for blocked in
      select distinct upd->>'text' as quote from jsonb_array_elements(people) person
        cross join lateral jsonb_array_elements(person->'updates') upd
        join voice_memory_cutoffs c on c.session_id=any(peers) and c.removed_at>=t.created_at
          and c.fact_key in (voice_quote_key(c.session_id,upd->>'text'),
            'shared:user:' || voice_quote_key(c.session_id,upd->>'text'))
        where upd->>'voice_turn_id'=p_id::text
    loop
      people := prune_voice_people(people,p_id,blocked.quote);
    end loop;
    if not replace_voice_people(t.user_id,t.companion_id,p_effects->'previousPeople',people) then
      return '{"status":"conflict"}';
    end if;
  end if;
  n := apply_voice_job(p_id,p_lease,p_changes);
  if mood is not null then
    insert into emotion_snapshots(companion_id,user_id,source_message_id,local_date,valence,arousal,weather_code,hour_of_day,is_late_night)
      values(t.companion_id,t.user_id,t.user_message_id,(mood->>'date')::date,(mood->>'valence')::float,
        (mood->>'arousal')::float,mood->>'weather',(mood->>'hour')::int,(mood->>'late')::boolean);
  end if;
  if rel is not null then
    update companions set relationship_state=rel->'next',relationship_stage=(rel->>'stageAfter')::int
      where id=t.companion_id;
    insert into relationship_evaluations(companion_id,user_id,turn_id,local_date,previous_stage,next_stage,
      disclosure_level,rubric,drift_score,surge_detected)
      values(t.companion_id,t.user_id,p_id,(rel->>'date')::date,rel->>'previousStage',rel#>>'{next,stage}',
        rel#>>'{rubric,disclosure_level}',nullif(rel->'rubric','null'::jsonb),
        (rel#>>'{next,signals,drift,crash_drift_score}')::float,coalesce(rel#>>'{rubric,session_surge}'='pass',false));
  end if;
  return jsonb_build_object('status','committed','count',n);
end $$;

-- Rebuild cached 'notes' from surviving updates. Names explicitly maintained
-- by the owner must survive the removal of their last automated update.
create or replace function public.prune_voice_people(p_people jsonb,p_turn uuid,p_quote text)
returns jsonb language plpgsql immutable set search_path=public,pg_temp as $$
declare
  person jsonb;
  kept jsonb;
  original jsonb;
  result jsonb := '[]';
begin
  if jsonb_typeof(p_people) is distinct from 'array' then return p_people; end if;
  for person in select value from jsonb_array_elements(p_people) loop
    original := person->'updates';
    if jsonb_typeof(original)='array' then
      select coalesce(jsonb_agg(item order by ord),'[]') into kept
        from jsonb_array_elements(original) with ordinality as x(item,ord)
        where not (coalesce(item->>'voice_turn_id','')=p_turn::text and (
          p_quote is null or strpos(coalesce(item->>'text',''),p_quote)>0
          or coalesce(strpos(p_quote,nullif(item->>'text','')),0)>0
          or coalesce(strpos(p_quote,nullif(person->>'name','')),0)>0));
      if kept is distinct from original then
        if kept='[]' and (person->>'keep_person') is distinct from 'true' then continue; end if;
        person := person - 'notes' - 'source_message_id' - 'updated_at' - 'updates';
        if kept<>'[]' then
          person := person || jsonb_strip_nulls(jsonb_build_object('notes',kept#>>'{0,text}',
            'source_message_id',kept#>>'{0,source_message_id}','updated_at',kept#>>'{0,at}'))
            || jsonb_build_object('updates',kept);
        end if;
        if person->>'voice_relation_turn_id'=p_turn::text then
          person := person - 'relation' - 'voice_relation_turn_id';
        end if;
      end if;
    end if;
    result := result || jsonb_build_array(person);
  end loop;
  return result;
end $$;

create or replace function public.delete_voice_memory(p_user uuid, p_companion uuid, p_entry text)
returns boolean
language plpgsql
set search_path = public, pg_temp as $$
declare
  chain text;
  removed text[];
  sid uuid;
  v_fact text;
  peers uuid[];
  origin record;
  v_now timestamptz := clock_timestamp();
begin
  perform 1 from companions where id = p_companion and user_id = p_user for update;
  select lineage, session_id, fact_key into chain, sid, v_fact
    from voice_memory_entries
    where user_id = p_user and companion_id = p_companion and id = p_entry and active;
  if not found then return false; end if;
  peers := public.voice_peer_sessions(p_user, p_companion, sid);
  select array_agg(id) into removed from voice_memory_entries where lineage = chain;

  if v_fact is not null then
    insert into voice_memory_cutoffs(session_id, fact_key, removed_at)
      select peer_sid, v_fact, v_now from unnest(peers) as peer_sid
      on conflict(session_id, fact_key) do update set removed_at = excluded.removed_at;
  end if;

  insert into voice_memory_cutoffs(session_id, fact_key, removed_at)
    select peer_sid, fingerprint, v_now from (
      select distinct peer_sid,
        (e.pointer->>'kind') || case when e.pointer->>'userQuote' = 'true' then ':user:' else ':amara:' end ||
        voice_quote_key(peer_sid, voice_span(
          case when e.pointer->>'userQuote' = 'true' then v.question else v.answer end,
          (e.pointer->>'start')::int, (e.pointer->>'length')::int)) as fingerprint
      from voice_memory_entries e
      join voice_memory_sources v on v.id = e.source
        and v.user_id = p_user and v.companion_id = p_companion and v.session_id = e.session_id
      cross join unnest(peers) as peer_sid
      where e.lineage = chain
    ) fingerprints
    where fingerprint is not null
    on conflict(session_id, fact_key) do update set removed_at = excluded.removed_at;

  for origin in
    select e.source, voice_span(v.question,(e.pointer->>'start')::int,(e.pointer->>'length')::int) as quote
      from voice_memory_entries e join voice_memory_sources v on v.id=e.source
      where e.lineage=chain and e.companion_id=p_companion and e.user_id=p_user
        and e.pointer->>'kind'='shared' and e.pointer->>'userQuote'='true'
  loop
    update user_profiles set profile=jsonb_set(profile,'{important_people}',
      prune_voice_people(profile->'important_people',origin.source,origin.quote))
      where companion_id=p_companion and profile->'important_people' @>
        jsonb_build_array(jsonb_build_object('updates',jsonb_build_array(jsonb_build_object('voice_turn_id',origin.source))));
  end loop;
  delete from voice_memory_entries where lineage = chain;
  update voice_memory_focus set focus = jsonb_set(
    case when focus#>>'{action,ref}' = any(removed) then focus - 'action' else focus end,
    '{used}', coalesce(focus->'used', '[]'::jsonb) - removed)
    where session_id = any(peers) and (focus->'used' ?| removed or focus#>>'{action,ref}' = any(removed));
  return true;
end $$;

create or replace function public.recall_voice_memory(
  p_user uuid,
  p_companion uuid,
  p_session uuid,
  p_terms text[],
  p_vector vector default null
) returns jsonb
language sql
stable
set search_path = public, extensions, pg_temp as $$
  with peers as materialized (
    select public.voice_peer_sessions(p_user, p_companion, p_session) as ids
  ), pool as materialized (
    select e.id, e.pointer, e.occurred_at, e.fact_key,
      case when p_vector is not null and e.embedding is not null then 1 - (e.embedding <=> p_vector) end as score,
      lower(voice_span(case when e.pointer->>'userQuote' = 'true' then v.question else v.answer end,
         (e.pointer->>'start')::int, (e.pointer->>'length')::int)) as body,
      lower(voice_span(case when e.pointer->>'userTopic' = 'true' then v.question else v.answer end,
         (e.pointer->>'topicStart')::int, (e.pointer->>'topicLength')::int)) as topic
    from voice_memory_entries e
    join voice_memory_sources v on v.id = e.source and v.session_id = e.session_id
      and v.user_id = e.user_id and v.companion_id = e.companion_id
    cross join peers
    where e.user_id = p_user and e.companion_id = p_companion and e.session_id = any(peers.ids) and e.active
      and coalesce((select memory_enabled from user_settings where user_id = p_user), true)
  ), matches as (
    select id, occurred_at, (select sum(case when strpos(topic, w) > 0 then 4 else 1 end * least(length(w), 4))
      from unnest(p_terms[1:96]) w where strpos(body, w) > 0 or strpos(topic, w) > 0) as hits from pool
  ), selected as (
    (select id from pool order by occurred_at desc, id limit 64)
    union (select id from pool where fact_key is not null)
    union (select id from matches where hits > 0 order by hits desc, occurred_at desc, id limit 48)
    union (select id from pool where score >= 0.56 order by score desc, id limit 32)
  )
  select jsonb_build_object(
    'refs', coalesce((select jsonb_agg(pointer || jsonb_strip_nulls(jsonb_build_object('factKey', fact_key, 'score', score))
        order by occurred_at desc, id) from pool join selected using(id)), '[]'::jsonb),
    'focus', coalesce((select jsonb_agg(f.focus order by f.occurred_at desc) from voice_memory_focus f
      join voice_memory_sources v on v.id = f.source where v.user_id = p_user and v.companion_id = p_companion
      and v.session_id = p_session and f.session_id = p_session), '[]'::jsonb))
$$;

-- =====================================================================
-- 3. Post-send turn exclusion & one-click companion memory wipe
-- =====================================================================

-- The legacy exclusion trigger only understands source_message_id.
-- Also cover structured voice updates and consumers outside chat.
create or replace function public.withdraw_voice_derivatives()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  update user_profiles set profile=jsonb_set(profile,'{important_people}',
    prune_voice_people(profile->'important_people',new.id,null))
    where companion_id=new.companion_id and profile->'important_people' @>
      jsonb_build_array(jsonb_build_object('updates',jsonb_build_array(jsonb_build_object('voice_turn_id',new.id))));
  delete from emotion_snapshots where companion_id=new.companion_id and source_message_id=new.user_message_id;
  delete from relationship_evaluations where companion_id=new.companion_id and turn_id=new.id;
  update companions set relationship_state=relationship_state-'last_evaluated_turn_id'
    where id=new.companion_id and relationship_state->>'last_evaluated_turn_id'=new.id::text;
  return new;
end $$;
drop trigger if exists withdraw_voice_derivatives on public.chat_turns;
create trigger withdraw_voice_derivatives after update of excluded on public.chat_turns
  for each row when (new.excluded and not old.excluded) execute function public.withdraw_voice_derivatives();

create or replace function public.exclude_companion_turn(
  p_user uuid,
  p_companion uuid,
  p_turn uuid default null,
  p_message uuid default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp as $$
declare
  t public.chat_turns;
begin
  if p_turn is null and p_message is null then
    return jsonb_build_object('ok', false);
  end if;
  perform 1 from public.companions where id = p_companion and user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  select * into t
    from public.chat_turns
    where user_id = p_user
      and companion_id = p_companion
      and (p_turn is null or id = p_turn)
      and (p_message is null or user_message_id = p_message or assistant_message_id = p_message)
    order by created_at desc
    limit 1
    for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if not t.excluded then
    update public.chat_turns set excluded = true where id = t.id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'turn_id', t.id,
    'user_message_id', t.user_message_id,
    'assistant_message_id', t.assistant_message_id
  );
end $$;

-- Under one lock, either replace the current entry and optionally exclude
-- its source, or roll everything back. A duplicate retry cannot add a note.
create or replace function public.revise_voice_memory(
  p_user uuid,p_companion uuid,p_entry text,p_exclude boolean,p_note jsonb
) returns jsonb language plpgsql set search_path=public,extensions,pg_temp as $$
declare
  target voice_memory_entries;
  pinned boolean := coalesce((p_note->>'is_pinned')::boolean,false);
  saved jsonb;
begin
  perform 1 from companions where id=p_companion and user_id=p_user for update;
  if not found then return '{"ok":false,"reason":"missing"}'; end if;
  select * into target from voice_memory_entries
    where user_id=p_user and companion_id=p_companion and id=p_entry and active for update;
  if not found then return '{"ok":false,"reason":"missing"}'; end if;
  if p_note is not null then
    if target.pointer->>'kind' is distinct from 'shared'
       or coalesce(length(trim(p_note->>'summary')),0) not between 2 and 500 then
      return '{"ok":false,"reason":"invalid"}';
    end if;
    if pinned and (select count(*) from memory_summaries where companion_id=p_companion and is_pinned)>=12 then
      return '{"ok":false,"reason":"pin_limit"}';
    end if;
  end if;
  if not delete_voice_memory(p_user,p_companion,p_entry) then raise exception 'voice entry changed'; end if;
  if p_exclude and (exclude_companion_turn(p_user,p_companion,target.source,null)->>'ok') is distinct from 'true' then
    raise exception 'source exclusion failed';
  end if;
  if p_note is not null then
    insert into memory_summaries(companion_id,memory_key,summary,importance,provenance,revision,effective_at,
      embedding,is_pinned,pinned_at)
      values(p_companion,p_note->>'memory_key',trim(p_note->>'summary'),(p_note->>'importance')::int,
        'user_edit',1,clock_timestamp(),(p_note->>'embedding')::vector,pinned,case when pinned then now() end)
      returning jsonb_build_object('id',id,'companion_id',companion_id,'memory_key',memory_key,'summary',summary,
        'importance',importance,'provenance',provenance,'revision',revision,'is_pinned',is_pinned,'pinned_at',pinned_at,
        'source_session_id',source_session_id,'source_message_id',source_message_id,'created_at',created_at,'updated_at',updated_at)
      into saved;
  end if;
  return jsonb_build_object('ok',true,'excludedTurn',coalesce(p_exclude,false),'memory',saved);
end $$;

create or replace function public.clear_companion_memories(
  p_user uuid,
  p_companion uuid,
  p_exclude_history boolean default false
) returns jsonb
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_voice integer := 0;
  v_notes integer := 0;
begin
  perform 1 from public.companions where id = p_companion and user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  -- Record cutoffs before wiping voice entries so in-flight workers cannot resurrect them.
  insert into public.voice_memory_cutoffs(session_id, fact_key, removed_at)
    select distinct e.session_id, e.fact_key, v_now
      from public.voice_memory_entries e
      where e.user_id = p_user and e.companion_id = p_companion and e.fact_key is not null
    on conflict(session_id, fact_key) do update set removed_at = excluded.removed_at;

  insert into public.voice_memory_cutoffs(session_id, fact_key, removed_at)
    select distinct items.session_id, items.fingerprint, v_now from (
      select e.session_id,
        (e.pointer->>'kind') || case when e.pointer->>'userQuote' = 'true' then ':user:' else ':amara:' end ||
        public.voice_quote_key(e.session_id, public.voice_span(
          case when e.pointer->>'userQuote' = 'true' then v.question else v.answer end,
          (e.pointer->>'start')::int, (e.pointer->>'length')::int)) as fingerprint
      from public.voice_memory_entries e
      join public.voice_memory_sources v on v.id = e.source
        and v.user_id = p_user and v.companion_id = p_companion and v.session_id = e.session_id
      where e.user_id = p_user and e.companion_id = p_companion
    ) items
    where items.fingerprint is not null
    on conflict(session_id, fact_key) do update set removed_at = excluded.removed_at;

  -- A reply still being generated must not enqueue a fresh job after reset.
  update public.chat_turns set memory_paused=true,allow_memory=false
    where companion_id=p_companion and user_id=p_user and assistant_message_id is null
      and not is_ephemeral and not memory_paused;
  update public.chat_turns set allow_memory=false,job_state='done',job_lease=null,next_attempt_at=null
    where companion_id=p_companion and user_id=p_user and job_state in ('pending','running','failed');
  delete from public.voice_memory_jobs where companion_id = p_companion;
  with deleted_voice as (
    delete from public.voice_memory_entries
      where user_id = p_user and companion_id = p_companion
      returning 1
  ) select count(*)::int into v_voice from deleted_voice;
  delete from public.voice_memory_focus f
    using public.chat_sessions s
    where f.session_id = s.id and s.user_id = p_user and s.companion_id = p_companion;

  update public.companions
    set live_state = coalesce(live_state, '{}'::jsonb) - 'amara_v1',
        relationship_stage=case when relationship_state is null then relationship_stage else 5 end,
        relationship_state=null
    where id = p_companion and user_id = p_user;

  delete from public.memory_evidence where companion_id = p_companion;
  delete from public.memory_versions where companion_id = p_companion;
  with deleted_notes as (
    delete from public.memory_summaries
      where companion_id = p_companion
      returning 1
  ) select count(*)::int into v_notes from deleted_notes;
  delete from public.user_profiles where companion_id = p_companion;
  delete from public.chat_session_summaries where companion_id = p_companion;
  delete from public.memory_insights_snapshots where companion_id = p_companion;
  delete from public.emotion_snapshots where companion_id = p_companion;
  delete from public.relationship_evaluations where companion_id = p_companion;
  delete from public.relationship_events where companion_id = p_companion;
  delete from public.interaction_events where companion_id = p_companion;

  if coalesce(p_exclude_history, false) then
    update public.chat_turns
      set excluded = true
      where user_id = p_user and companion_id = p_companion and not excluded;
  end if;

  return jsonb_build_object(
    'ok', true,
    'voice_cleared', v_voice,
    'notes_cleared', v_notes
  );
end $$;

do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
      from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.proname = any(array[
          'begin_companion_turn',
          'voice_peer_sessions',
          'apply_voice_job',
          'commit_voice_job',
          'replace_voice_people',
          'prune_voice_people',
          'withdraw_voice_derivatives',
          'revise_voice_memory',
          'delete_voice_memory',
          'recall_voice_memory',
          'exclude_companion_turn',
          'clear_companion_memories'
        ])
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

grant select on public.amara_schema_versions to service_role;
insert into public.amara_schema_versions(version)
  values('memory_completeness_v9'), ('voice_atomic_writes_v9')
  on conflict do nothing;

commit;
