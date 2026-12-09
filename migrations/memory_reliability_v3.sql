-- Memory Reliability v3 & Published Content Immutability:
-- 1) apply_turn_memory supports `supersede_keys` to archive completed/outdated memories
--    into memory_versions without excluding historical chat turns.
-- 2) BEFORE UPDATE triggers freeze title/content/date/identity on published dream_entries
--    and letters so offline content can never silently mutate after publication.
-- Idempotent upgrade after memory_system_v2.sql and knapp_relationship_v1.sql.

begin;

create or replace function public.apply_turn_memory(p_id uuid, p_lease uuid, p_result jsonb)
returns void language plpgsql set search_path=public,extensions,pg_temp as $$
declare t chat_turns; original text; fact jsonb; prior memory_summaries; k text; q text; s text; imp smallint;
  sk text; person jsonb; people jsonb; paid boolean; event jsonb; state jsonb;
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
          values(t.companion_id,prior.id,prior.memory_key,prior.revision,prior.summary,prior.source_message_id,'superseded')
          on conflict (memory_id, revision) do nothing;
        update memory_summaries set summary=s,importance=imp,revision=revision+1,provenance='message',source_message_id=t.user_message_id,
          source_session_id=t.session_id,embedding=(fact->>'embedding')::vector,effective_at=t.created_at where id=prior.id;
      else
        insert into memory_summaries(companion_id,memory_key,summary,importance,source_message_id,source_session_id,provenance,embedding,effective_at)
          values(t.companion_id,k,s,imp,t.user_message_id,t.session_id,'message',(fact->>'embedding')::vector,t.created_at);
      end if;
      insert into memory_evidence(memory_id,revision,message_id,companion_id)
        select id,revision,t.user_message_id,t.companion_id from memory_summaries where companion_id=t.companion_id and memory_key=k on conflict do nothing;
    end loop;

    -- Retire outdated/completed memories explicitly marked in supersede_keys without
    -- excluding historical turns (normal lifecycle progression, not user deletion).
    for sk in select value from jsonb_array_elements_text(coalesce(p_result->'supersede_keys','[]'::jsonb)) loop
      if sk is null or sk !~ '^[a-z][a-z0-9_.]{0,79}$' then continue; end if;
      select * into prior from memory_summaries where companion_id=t.companion_id and memory_key=sk for update;
      if found and prior.effective_at < t.created_at then
        insert into memory_versions(companion_id,memory_id,memory_key,revision,summary,source_message_id,status)
          values(t.companion_id,prior.id,prior.memory_key,prior.revision,prior.summary,prior.source_message_id,'superseded')
          on conflict (memory_id, revision) do nothing;
        delete from memory_summaries where id=prior.id;
      end if;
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

-- Freeze published Dream title, content, date, and source citations.
create or replace function public.freeze_published_dream()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.status = 'published' then
    if new.title is distinct from old.title
       or new.content is distinct from old.content
       or new.local_date is distinct from old.local_date
       or new.timezone is distinct from old.timezone
       or new.source_message_ids is distinct from old.source_message_ids then
      raise exception 'Published dream content is immutable';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists dream_entries_freeze_published on public.dream_entries;
create trigger dream_entries_freeze_published
  before update on public.dream_entries
  for each row execute function public.freeze_published_dream();

-- Freeze published Letter title, content, milestone_key, and locale.
create or replace function public.freeze_published_letter()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.status = 'published' then
    if new.title is distinct from old.title
       or new.content is distinct from old.content
       or new.milestone_key is distinct from old.milestone_key
       or new.locale is distinct from old.locale then
      raise exception 'Published letter content is immutable';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists letters_freeze_published on public.letters;
create trigger letters_freeze_published
  before update on public.letters
  for each row execute function public.freeze_published_letter();

insert into public.amara_schema_versions(version) values('memory_reliability_v3') on conflict do nothing;

commit;
