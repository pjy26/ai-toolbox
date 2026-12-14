begin;

-- Upgrade apply_turn_memory:
-- 1. Soft-supersede superseded keys (lifecycle_state = 'superseded') instead of hard-deleting them.
-- 2. Backfill non-null timestamp in initial important_people updates array (t.created_at).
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
                        'at', to_char(t.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"'),
                        'source_message_id', t.user_message_id
                      )
                    ),
                    'source_message_id', t.user_message_id,
                    'updated_at', to_char(t.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"')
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

insert into public.amara_schema_versions(version)
  values('memory_reliability_v8')
  on conflict do nothing;

commit;
