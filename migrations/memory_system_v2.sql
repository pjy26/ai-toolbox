-- Memory System v2:
-- 1) apply_turn_memory stores clean display summary (while still requiring verbatim quote evidence)
--    and persists importance (1..5, default 3 instead of table default 1).
-- 2) match_memory_summaries / match_relationship_events calibrate minimum cosine threshold to 0.48
--    for natural cross-phrasing recall on bge-large-zh-v1.5.
-- Idempotent upgrade after trusted_memory.sql.

begin;

create or replace function public.apply_turn_memory(p_id uuid, p_lease uuid, p_result jsonb)
returns void language plpgsql set search_path=public,extensions,pg_temp as $$
declare t chat_turns; original text; fact jsonb; prior memory_summaries; k text; q text; s text; imp smallint;
  person jsonb; people jsonb; paid boolean; event jsonb; state jsonb;
begin
  select * into strict t from chat_turns where id=p_id and job_lease=p_lease and job_state='running' for update;
  -- Serialize memory edits with writes for this companion, including absent fact keys.
  perform 1 from companions where id=t.companion_id for update;
  if not t.excluded and coalesce((select memory_enabled from user_settings where user_id=t.user_id),true) then
    select m.content into strict original from chat_messages m join chat_sessions s on s.id=m.session_id
      where m.id=t.user_message_id and m.role='user' and s.id=t.session_id and s.companion_id=t.companion_id and s.user_id=t.user_id;
    for fact in select * from jsonb_array_elements(coalesce(p_result->'facts','[]'::jsonb)) loop
      k:=fact->>'key';
      q:=trim(fact->>'quote');
      s:=coalesce(nullif(trim(fact->>'summary'), ''), q);
      imp:=greatest(1, least(5, coalesce(nullif(fact->>'importance','')::int, 3)))::smallint;
      if k is null or k !~ '^[a-z][a-z0-9_.]{0,79}$'
         or q is null or length(q) not between 2 and 1000 or strpos(original,q)=0
         or s is null or length(s) not between 2 and 1000 then continue; end if;
      if exists(select 1 from memory_versions where companion_id=t.companion_id and memory_key=md5(k) and status='deleted' and created_at>=t.created_at) then continue; end if;
      select * into prior from memory_summaries where companion_id=t.companion_id and memory_key=k for update;
      if found then
        if prior.summary=s then
          insert into memory_evidence values(prior.id,prior.revision,t.user_message_id,t.companion_id) on conflict do nothing;
          if imp > prior.importance then
            update memory_summaries set importance=imp where id=prior.id;
          end if;
          continue;
        end if;
        if prior.effective_at>=t.created_at then continue; end if;
        update chat_turns set excluded=true where companion_id=t.companion_id and (user_message_id=prior.source_message_id or user_message_id in
          (select message_id from memory_evidence where memory_id=prior.id and revision=prior.revision));
        insert into memory_versions(companion_id,memory_id,memory_key,revision,summary,source_message_id,status)
          values(t.companion_id,prior.id,prior.memory_key,prior.revision,prior.summary,prior.source_message_id,'superseded');
        update memory_summaries set summary=s,importance=imp,revision=revision+1,provenance='message',source_message_id=t.user_message_id,
          source_session_id=t.session_id,embedding=(fact->>'embedding')::vector,effective_at=t.created_at where id=prior.id;
      else
        insert into memory_summaries(companion_id,memory_key,summary,importance,source_message_id,source_session_id,provenance,embedding,effective_at)
          values(t.companion_id,k,s,imp,t.user_message_id,t.session_id,'message',(fact->>'embedding')::vector,t.created_at);
      end if;
      insert into memory_evidence(memory_id,revision,message_id,companion_id)
        select id,revision,t.user_message_id,t.companion_id from memory_summaries where companion_id=t.companion_id and memory_key=k on conflict do nothing;
    end loop;
    select coalesce((membership_type<>'free' and membership_expires_at>now()) or
      (manual_membership_type is not null and manual_membership_expires_at>now()),false) into paid from profiles where id=t.user_id;
    for person in select * from jsonb_array_elements(coalesce(p_result->'people','[]'::jsonb)) loop
      if length(trim(person->>'name'))>0 and strpos(original,person->>'name')>0 and strpos(original,person->>'quote')>0 then
        select coalesce(profile->'important_people','[]'::jsonb) into people from user_profiles where companion_id=t.companion_id for update;
        if people is null or jsonb_typeof(people)<>'array' then people:='[]'; end if;
        if (paid or jsonb_array_length(people)=0) and not exists(select 1 from jsonb_array_elements(people) p where p->>'name'=person->>'name' or p=person->'name') then
          insert into user_profiles(companion_id,profile) values(t.companion_id,jsonb_build_object('important_people',people||jsonb_build_array(jsonb_build_object('name',person->>'name','notes',coalesce(nullif(trim(person->>'summary'),''), person->>'quote'),'source_message_id',t.user_message_id))))
            on conflict(companion_id) do update set profile=coalesce(user_profiles.profile,'{}')||excluded.profile;
        end if;
      end if;
    end loop;
    event:=p_result->'event';
    if paid and length(event->>'description') between 3 and 1000 and length(event->>'quote')>1 and strpos(original,event->>'quote')>0
       and not exists(select 1 from relationship_events where companion_id=t.companion_id and description=event->>'description') then
      insert into relationship_events(companion_id,description,event_type,source_message_id,embedding) values(t.companion_id,event->>'description',event->>'type',t.user_message_id,(event->>'embedding')::vector);
    end if;
    state:=p_result->'emotion';
    if jsonb_typeof(state)='object' then
      update companions set emotion_state=state||jsonb_build_object('updated_at',t.created_at) where id=t.companion_id
        and coalesce((emotion_state->>'updated_at')::timestamptz,'-infinity')<=t.created_at;
    end if;
    if jsonb_typeof(p_result->'scene')='object' then
      update companions set live_state=(p_result->'scene')||jsonb_build_object('updated_at',t.created_at) where id=t.companion_id
        and coalesce((live_state->>'updated_at')::timestamptz,'-infinity')<=t.created_at;
    end if;
  end if;
  update chat_turns set job_state='done',job_lease=null,next_attempt_at=null where id=t.id;
end $$;

revoke all on function public.apply_turn_memory(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_turn_memory(uuid, uuid, jsonb) to service_role;

create or replace function public.match_memory_summaries(
  p_companion_id uuid,
  p_query_embedding vector(1024) default null,
  p_limit int default 6,
  p_w_importance float default 0.3,
  p_w_cosine float default 0.5,
  p_w_recency float default 0.2,
  p_half_life_days float default 30
)
returns table (id uuid, summary text, importance smallint, updated_at timestamptz, score float)
language sql stable set search_path = public, extensions, pg_temp as $$
  select
    m.id,
    m.summary,
    m.importance,
    m.updated_at,
    p_w_importance * (m.importance::float / 5.0)
    + p_w_cosine * (1 - (m.embedding <=> p_query_embedding))
    + p_w_recency * power(0.5, extract(epoch from (now() - m.updated_at)) / 86400.0 / p_half_life_days)
    as score
  from public.memory_summaries m
  where m.companion_id = p_companion_id
    and p_query_embedding is not null
    and m.embedding is not null
    and 1 - (m.embedding <=> p_query_embedding) >= 0.48
  order by score desc
  limit p_limit;
$$;

create or replace function public.match_relationship_events(
  p_companion_id uuid,
  p_query_embedding vector(1024) default null,
  p_limit int default 3,
  p_w_importance float default 0.3,
  p_w_cosine float default 0.5,
  p_w_recency float default 0.2,
  p_half_life_days float default 30
)
returns table (id uuid, description text, event_type text, importance smallint, occurred_at timestamptz, score float)
language sql stable set search_path = public, extensions, pg_temp as $$
  select
    e.id,
    e.description,
    e.event_type,
    e.importance,
    e.occurred_at,
    p_w_importance * (e.importance::float / 5.0)
    + p_w_cosine * (1 - (e.embedding <=> p_query_embedding))
    + p_w_recency * power(0.5, extract(epoch from (now() - e.occurred_at)) / 86400.0 / p_half_life_days)
    as score
  from public.relationship_events e
  where e.companion_id = p_companion_id
    and p_query_embedding is not null
    and e.embedding is not null
    and 1 - (e.embedding <=> p_query_embedding) >= 0.48
  order by score desc
  limit p_limit;
$$;

insert into public.amara_schema_versions(version) values('memory_system_v2') on conflict do nothing;

commit;
