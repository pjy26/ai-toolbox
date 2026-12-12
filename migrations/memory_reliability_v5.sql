-- Memory Reliability v5:
-- Comprehensive reliability, concurrency, temporal, and cross-page consistency upgrade:
-- 1) R1/R2/R3: Shorten request_until lease to 35s (aligned to maxDuration=30 + margin);
--    separate foreground/background generation guard buckets (`acquire_scoped_generation_slot`);
--    avoid burning `attempts` on lease-expiry reclaims (track `reclaims` separately and log a
--    `memory_extract_failed` product_event when SQL marks a turn failed); allow skipping
--    rate-limited companions in `claim_memory_turn`.
-- 2) R4/R10: Snapshot `prev_active_at` and resolved `timezone` onto `chat_turns` inside
--    `begin_companion_turn` before `companions.last_active_at` is mutated.
-- 3) R5: Separate fact lifecycle superseding & user typo edits from explicit forgetting:
--    neither `apply_turn_memory` same-key updates nor `edit_trusted_memory` non-null edits
--    exclude historical turns. When a turn IS excluded on explicit deletion, `exclude_turn_derivatives`
--    prunes only matching per-update entries inside `important_people` (keeping remaining history).
--    Also enforce consistent lock ordering (companions -> chat_turns) in `apply_turn_memory`.
-- 4) R8/R11: Add structured `event_date` and `valid_until` to `memory_summaries`; make
--    `memory_summaries_set_updated_at` and `user_profiles_set_updated_at` selective so pinning,
--    importance bumps, embedding backfills, and people merges never corrupt fact timestamps;
--    return `is_pinned`, `effective_at`, `event_date`, `valid_until` from `match_memory_summaries`
--    and score recency by `effective_at`.
-- 5) R9: Add server-owned `companions.last_rest_cue_at` (excluded from `set_companion_updated_at`).
-- 6) R11/R12: Add SQL-aggregated `companion_chronicles_stats` (no 600/160 row cap) and
--    paid-only SQL scanners `list_nightly_dream_candidates` / `list_letter_auto_candidates`.
-- Idempotent upgrade after memory_reliability_v4.sql.

begin;

-- =====================================================================
-- 1. Schema extensions (R1, R4, R8, R9, R10)
-- =====================================================================

alter table public.chat_turns
  add column if not exists prev_active_at timestamptz,
  add column if not exists timezone text,
  add column if not exists reclaims integer not null default 0;

alter table public.memory_summaries
  add column if not exists event_date date,
  add column if not exists valid_until timestamptz;

alter table public.companions
  add column if not exists last_rest_cue_at timestamptz;

revoke insert (last_rest_cue_at), update (last_rest_cue_at) on public.companions from public, anon, authenticated;
grant all on public.companions to service_role;

-- Keep background/internal maintenance fields from reordering active companions.
create or replace function public.set_companion_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if to_jsonb(new) - 'primary_session_id' - 'suggested_openers' - 'relationship_state' - 'persona_rhythm' - 'last_rest_cue_at' - 'updated_at' =
     to_jsonb(old) - 'primary_session_id' - 'suggested_openers' - 'relationship_state' - 'persona_rhythm' - 'last_rest_cue_at' - 'updated_at' then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end $$;
revoke all on function public.set_companion_updated_at() from public, anon, authenticated;

-- R8: Selective updated_at trigger for memory_summaries so pinning, importance bumps,
-- and async embedding backfills never falsify display dates or "Remembered today".
create or replace function public.set_memory_summary_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if to_jsonb(new) - 'is_pinned' - 'pinned_at' - 'importance' - 'embedding' - 'updated_at' =
     to_jsonb(old) - 'is_pinned' - 'pinned_at' - 'importance' - 'embedding' - 'updated_at' then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end $$;
revoke all on function public.set_memory_summary_updated_at() from public, anon, authenticated;
drop trigger if exists memory_summaries_set_updated_at on public.memory_summaries;
create trigger memory_summaries_set_updated_at
  before update on public.memory_summaries
  for each row execute function public.set_memory_summary_updated_at();

-- R11: Selective updated_at trigger for user_profiles so merging important_people
-- never resets the timestamps of unrelated legacy profile facts to "today".
create or replace function public.set_user_profile_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if (coalesce(new.profile, '{}'::jsonb) - 'important_people') =
     (coalesce(old.profile, '{}'::jsonb) - 'important_people') then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end $$;
revoke all on function public.set_user_profile_updated_at() from public, anon, authenticated;
drop trigger if exists user_profiles_set_updated_at on public.user_profiles;
create trigger user_profiles_set_updated_at
  before update on public.user_profiles
  for each row execute function public.set_user_profile_updated_at();

-- =====================================================================
-- 2. Scoped rate-limit RPCs (R2, R3): separate interactive vs background buckets
-- =====================================================================

create or replace function public.acquire_scoped_generation_slot(
  p_user_id uuid,
  p_token uuid,
  p_scope text default 'interactive',
  p_user_limit integer default 36,
  p_global_limit integer default 240,
  p_concurrency integer default 5,
  p_lease_seconds integer default 35
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t timestamptz := clock_timestamp();
  minute_start timestamptz := date_trunc('minute', t);
  norm_scope text := case when p_scope = 'background' then 'background' else 'interactive' end;
  user_bucket text := case when norm_scope = 'background' then 'bg:user:' || p_user_id::text else 'user:' || p_user_id::text end;
  global_bucket text := case when norm_scope = 'background' then 'bg:global' else 'global' end;
  lease_secs integer := greatest(10, least(120, coalesce(p_lease_seconds, 35)));
  u public.generation_guards%rowtype;
  g public.generation_guards%rowtype;
  live_leases jsonb;
begin
  if p_user_id is null or p_token is null or p_user_limit is null or p_global_limit is null
    or p_concurrency is null or p_user_limit < 1 or p_global_limit < 1 or p_concurrency < 1 then
    raise exception 'Invalid generation guard parameters';
  end if;
  insert into public.generation_guards(bucket) values (user_bucket), (global_bucket)
    on conflict do nothing;
  -- Always lock user bucket before global bucket to prevent deadlocks.
  select * into u from public.generation_guards where bucket = user_bucket for update;
  select * into g from public.generation_guards where bucket = global_bucket for update;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into live_leases
    from jsonb_each(u.leases) where (value #>> '{}')::timestamptz > t;
  if u.window_start <> minute_start then u.used := 0; end if;
  if g.window_start <> minute_start then g.used := 0; end if;
  if u.used >= p_user_limit or g.used >= p_global_limit
    or (select count(*) from jsonb_object_keys(live_leases)) >= p_concurrency then
    return jsonb_build_object('allowed', false, 'retryAfter', 60, 'scope', norm_scope);
  end if;
  update public.generation_guards
    set window_start = minute_start, used = u.used + 1,
      leases = live_leases || jsonb_build_object(p_token::text, t + make_interval(secs => lease_secs))
    where bucket = user_bucket;
  update public.generation_guards
    set window_start = minute_start, used = g.used + 1
    where bucket = global_bucket;
  return jsonb_build_object('allowed', true, 'retryAfter', 0, 'scope', norm_scope);
end $$;

create or replace function public.release_scoped_generation_slot(
  p_user_id uuid,
  p_token uuid,
  p_scope text default 'interactive'
) returns void
language sql security definer set search_path = '' as $$
  update public.generation_guards
    set leases = leases - p_token::text
    where bucket = case when p_scope = 'background' then 'bg:user:' || p_user_id::text else 'user:' || p_user_id::text end;
$$;

revoke all on function public.acquire_scoped_generation_slot(uuid, uuid, text, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.acquire_scoped_generation_slot(uuid, uuid, text, integer, integer, integer, integer) to service_role;
revoke all on function public.release_scoped_generation_slot(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.release_scoped_generation_slot(uuid, uuid, text) to service_role;

-- =====================================================================
-- 3. begin_companion_turn (R3, R4, R10): 35s lease + prev_active_at & timezone snapshot
-- =====================================================================

drop function if exists public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid);
drop function if exists public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text);

create or replace function public.begin_companion_turn(
  p_id uuid,
  p_user uuid,
  p_companion uuid,
  p_session uuid,
  p_text text,
  p_locale text,
  p_lease uuid,
  p_timezone text default null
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
    request_lease, request_until, locale, allow_memory,
    prev_active_at, timezone
  ) values (
    p_id, p_user, p_companion, sid, mid, p_lease,
    now() + interval '35 seconds', p_locale,
    coalesce((select memory_enabled from public.user_settings where user_id = p_user), true),
    v_prev_active_at,
    coalesce(v_tz, (select nullif(timezone, '') from public.user_settings where user_id = p_user), 'UTC')
  );
  return jsonb_build_object('state', 'claimed', 'session_id', sid, 'message_id', mid);
end $$;

revoke all on function public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.begin_companion_turn(uuid, uuid, uuid, uuid, text, text, uuid, text) to service_role;

-- =====================================================================
-- 4. Claim RPCs (R1, R2): lease expiry does NOT burn attempts; logs failure event;
--    supports skipping rate-limited companions
-- =====================================================================

drop function if exists public.claim_memory_turn(uuid);
drop function if exists public.claim_memory_turn(uuid, uuid[]);

create or replace function public.claim_memory_turn(
  p_id uuid default null,
  p_exclude_companions uuid[] default null
) returns setof public.chat_turns
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  v_failed record;
begin
  -- Only fail turns that genuinely exhausted error attempts (>=5) or hit poison-pill reclaim cap (>=20).
  for v_failed in
    update public.chat_turns
      set job_state = 'failed', job_lease = null
      where job_state = 'running'
        and (attempts >= 5 or reclaims >= 20)
        and next_attempt_at <= now()
      returning id, user_id, companion_id, locale, attempts, reclaims
  loop
    insert into public.product_events(user_id, companion_id, event_name, locale, metadata)
      values (
        v_failed.user_id,
        v_failed.companion_id,
        'memory_extract_failed',
        v_failed.locale,
        jsonb_build_object(
          'reason', case when v_failed.reclaims >= 20 then 'reclaim_limit_exceeded' else 'attempt_limit_exceeded' end,
          'turn_id', v_failed.id,
          'attempts', v_failed.attempts,
          'reclaims', v_failed.reclaims
        )
      );
  end loop;

  return query update public.chat_turns
    set job_state = 'running',
        job_lease = gen_random_uuid(),
        reclaims = case when job_state = 'running' then reclaims + 1 else reclaims end,
        next_attempt_at = now() + interval '45 seconds'
  where id = (
    select t.id
    from public.chat_turns t
    where (p_id is null or t.id = p_id)
      and (p_exclude_companions is null or not (t.companion_id = any(p_exclude_companions)))
      and t.job_state in ('pending', 'running')
      and t.next_attempt_at <= now()
      and not exists (
        select 1 from public.chat_turns prev
        where prev.companion_id = t.companion_id
          and prev.job_state in ('pending', 'running')
          and (prev.created_at, prev.id) < (t.created_at, t.id)
      )
    order by t.created_at, t.id
    limit 1
    for update skip locked
  )
  returning *;
end $$;

create or replace function public.claim_companion_memory_turn(p_companion uuid)
returns setof public.chat_turns
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  v_failed record;
begin
  if p_companion is null then return; end if;
  for v_failed in
    update public.chat_turns
      set job_state = 'failed', job_lease = null
      where companion_id = p_companion
        and job_state = 'running'
        and (attempts >= 5 or reclaims >= 20)
        and next_attempt_at <= now()
      returning id, user_id, companion_id, locale, attempts, reclaims
  loop
    insert into public.product_events(user_id, companion_id, event_name, locale, metadata)
      values (
        v_failed.user_id,
        v_failed.companion_id,
        'memory_extract_failed',
        v_failed.locale,
        jsonb_build_object(
          'reason', case when v_failed.reclaims >= 20 then 'reclaim_limit_exceeded' else 'attempt_limit_exceeded' end,
          'turn_id', v_failed.id,
          'attempts', v_failed.attempts,
          'reclaims', v_failed.reclaims
        )
      );
  end loop;

  return query update public.chat_turns
    set job_state = 'running',
        job_lease = gen_random_uuid(),
        reclaims = case when job_state = 'running' then reclaims + 1 else reclaims end,
        next_attempt_at = now() + interval '45 seconds'
  where id = (
    select t.id
    from public.chat_turns t
    where t.companion_id = p_companion
      and t.job_state in ('pending', 'running')
      and t.next_attempt_at <= now()
      and not exists (
        select 1 from public.chat_turns prev
        where prev.companion_id = t.companion_id
          and prev.job_state in ('pending', 'running')
          and (prev.created_at, prev.id) < (t.created_at, t.id)
      )
    order by t.created_at, t.id
    limit 1
    for update skip locked
  )
  returning *;
end $$;

revoke all on function public.claim_memory_turn(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.claim_memory_turn(uuid, uuid[]) to service_role;
revoke all on function public.claim_companion_memory_turn(uuid) from public, anon, authenticated;
grant execute on function public.claim_companion_memory_turn(uuid) to service_role;

-- =====================================================================
-- 5. R5 & R8: apply_turn_memory, edit_trusted_memory, exclude_turn_derivatives
-- =====================================================================

create or replace function public.apply_turn_memory(p_id uuid, p_lease uuid, p_result jsonb)
returns void
language plpgsql
set search_path = public, extensions, pg_temp as $$
declare
  v_companion_id uuid;
  t public.chat_turns;
  original text;
  fact jsonb;
  prior public.memory_summaries;
  k text;
  q text;
  s text;
  imp smallint;
  ev_date date;
  v_until timestamptz;
  sk text;
  person jsonb;
  people jsonb;
  paid boolean;
  event jsonb;
  state jsonb;
begin
  -- Consistent lock order: always lock companions BEFORE chat_turns.
  select companion_id into strict v_companion_id
    from public.chat_turns
    where id = p_id and job_lease = p_lease and job_state = 'running';
  perform 1 from public.companions where id = v_companion_id for update;
  select * into strict t
    from public.chat_turns
    where id = p_id and job_lease = p_lease and job_state = 'running'
    for update;

  if not t.excluded and coalesce((select memory_enabled from public.user_settings where user_id = t.user_id), true) then
    select m.content into strict original
      from public.chat_messages m
      join public.chat_sessions s on s.id = m.session_id
      where m.id = t.user_message_id and m.role = 'user'
        and s.id = t.session_id and s.companion_id = t.companion_id and s.user_id = t.user_id;

    for fact in select * from jsonb_array_elements(coalesce(p_result->'facts', '[]'::jsonb)) loop
      k := fact->>'key';
      q := trim(fact->>'quote');
      s := coalesce(nullif(trim(fact->>'summary'), ''), q);
      imp := greatest(1, least(5, coalesce(nullif(fact->>'importance', '')::int, 3)))::smallint;
      ev_date := case
        when (fact->>'event_date') ~ '^\d{4}-\d{2}-\d{2}$' then (fact->>'event_date')::date
        else null
      end;
      v_until := case
        when nullif(trim(coalesce(fact->>'valid_until', '')), '') is not null then (fact->>'valid_until')::timestamptz
        else null
      end;

      if k is null or k !~ '^[a-z][a-z0-9_.]{0,79}$'
         or q is null or length(q) not between 2 and 1000 or strpos(original, q) = 0
         or s is null or length(s) not between 2 and 1000 then
        continue;
      end if;
      if exists (
        select 1 from public.memory_versions
        where companion_id = t.companion_id and memory_key = md5(k)
          and status = 'deleted' and created_at >= t.created_at
      ) then
        continue;
      end if;

      select * into prior
        from public.memory_summaries
        where companion_id = t.companion_id and memory_key = k
        for update;
      if found then
        if prior.summary = s then
          insert into public.memory_evidence values(prior.id, prior.revision, t.user_message_id, t.companion_id)
            on conflict do nothing;
          if imp > prior.importance then
            update public.memory_summaries set importance = imp where id = prior.id;
          end if;
          if (ev_date is not null and prior.event_date is distinct from ev_date)
             or (v_until is not null and prior.valid_until is distinct from v_until) then
            update public.memory_summaries
              set event_date = coalesce(ev_date, prior.event_date),
                  valid_until = coalesce(v_until, prior.valid_until)
              where id = prior.id;
          end if;
          continue;
        end if;
        if prior.effective_at >= t.created_at then continue; end if;

        -- R5: Lifecycle update/correction archives old revision into memory_versions
        -- WITHOUT excluding the historical chat turn (preserving Moments, People, and summary).
        insert into public.memory_versions(companion_id, memory_id, memory_key, revision, summary, source_message_id, status)
          values(t.companion_id, prior.id, prior.memory_key, prior.revision, prior.summary, prior.source_message_id, 'superseded')
          on conflict (memory_id, revision) do nothing;
        update public.memory_summaries
          set summary = s,
              importance = imp,
              revision = revision + 1,
              provenance = 'message',
              source_message_id = t.user_message_id,
              source_session_id = t.session_id,
              embedding = (fact->>'embedding')::vector,
              effective_at = t.created_at,
              event_date = ev_date,
              valid_until = v_until
          where id = prior.id;
      else
        insert into public.memory_summaries(
          companion_id, memory_key, summary, importance, source_message_id, source_session_id,
          provenance, embedding, effective_at, event_date, valid_until
        ) values (
          t.companion_id, k, s, imp, t.user_message_id, t.session_id,
          'message', (fact->>'embedding')::vector, t.created_at, ev_date, v_until
        );
      end if;
      insert into public.memory_evidence(memory_id, revision, message_id, companion_id)
        select id, revision, t.user_message_id, t.companion_id
        from public.memory_summaries
        where companion_id = t.companion_id and memory_key = k
        on conflict do nothing;
    end loop;

    for sk in select value from jsonb_array_elements_text(coalesce(p_result->'supersede_keys', '[]'::jsonb)) loop
      if sk is null or sk !~ '^[a-z][a-z0-9_.]{0,79}$' then continue; end if;
      select * into prior from public.memory_summaries where companion_id = t.companion_id and memory_key = sk for update;
      if found and prior.effective_at < t.created_at then
        insert into public.memory_versions(companion_id, memory_id, memory_key, revision, summary, source_message_id, status)
          values(t.companion_id, prior.id, prior.memory_key, prior.revision, prior.summary, prior.source_message_id, 'superseded')
          on conflict (memory_id, revision) do nothing;
        delete from public.memory_summaries where id = prior.id;
      end if;
    end loop;

    select coalesce((membership_type <> 'free' and membership_expires_at > now()) or
      (manual_membership_type is not null and manual_membership_expires_at > now()), false)
      into paid from public.profiles where id = t.user_id;

    for person in select * from jsonb_array_elements(coalesce(p_result->'people', '[]'::jsonb)) loop
      if length(trim(person->>'name')) > 0 and strpos(original, person->>'name') > 0 and strpos(original, person->>'quote') > 0 then
        select coalesce(profile->'important_people', '[]'::jsonb) into people
          from public.user_profiles where companion_id = t.companion_id for update;
        if people is null or jsonb_typeof(people) <> 'array' then people := '[]'; end if;
        if (paid or jsonb_array_length(people) = 0)
           and not exists (select 1 from jsonb_array_elements(people) p where p->>'name' = person->>'name' or p = person->'name') then
          insert into public.user_profiles(companion_id, profile)
            values (
              t.companion_id,
              jsonb_build_object(
                'important_people',
                people || jsonb_build_array(
                  jsonb_build_object(
                    'name', person->>'name',
                    'notes', coalesce(nullif(trim(person->>'summary'), ''), person->>'quote'),
                    'updates', jsonb_build_array(
                      jsonb_build_object(
                        'text', coalesce(nullif(trim(person->>'summary'), ''), person->>'quote'),
                        'at', t.created_at,
                        'source_message_id', t.user_message_id
                      )
                    ),
                    'source_message_id', t.user_message_id,
                    'updated_at', t.created_at
                  )
                )
              )
            )
            on conflict(companion_id) do update
              set profile = coalesce(public.user_profiles.profile, '{}'::jsonb) || excluded.profile;
        end if;
      end if;
    end loop;

    event := p_result->'event';
    if paid and length(event->>'description') between 3 and 1000 and length(event->>'quote') > 1 and strpos(original, event->>'quote') > 0
       and not exists (select 1 from public.relationship_events where companion_id = t.companion_id and description = event->>'description') then
      insert into public.relationship_events(companion_id, description, event_type, source_message_id, embedding)
        values (t.companion_id, event->>'description', event->>'type', t.user_message_id, (event->>'embedding')::vector);
    end if;

    state := p_result->'emotion';
    if jsonb_typeof(state) = 'object' then
      update public.companions
        set emotion_state = state || jsonb_build_object('updated_at', t.created_at)
        where id = t.companion_id
          and coalesce((emotion_state->>'updated_at')::timestamptz, '-infinity') <= t.created_at;
    end if;
    if jsonb_typeof(p_result->'scene') = 'object' then
      update public.companions
        set live_state = (p_result->'scene') || jsonb_build_object('updated_at', t.created_at)
        where id = t.companion_id
          and coalesce((live_state->>'updated_at')::timestamptz, '-infinity') <= t.created_at;
    end if;
  end if;
  update public.chat_turns set job_state = 'done', job_lease = null, next_attempt_at = null where id = t.id;
end $$;

revoke all on function public.apply_turn_memory(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_turn_memory(uuid, uuid, jsonb) to service_role;

-- R5: User typo edit (p_text IS NOT NULL) supersedes without excluding source turns.
-- Only explicit deletion / forgetting (p_text IS NULL) excludes source turns.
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

-- R5: Per-update people pruning when an explicit deletion excludes a turn.
-- Keeps the person and all other historical updates whenever non-excluded updates remain.
create or replace function public.exclude_turn_derivatives()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_msg_id text := new.user_message_id::text;
begin
  update public.companions set live_state = '{}'
    where id = new.companion_id and live_state->>'updated_at' = to_jsonb(new.created_at)#>>'{}';
  update public.companions set emotion_state = '{}'
    where id = new.companion_id and emotion_state->>'updated_at' = to_jsonb(new.created_at)#>>'{}';
  delete from public.relationship_events
    where companion_id = new.companion_id and source_message_id = new.user_message_id;

  update public.user_profiles u
    set profile = jsonb_set(
      u.profile,
      '{important_people}',
      coalesce((
        select jsonb_agg(pruned.entry order by pruned.ord)
        from (
          select
            a.ord,
            case
              when jsonb_typeof(a.person) = 'object' and jsonb_typeof(a.person->'updates') = 'array' then
                (
                  select
                    case
                      when count(*) = 0 then null::jsonb
                      else
                        (a.person - 'source_message_id' - 'notes' - 'updates')
                        || jsonb_build_object(
                          'updates', jsonb_agg(u_item order by u_ord),
                          'notes', (array_agg(u_item->>'text' order by u_ord))[1]
                        )
                        || case
                             when (array_agg(u_item->>'source_message_id' order by u_ord))[1] is not null
                             then jsonb_build_object('source_message_id', (array_agg(u_item->>'source_message_id' order by u_ord))[1])
                             else '{}'::jsonb
                           end
                    end
                  from jsonb_array_elements(a.person->'updates') with ordinality as u_el(u_item, u_ord)
                  where (u_item->>'source_message_id') is distinct from v_msg_id
                )
              when jsonb_typeof(a.person) = 'object' and (a.person->>'source_message_id') = v_msg_id then
                null::jsonb
              else
                a.person
            end as entry
          from jsonb_array_elements(u.profile->'important_people') with ordinality as a(person, ord)
        ) pruned
        where pruned.entry is not null
      ), '[]'::jsonb)
    )
    where u.companion_id = new.companion_id
      and jsonb_typeof(u.profile->'important_people') = 'array'
      and exists (
        select 1
        from jsonb_array_elements(u.profile->'important_people') p
        where (p->>'source_message_id') = v_msg_id
           or (
             jsonb_typeof(p->'updates') = 'array'
             and exists (
               select 1 from jsonb_array_elements(p->'updates') u_item
               where (u_item->>'source_message_id') = v_msg_id
             )
           )
      );
  return new;
end $$;

-- =====================================================================
-- 6. R8 & R11: match_memory_summaries_v2 returns is_pinned, effective_at, event_date, valid_until
--    (keeps legacy match_memory_summaries return type untouched for idempotent upgrade replays)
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
    and 1 - (m.embedding <=> p_query_embedding) >= 0.48
  order by score desc
  limit p_limit;
$$;

revoke all on function public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float) from public, anon;
grant execute on function public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float) to authenticated, service_role;

-- =====================================================================
-- 7. R11: SQL-aggregated Chronicles stats (no 600 / 160 row truncation)
-- =====================================================================

create or replace function public.companion_chronicles_stats(
  p_user uuid,
  p_companion uuid,
  p_timezone text,
  p_since timestamptz,
  p_since_date date
) returns jsonb
language plpgsql stable security definer
set search_path = public, extensions, pg_temp as $$
declare
  v_tz text := coalesce(nullif(trim(p_timezone), ''), 'UTC');
  v_daily jsonb;
  v_hourly jsonb;
  v_emotions jsonb;
begin
  if not exists (select 1 from public.companions where id = p_companion and user_id = p_user) then
    return jsonb_build_object('daily_counts', '[]'::jsonb, 'hourly_counts', '[]'::jsonb, 'daily_emotions', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('date', d.local_date, 'count', d.cnt) order by d.local_date), '[]'::jsonb)
    into v_daily
    from (
      select to_char((m.created_at at time zone v_tz)::date, 'YYYY-MM-DD') as local_date, count(*)::int as cnt
      from public.chat_messages m
      join public.chat_sessions s on s.id = m.session_id
      where s.companion_id = p_companion
        and s.user_id = p_user
        and m.role = 'user'
        and m.created_at >= p_since
      group by 1
    ) d;

  select coalesce(jsonb_agg(jsonb_build_object('hour', h.hr, 'count', h.cnt) order by h.hr), '[]'::jsonb)
    into v_hourly
    from (
      select extract(hour from (m.created_at at time zone v_tz))::int as hr, count(*)::int as cnt
      from public.chat_messages m
      join public.chat_sessions s on s.id = m.session_id
      where s.companion_id = p_companion
        and s.user_id = p_user
        and m.role = 'user'
        and m.created_at >= p_since
      group by 1
    ) h;

  select coalesce(jsonb_agg(jsonb_build_object(
    'local_date', to_char(e.local_date, 'YYYY-MM-DD'),
    'valence', e.avg_valence,
    'arousal', e.avg_arousal,
    'is_late_night', e.any_late_night,
    'sample_count', e.cnt
  ) order by e.local_date), '[]'::jsonb)
    into v_emotions
    from (
      select
        local_date,
        avg(valence)::double precision as avg_valence,
        avg(arousal)::double precision as avg_arousal,
        bool_or(is_late_night) as any_late_night,
        count(*)::int as cnt
      from public.emotion_snapshots
      where companion_id = p_companion
        and user_id = p_user
        and local_date >= p_since_date
      group by local_date
    ) e;

  return jsonb_build_object(
    'daily_counts', v_daily,
    'hourly_counts', v_hourly,
    'daily_emotions', v_emotions
  );
end $$;

revoke all on function public.companion_chronicles_stats(uuid, uuid, text, timestamptz, date) from public, anon, authenticated;
grant execute on function public.companion_chronicles_stats(uuid, uuid, text, timestamptz, date) to service_role;

-- =====================================================================
-- 8. R12: Paid-only SQL scanners for Nightly Dreams & Letters
-- =====================================================================

create or replace function public.list_nightly_dream_candidates(
  p_limit integer default 200,
  p_offset integer default 0
) returns table (
  id uuid,
  user_id uuid,
  relationship_type text,
  gender text,
  companion_name text,
  user_nickname text,
  persona text,
  relationship_stage integer,
  relationship_state jsonb,
  emotion_state jsonb,
  locale text,
  timezone text,
  dream_enabled boolean,
  memory_enabled boolean
)
language sql stable security definer
set search_path = public, pg_temp as $$
  select
    c.id,
    c.user_id,
    c.relationship_type,
    c.gender,
    c.companion_name,
    c.user_nickname,
    c.persona,
    c.relationship_stage,
    c.relationship_state,
    c.emotion_state,
    coalesce(us.locale, 'en') as locale,
    coalesce(us.timezone, 'UTC') as timezone,
    coalesce(us.dream_enabled, true) as dream_enabled,
    coalesce(us.memory_enabled, true) as memory_enabled
  from public.companions c
  join public.profiles p on p.id = c.user_id
  left join public.user_settings us on us.user_id = c.user_id
  where (
      (p.membership_type <> 'free' and p.membership_expires_at > now())
      or (p.manual_membership_type is not null and p.manual_membership_expires_at > now())
    )
    and coalesce(us.dream_enabled, true) = true
  order by c.last_active_at desc nulls last, c.id asc
  limit least(greatest(coalesce(p_limit, 200), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.list_letter_auto_candidates(
  p_limit integer default 200,
  p_offset integer default 0
) returns table (
  id uuid,
  user_id uuid,
  relationship_stage integer,
  relationship_state jsonb,
  emotion_state jsonb,
  last_active_at timestamptz,
  created_at timestamptz
)
language sql stable security definer
set search_path = public, pg_temp as $$
  select
    c.id,
    c.user_id,
    c.relationship_stage,
    c.relationship_state,
    c.emotion_state,
    c.last_active_at,
    c.created_at
  from public.companions c
  join public.profiles p on p.id = c.user_id
  left join public.user_settings us on us.user_id = c.user_id
  where (
      (p.membership_type <> 'free' and p.membership_expires_at > now())
      or (p.manual_membership_type is not null and p.manual_membership_expires_at > now())
    )
    and coalesce(us.proactive_enabled, true) = true
  order by c.last_active_at desc nulls last, c.id asc
  limit least(greatest(coalesce(p_limit, 200), 1), 500)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.list_nightly_dream_candidates(integer, integer) from public, anon, authenticated;
grant execute on function public.list_nightly_dream_candidates(integer, integer) to service_role;
revoke all on function public.list_letter_auto_candidates(integer, integer) from public, anon, authenticated;
grant execute on function public.list_letter_auto_candidates(integer, integer) to service_role;

insert into public.amara_schema_versions(version)
  values ('memory_reliability_v5')
  on conflict do nothing;

commit;
