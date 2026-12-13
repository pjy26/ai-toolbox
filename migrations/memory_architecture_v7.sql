-- Memory Architecture v7:
-- 1) Explicit 4-layer lifecycle & tiering on public.memory_summaries:
--    - memory_tier: 'episodic' (Layer 2 transient) | 'semantic' (Layer 3 durable)
--    - lifecycle_state: 'active' | 'expired' | 'superseded' | 'pruned'
--    - last_recalled_at, recall_count, last_consolidated_at for Layer 4 metabolism
-- 2) Filters match_memory_summaries_v2 to active rows only.
-- Idempotent upgrade after safety_memory_v6.sql.

begin;

alter table public.memory_summaries
  add column if not exists memory_tier text not null default 'semantic'
    check (memory_tier in ('episodic', 'semantic'));

alter table public.memory_summaries
  add column if not exists lifecycle_state text not null default 'active'
    check (lifecycle_state in ('active', 'expired', 'superseded', 'pruned'));

alter table public.memory_summaries
  add column if not exists last_recalled_at timestamptz;

alter table public.memory_summaries
  add column if not exists recall_count integer not null default 0;

alter table public.memory_summaries
  add column if not exists last_consolidated_at timestamptz;

create index if not exists memory_summaries_companion_lifecycle_idx
  on public.memory_summaries(companion_id, lifecycle_state, effective_at desc);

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
    and coalesce(m.lifecycle_state, 'active') = 'active'
    and p_query_embedding is not null
    and m.embedding is not null
    and 1 - (m.embedding <=> p_query_embedding) >= 0.42
  order by score desc
  limit p_limit;
$$;

revoke all on function public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float) from public, anon;
grant execute on function public.match_memory_summaries_v2(uuid, vector, int, float, float, float, float) to authenticated, service_role;

-- Extend selective updated_at preservation for Layer-2/3/4 metadata columns
create or replace function public.set_memory_summary_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if to_jsonb(new) - 'is_pinned' - 'pinned_at' - 'importance' - 'embedding' - 'memory_tier' - 'last_recalled_at' - 'recall_count' - 'last_consolidated_at' - 'updated_at' =
     to_jsonb(old) - 'is_pinned' - 'pinned_at' - 'importance' - 'embedding' - 'memory_tier' - 'last_recalled_at' - 'recall_count' - 'last_consolidated_at' - 'updated_at' then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end $$;
revoke all on function public.set_memory_summary_updated_at() from public, anon, authenticated;

-- Reactivate lifecycle_state when apply_turn_memory touches or supersedes an existing key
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
          if coalesce(prior.lifecycle_state, 'active') <> 'active' then
            update public.memory_summaries
              set lifecycle_state = 'active',
                  effective_at = greatest(coalesce(prior.effective_at, '-infinity'::timestamptz), t.created_at)
              where id = prior.id;
          end if;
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
              valid_until = v_until,
              lifecycle_state = 'active'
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

-- Reactivate lifecycle_state when user edits an existing memory summary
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
    delete from public.chat_session_summaries where companion_id = cid;
    update public.memory_versions set summary = null, memory_key = md5(m.memory_key) where memory_id = m.id;
    delete from public.memory_summaries where id = m.id;
  else
    update public.memory_summaries
      set summary = trim(p_text),
          revision = revision + 1,
          provenance = 'user_edit',
          embedding = null,
          effective_at = clock_timestamp(),
          lifecycle_state = 'active'
      where id = m.id;
  end if;
  return 'ok';
end $$;

revoke all on function public.edit_trusted_memory(uuid, uuid, int, text) from public, anon, authenticated;
grant execute on function public.edit_trusted_memory(uuid, uuid, int, text) to service_role;

insert into public.amara_schema_versions(version)
  values('memory_architecture_v7')
  on conflict do nothing;

commit;
