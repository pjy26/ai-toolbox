-- Continuous companion thread v1.
-- One durable primary session per relationship, relationship-wide reads/history,
-- server-authoritative proactive messages, and atomic relationship compaction.
-- Safe to run repeatedly as part of both fresh and upgrade schema plans.

begin;

alter table public.companions
  add column if not exists primary_session_id uuid references public.chat_sessions(id) on delete set null,
  add column if not exists suggested_openers jsonb;

-- Internal session/cache maintenance must not reorder the default active companion.
create or replace function public.set_companion_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if to_jsonb(new) - 'primary_session_id' - 'suggested_openers' - 'updated_at' =
     to_jsonb(old) - 'primary_session_id' - 'suggested_openers' - 'updated_at' then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end $$;
drop trigger if exists companions_set_updated_at on public.companions;
create trigger companions_set_updated_at
  before update on public.companions
  for each row execute function public.set_companion_updated_at();
revoke all on function public.set_companion_updated_at() from public, anon, authenticated;

create index if not exists chat_sessions_relationship_updated
  on public.chat_sessions(companion_id, user_id, updated_at desc, id desc);
create index if not exists chat_messages_session_created_id
  on public.chat_messages(session_id, created_at desc, id desc);

-- RLS controls row ownership, not which columns a browser may mutate. Remove
-- legacy table/column write grants, then restore only fields used by profile
-- creation, manage/settings, persona matching, and chat stage updates.
revoke insert, update on public.companions from public, anon, authenticated;
do $$
declare col record;
begin
  for col in
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'companions'
  loop
    execute format('revoke insert (%I), update (%I) on public.companions from public, anon, authenticated', col.column_name, col.column_name);
  end loop;
end $$;
grant insert (
  user_id, relationship_type, gender, profile_key, companion_name,
  user_nickname, persona, relationship_stage, last_active_at
) on public.companions to authenticated;
grant update (
  companion_name, user_nickname, persona, persona_locked_at,
  relationship_stage, last_active_at, stage_date, stage_day_count
) on public.companions to authenticated;
grant all on public.companions to service_role;

create or replace function public.ensure_primary_session(
  p_user uuid,
  p_companion uuid
) returns uuid
language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  v_primary uuid;
  v_session uuid;
begin
  -- Serializes first-use and tab races for this relationship.
  select c.primary_session_id into v_primary
    from public.companions c
    where c.id = p_companion and c.user_id = p_user
    for update;
  if not found then return null; end if;

  -- Never trust a pointer merely because it names an existing session.
  if v_primary is not null and exists (
    select 1 from public.chat_sessions s
    where s.id = v_primary and s.companion_id = p_companion and s.user_id = p_user
  ) then
    return v_primary;
  end if;

  -- Prefer the most recently updated historical session that actually has
  -- content, even if a newer empty session exists.
  select s.id into v_session
    from public.chat_sessions s
    where s.companion_id = p_companion and s.user_id = p_user
      and exists (select 1 from public.chat_messages m where m.session_id = s.id)
    order by s.updated_at desc, s.created_at desc, s.id desc
    limit 1;

  -- Reuse an empty historical session rather than creating duplicates. Only a
  -- relationship with no session row at all needs a new session.
  if v_session is null then
    select s.id into v_session
      from public.chat_sessions s
      where s.companion_id = p_companion and s.user_id = p_user
      order by s.updated_at desc, s.created_at desc, s.id desc
      limit 1;
  end if;

  if v_session is null then
    insert into public.chat_sessions(user_id, companion_id, title)
      values (p_user, p_companion, '新对话')
      returning id into v_session;
  end if;

  update public.companions
    set primary_session_id = v_session
    where id = p_companion and user_id = p_user
      and primary_session_id is distinct from v_session;
  return v_session;
end $$;

create or replace function public.companion_thread_page(
  p_user uuid,
  p_companion uuid,
  p_before timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  role text,
  content text,
  created_at timestamptz,
  is_proactive boolean
)
language sql stable security definer
set search_path = public, extensions, pg_temp as $$
  select
    m.id,
    m.role,
    m.content,
    m.created_at,
    (m.role = 'assistant' and not exists (
      select 1 from public.chat_turns t where t.assistant_message_id = m.id
    )) as is_proactive
  from public.chat_messages m
  join public.chat_sessions s on s.id = m.session_id
  where s.user_id = p_user and s.companion_id = p_companion
    and (
      (p_before is null and p_before_id is null)
      or (p_before is not null and p_before_id is not null
        and (m.created_at, m.id) < (p_before, p_before_id))
    )
  order by m.created_at desc, m.id desc
  -- Routes request one look-ahead row to distinguish an exact final page.
  limit least(greatest(coalesce(p_limit, 30), 0), 101);
$$;

create or replace function public.companion_proactive_state(
  p_user uuid,
  p_companion uuid
) returns jsonb
language plpgsql stable security definer
set search_path = public, extensions, pg_temp as $$
declare
  v_last record;
  v_has_messages boolean;
  v_last_proactive_at timestamptz;
begin
  select
    m.role,
    m.created_at,
    (m.role = 'assistant' and not exists (
      select 1 from public.chat_turns t where t.assistant_message_id = m.id
    )) as is_proactive
  into v_last
  from public.chat_messages m
  join public.chat_sessions s on s.id = m.session_id
  where s.user_id = p_user and s.companion_id = p_companion
  order by m.created_at desc, m.id desc
  limit 1;
  v_has_messages := found;

  if not v_has_messages then
    return jsonb_build_object(
      'has_messages', false,
      'last_message', null,
      'last_proactive_at', null
    );
  end if;

  select max(m.created_at) into v_last_proactive_at
    from public.chat_messages m
    join public.chat_sessions s on s.id = m.session_id
    where s.user_id = p_user and s.companion_id = p_companion
      and m.role = 'assistant'
      and not exists (select 1 from public.chat_turns t where t.assistant_message_id = m.id);

  return jsonb_build_object(
    'has_messages', true,
    'last_message', jsonb_build_object(
      'role', v_last.role,
      'created_at', v_last.created_at,
      'is_proactive', v_last.is_proactive
    ),
    'last_proactive_at', v_last_proactive_at
  );
end $$;

create or replace function public.append_companion_greeting(
  p_user uuid,
  p_companion uuid,
  p_session uuid,
  p_text text,
  p_timezone text,
  p_dream_due boolean
) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_zone text := coalesce(nullif(p_timezone, ''), 'UTC');
  v_last record;
  v_has_messages boolean;
  v_last_proactive_at timestamptz;
  v_message_id uuid;
  v_created_at timestamptz;
begin
  if p_text is null or char_length(trim(p_text)) = 0 then
    raise exception 'Greeting text must not be empty';
  end if;

  -- Every decision and the insert happen under this same relationship lock.
  perform 1 from public.companions c
    where c.id = p_companion and c.user_id = p_user
    for update;
  if not found then return jsonb_build_object('state', 'not_due'); end if;

  if not exists (
    select 1 from public.chat_sessions s
    where s.id = p_session and s.user_id = p_user and s.companion_id = p_companion
  ) then
    raise exception 'Session does not belong to this companion';
  end if;

  select
    m.role,
    m.created_at,
    (m.role = 'assistant' and not exists (
      select 1 from public.chat_turns t where t.assistant_message_id = m.id
    )) as is_proactive
  into v_last
  from public.chat_messages m
  join public.chat_sessions s on s.id = m.session_id
  where s.user_id = p_user and s.companion_id = p_companion
  order by m.created_at desc, m.id desc
  limit 1;
  v_has_messages := found;

  -- Ordered rule 1: the first meeting may always open.
  if not v_has_messages then
    null;
  else
    select max(m.created_at) into v_last_proactive_at
      from public.chat_messages m
      join public.chat_sessions s on s.id = m.session_id
      where s.user_id = p_user and s.companion_id = p_companion
        and m.role = 'assistant'
        and not exists (select 1 from public.chat_turns t where t.assistant_message_id = m.id);

    -- Ordered rule 2: at most one proactive message per local calendar day.
    if v_last_proactive_at is not null and v_last_proactive_at <= v_now
      and (v_last_proactive_at at time zone v_zone)::date = (v_now at time zone v_zone)::date then
      return jsonb_build_object('state', 'not_due');
    end if;

    -- Ordered rule 3: an unanswered proactive message blocks everything else
    -- for 72 hours, including a Dream invitation.
    if v_last.role = 'assistant' and v_last.is_proactive then
      if v_now - v_last.created_at < interval '72 hours' then
        return jsonb_build_object('state', 'not_due');
      end if;
    -- Ordered rule 4: a due Dream may open after the daily/unanswered checks.
    elsif coalesce(p_dream_due, false) then
      null;
    -- Ordered rule 5: otherwise require both a new local day and six hours.
    elsif not (
      v_last.created_at <= v_now
      and v_now - v_last.created_at >= interval '6 hours'
      and (v_last.created_at at time zone v_zone)::date < (v_now at time zone v_zone)::date
    ) then
      return jsonb_build_object('state', 'not_due');
    end if;
  end if;

  insert into public.chat_messages(session_id, role, content)
    values (p_session, 'assistant', trim(p_text))
    returning id, created_at into v_message_id, v_created_at;
  update public.chat_sessions set updated_at = v_now where id = p_session;

  return jsonb_build_object(
    'state', 'inserted',
    'message_id', v_message_id,
    'created_at', v_created_at
  );
end $$;

-- Preserve the original retry/conflict semantics. A null session now resolves
-- to the durable primary session only for a genuinely new turn.
create or replace function public.begin_companion_turn(
  p_id uuid,
  p_user uuid,
  p_companion uuid,
  p_session uuid,
  p_text text,
  p_locale text,
  p_lease uuid
) returns jsonb
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  t public.chat_turns;
  sid uuid := p_session;
  mid uuid;
  saved text;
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
      set request_lease = p_lease, request_until = now() + interval '90 seconds'
      where id = p_id;
    return jsonb_build_object('state', 'claimed', 'session_id', t.session_id, 'message_id', t.user_message_id);
  end if;

  -- This also serializes user turns with the final proactive greeting check.
  perform 1 from public.companions c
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
    request_lease, request_until, locale, allow_memory
  ) values (
    p_id, p_user, p_companion, sid, mid, p_lease,
    now() + interval '90 seconds', p_locale,
    coalesce((select memory_enabled from public.user_settings where user_id = p_user), true)
  );
  return jsonb_build_object('state', 'claimed', 'session_id', sid, 'message_id', mid);
end $$;

-- The extra id is required for deterministic composite-cursor filtering. A
-- return-type change requires an explicit drop during upgrades.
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
      where x.companion_id = t.companion_id and x.excluded
        and m.id in (x.user_message_id, x.assistant_message_id)
    )
  order by m.created_at desc, m.id desc
  limit 30;
$$;

create or replace view public.memory_eligible_messages as
select m.*, s.companion_id, s.user_id
from public.chat_messages m
join public.chat_sessions s on s.id = m.session_id
where not exists (
  select 1 from public.chat_turns t
  where t.session_id = m.session_id and t.excluded
    and m.id in (t.user_message_id, t.assistant_message_id)
);
revoke all on public.memory_eligible_messages from public, authenticated, anon;
grant select on public.memory_eligible_messages to service_role;

-- Upgrade the old per-session summaries to one row per relationship. Legacy
-- summaries are session-bound and cannot be safely attributed to the merged
-- timeline, so clear them only on the first installation of this migration.
do $$
begin
  if not exists (
    select 1 from public.amara_schema_versions where version = 'continuous_thread_v1'
  ) then
    delete from public.chat_session_summaries;
  end if;
end $$;
alter table public.chat_session_summaries
  add column if not exists user_id uuid references auth.users(id) on delete cascade;
update public.chat_session_summaries summary
  set user_id = c.user_id
  from public.companions c
  where c.id = summary.companion_id and summary.user_id is null;
delete from public.chat_session_summaries where user_id is null;
alter table public.chat_session_summaries alter column user_id set not null;
create unique index if not exists chat_session_summaries_companion_unique
  on public.chat_session_summaries(companion_id);
create index if not exists chat_session_summaries_relationship_idx
  on public.chat_session_summaries(companion_id, user_id);

-- Excluding any historical turn invalidates the relationship summary, even if
-- that turn lived in a non-primary session. Taking the same companion lock as
-- the CAS writer closes the exclusion/compaction race.
create or replace function public.clear_session_summary_on_exclude()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  perform 1 from public.companions where id = new.companion_id for update;
  delete from public.chat_session_summaries
    where companion_id = new.companion_id and user_id = new.user_id;
  return new;
end $$;
revoke all on function public.clear_session_summary_on_exclude() from public, anon, authenticated;

create or replace function public.commit_session_compaction(
  p_user uuid,
  p_companion uuid,
  p_session uuid,
  p_previous_at timestamptz,
  p_previous_id uuid,
  p_summary text,
  p_anchor_at timestamptz,
  p_anchor_id uuid,
  p_summarized_count integer,
  p_message_ids uuid[]
) returns text
language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  v_existing public.chat_session_summaries;
begin
  if p_summary is null or char_length(trim(p_summary)) not between 1 and 1200
    or p_anchor_at is null or p_anchor_id is null
    or p_summarized_count is null or p_summarized_count < 1
    or p_message_ids is null or cardinality(p_message_ids) = 0
    or not (p_anchor_id = any(p_message_ids)) then
    return 'invalid';
  end if;

  perform 1 from public.companions c
    where c.id = p_companion and c.user_id = p_user
    for update;
  if not found then return 'invalid'; end if;
  if not exists (
    select 1 from public.chat_sessions s
    where s.id = p_session and s.companion_id = p_companion and s.user_id = p_user
  ) then
    return 'invalid';
  end if;

  -- Re-read source eligibility under the companion lock. This rejects stale
  -- chunks, cross-relationship IDs, duplicate IDs, and newly excluded turns.
  if (select count(distinct message_id) from unnest(p_message_ids) as input(message_id))
    <> cardinality(p_message_ids) then
    return 'invalid';
  end if;
  if exists (
    select 1
    from unnest(p_message_ids) as input(message_id)
    left join public.chat_messages m on m.id = input.message_id
    left join public.chat_sessions s on s.id = m.session_id
    where m.id is null or s.id is null
      or s.companion_id <> p_companion or s.user_id <> p_user
      or m.role not in ('user', 'assistant')
      or (m.created_at, m.id) > (p_anchor_at, p_anchor_id)
      or exists (
        select 1 from public.chat_turns t
        where t.companion_id = p_companion and t.excluded
          and m.id in (t.user_message_id, t.assistant_message_id)
      )
  ) or not exists (
    select 1 from public.chat_messages m
    join public.chat_sessions s on s.id = m.session_id
    where m.id = p_anchor_id and m.created_at = p_anchor_at
      and s.companion_id = p_companion and s.user_id = p_user
  ) then
    return 'invalid';
  end if;

  select * into v_existing from public.chat_session_summaries
    where companion_id = p_companion and user_id = p_user
    for update;

  if p_previous_at is null then
    if found then return 'conflict'; end if;
    insert into public.chat_session_summaries(
      session_id, companion_id, user_id, rolling_summary,
      summary_through_at, summary_through_id, summarized_count, updated_at
    ) values (
      p_session, p_companion, p_user, trim(p_summary),
      p_anchor_at, p_anchor_id, p_summarized_count, clock_timestamp()
    );
    return 'compacted';
  end if;

  if not found
    or v_existing.summary_through_at is distinct from p_previous_at
    or v_existing.summary_through_id is distinct from p_previous_id then
    return 'conflict';
  end if;

  update public.chat_session_summaries
    set session_id = p_session,
      rolling_summary = trim(p_summary),
      summary_through_at = p_anchor_at,
      summary_through_id = p_anchor_id,
      summarized_count = p_summarized_count,
      updated_at = clock_timestamp()
    where companion_id = p_companion and user_id = p_user;
  return 'compacted';
end $$;

-- No new RPC is browser-callable by default. The server routes use the admin
-- client; the trigger helper remains non-executable as well.
do $$
declare fn regprocedure;
begin
  for fn in select oid::regprocedure from pg_proc
    where pronamespace = 'public'::regnamespace and proname in (
      'ensure_primary_session', 'companion_thread_page', 'companion_proactive_state',
      'append_companion_greeting', 'begin_companion_turn', 'turn_history',
      'commit_session_compaction'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

insert into public.amara_schema_versions(version)
  values ('continuous_thread_v1')
  on conflict do nothing;

commit;
