begin;
do $$ begin
  if to_regprocedure('public.acquire_generation_slot(uuid,uuid,integer,integer,integer)') is null then
    raise exception 'Install the launch baseline before upgrading'; end if; end $$;
-- migrations/trusted_memory.sql
-- Upgrade after launch_security.sql. Existing summaries remain readable.

-- New writes must keep the session in the same account as its companion.
create unique index if not exists companions_id_owner on public.companions(id,user_id);
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.chat_sessions'::regclass and conname='session_companion_owner') then
    alter table public.chat_sessions add constraint session_companion_owner foreign key(companion_id,user_id)
      references public.companions(id,user_id) on delete cascade not valid;
  end if;
end $$;
alter table public.profiles add column if not exists gender text;
alter table public.companions add column if not exists live_state jsonb default '{}';
grant update(gender) on public.profiles to authenticated;

create table if not exists public.chat_turns (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  companion_id uuid not null references public.companions on delete cascade,
  session_id uuid not null references public.chat_sessions on delete cascade,
  user_message_id uuid unique not null references public.chat_messages on delete cascade,
  assistant_message_id uuid unique references public.chat_messages on delete cascade,
  request_lease uuid not null, request_until timestamptz not null,
  locale text not null check(locale in ('en','zh')), created_at timestamptz not null default clock_timestamp(),
  job_state text not null default 'none' check(job_state in ('none','pending','running','done','failed')),
  job_lease uuid, next_attempt_at timestamptz, attempts integer not null default 0,
  allow_memory boolean not null default true,
  excluded boolean not null default false
);
create index if not exists chat_turn_jobs on public.chat_turns(next_attempt_at) where job_state in ('pending','running');
create index if not exists chat_turns_companion on public.chat_turns(companion_id,created_at);
-- memory_summaries contains only current text. Version history never enters recall.
alter table public.memory_summaries add column if not exists memory_key text,
  add column if not exists source_message_id uuid references public.chat_messages(id) on delete set null,
  add column if not exists revision integer not null default 1,
  add column if not exists provenance text not null default 'legacy',
  add column if not exists effective_at timestamptz not null default now();
create unique index if not exists active_fact_key on public.memory_summaries(companion_id,memory_key) where memory_key is not null;
create table if not exists public.memory_versions (
  id bigint generated always as identity primary key,
  companion_id uuid not null references public.companions on delete cascade,
  memory_id uuid not null, memory_key text, revision integer not null, summary text,
  source_message_id uuid references public.chat_messages on delete set null,
  status text not null check(status in ('superseded','deleted')), created_at timestamptz not null default now(),
  unique(memory_id,revision)
);
create table if not exists public.memory_evidence (
  memory_id uuid not null, revision integer not null, message_id uuid not null references public.chat_messages on delete cascade,
  companion_id uuid not null references public.companions on delete cascade, primary key(memory_id,revision,message_id)
);
alter table public.memory_evidence enable row level security;
revoke all on public.memory_evidence from public,anon,authenticated;
grant select,insert,delete on public.memory_evidence to service_role;
create index if not exists memory_versions_deleted_key on public.memory_versions(companion_id,memory_key,created_at) where status='deleted';
alter table public.chat_turns enable row level security;
alter table public.memory_versions enable row level security;
revoke all on public.chat_turns,public.memory_versions from public,anon,authenticated;
grant all on public.chat_turns,public.memory_versions to service_role;
grant usage,select on sequence public.memory_versions_id_seq to service_role;
-- Sources and projections are immutable to browser SDK clients.
revoke insert,update,delete,truncate on public.memory_summaries from public,anon,authenticated;
revoke update,delete,truncate on public.chat_messages from public,anon,authenticated;

create or replace function public.begin_companion_turn(p_id uuid,p_user uuid,p_companion uuid,p_session uuid,p_text text,p_locale text,p_lease uuid)
returns jsonb language plpgsql set search_path=public,extensions,pg_temp as $$
declare t chat_turns; sid uuid := p_session; mid uuid; saved text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  if not exists(select 1 from companions where id=p_companion and user_id=p_user) then return '{"state":"missing"}'; end if;
  select * into t from chat_turns where id=p_id for update;
  if found then
    if t.user_id<>p_user or t.companion_id<>p_companion or (sid is not null and sid<>t.session_id)
      or not exists(select 1 from chat_messages where id=t.user_message_id and content=p_text)
      then return '{"state":"conflict"}'; end if;
    if t.assistant_message_id is not null then
      select content into strict saved from chat_messages where id=t.assistant_message_id;
      return jsonb_build_object('state','complete','session_id',t.session_id,'message_id',t.user_message_id,'reply_id',t.assistant_message_id,'reply',saved);
    end if;
    if t.request_until>now() then return '{"state":"busy"}'; end if;
    update chat_turns set request_lease=p_lease,request_until=now()+interval '90 seconds' where id=p_id;
    return jsonb_build_object('state','claimed','session_id',t.session_id,'message_id',t.user_message_id);
  end if;
  if sid is null then
    insert into chat_sessions(user_id,companion_id,title) values(p_user,p_companion,left(p_text,30)) returning id into sid;
  elsif not exists(select 1 from chat_sessions where id=sid and user_id=p_user and companion_id=p_companion) then
    return '{"state":"missing"}';
  end if;
  insert into chat_messages(session_id,role,content) values(sid,'user',p_text) returning id into mid;
  insert into chat_turns(id,user_id,companion_id,session_id,user_message_id,request_lease,request_until,locale,allow_memory)
    values(p_id,p_user,p_companion,sid,mid,p_lease,now()+interval '90 seconds',p_locale,coalesce((select memory_enabled from user_settings where user_id=p_user),true));
  return jsonb_build_object('state','claimed','session_id',sid,'message_id',mid);
end $$;

create or replace function public.finish_companion_turn(p_id uuid,p_lease uuid,p_reply text)
returns void language plpgsql set search_path=public,extensions,pg_temp as $$
declare t chat_turns; mid uuid;
begin
  select * into strict t from chat_turns where id=p_id and request_lease=p_lease and assistant_message_id is null for update;
  insert into chat_messages(session_id,role,content) values(t.session_id,'assistant',p_reply) returning id into mid;
  update chat_turns set assistant_message_id=mid,job_state=case when t.allow_memory and coalesce((select memory_enabled from user_settings where user_id=t.user_id),true) then 'pending' else 'done' end,
    next_attempt_at=now() where id=p_id;
  update chat_sessions set updated_at=now() where id=t.session_id;
end $$;

create or replace function public.claim_memory_turn(p_id uuid default null)
returns setof public.chat_turns language plpgsql set search_path=public,extensions,pg_temp as $$
begin
  update chat_turns set job_state='failed', job_lease=null where job_state='running' and attempts>=5 and next_attempt_at<=now();
  return query update chat_turns set job_state='running',job_lease=gen_random_uuid(),attempts=attempts+1,next_attempt_at=now()+interval '90 seconds'
  where id=(select t.id from chat_turns t where (p_id is null or t.id=p_id)
    and t.job_state in ('pending','running') and t.next_attempt_at<=now()
    and not exists(select 1 from chat_turns prev where prev.companion_id=t.companion_id and prev.job_state in ('pending','running')
      and (prev.created_at,prev.id)<(t.created_at,t.id))
    order by t.created_at,t.id limit 1 for update skip locked) returning *;
end $$;

drop function if exists public.turn_history(uuid,uuid);
create or replace function public.turn_history(p_turn uuid,p_user uuid)
returns table(role text,content text,created_at timestamptz) language sql stable set search_path=public,extensions,pg_temp as $$
  select m.role,m.content,m.created_at from chat_turns t join chat_messages source on source.id=t.user_message_id
  join chat_messages m on m.session_id=t.session_id and m.created_at<=source.created_at and m.id<>source.id
  where t.id=p_turn and t.user_id=p_user and not exists(select 1 from chat_turns x where x.session_id=t.session_id and x.excluded
    and m.id in (x.user_message_id,x.assistant_message_id))
  order by m.created_at desc,m.id desc limit 30;
$$;
alter table public.relationship_events add column if not exists source_message_id uuid references public.chat_messages on delete set null;
create or replace function public.apply_turn_memory(p_id uuid,p_lease uuid,p_result jsonb)
returns void language plpgsql set search_path=public,extensions,pg_temp as $$
declare t chat_turns; original text; fact jsonb; prior memory_summaries; k text; q text; person jsonb; people jsonb;
  paid boolean; event jsonb; state jsonb;
begin
  select * into strict t from chat_turns where id=p_id and job_lease=p_lease and job_state='running' for update;
  -- Serialize memory edits with writes for this companion, including absent fact keys.
  perform 1 from companions where id=t.companion_id for update;
  if not t.excluded and coalesce((select memory_enabled from user_settings where user_id=t.user_id),true) then
    select m.content into strict original from chat_messages m join chat_sessions s on s.id=m.session_id
      where m.id=t.user_message_id and m.role='user' and s.id=t.session_id and s.companion_id=t.companion_id and s.user_id=t.user_id;
    for fact in select * from jsonb_array_elements(p_result->'facts') loop
      k:=fact->>'key'; q:=trim(fact->>'quote');
      if k is null or k !~ '^[a-z][a-z0-9_.]{0,79}$' or q is null or length(q) not between 2 and 1000 or strpos(original,q)=0 then continue; end if;
      if exists(select 1 from memory_versions where companion_id=t.companion_id and memory_key=md5(k) and status='deleted' and created_at>=t.created_at) then continue; end if;
      select * into prior from memory_summaries where companion_id=t.companion_id and memory_key=k for update;
      if found then
        if prior.summary=q then
          insert into memory_evidence values(prior.id,prior.revision,t.user_message_id,t.companion_id) on conflict do nothing;
          continue;
        end if;
        if prior.effective_at>=t.created_at then continue; end if;
        update chat_turns set excluded=true where companion_id=t.companion_id and (user_message_id=prior.source_message_id or user_message_id in
          (select message_id from memory_evidence where memory_id=prior.id and revision=prior.revision));
        insert into memory_versions(companion_id,memory_id,memory_key,revision,summary,source_message_id,status)
          values(t.companion_id,prior.id,prior.memory_key,prior.revision,prior.summary,prior.source_message_id,'superseded');
        update memory_summaries set summary=q,revision=revision+1,provenance='message',source_message_id=t.user_message_id,
          source_session_id=t.session_id,embedding=(fact->>'embedding')::vector,effective_at=t.created_at where id=prior.id;
      else
        insert into memory_summaries(companion_id,memory_key,summary,source_message_id,source_session_id,provenance,embedding,effective_at)
          values(t.companion_id,k,q,t.user_message_id,t.session_id,'message',(fact->>'embedding')::vector,t.created_at);
      end if;
      insert into memory_evidence(memory_id,revision,message_id,companion_id)
        select id,revision,t.user_message_id,t.companion_id from memory_summaries where companion_id=t.companion_id and memory_key=k on conflict do nothing;
    end loop;
    select coalesce((membership_type<>'free' and membership_expires_at>now()) or
      (manual_membership_type is not null and manual_membership_expires_at>now()),false) into paid from profiles where id=t.user_id;
    for person in select * from jsonb_array_elements(p_result->'people') loop
      if length(trim(person->>'name'))>0 and strpos(original,person->>'name')>0 and strpos(original,person->>'quote')>0 then
        select coalesce(profile->'important_people','[]'::jsonb) into people from user_profiles where companion_id=t.companion_id for update;
        if people is null or jsonb_typeof(people)<>'array' then people:='[]'; end if;
        if (paid or jsonb_array_length(people)=0) and not exists(select 1 from jsonb_array_elements(people) p where p->>'name'=person->>'name' or p=person->'name') then
          insert into user_profiles(companion_id,profile) values(t.companion_id,jsonb_build_object('important_people',people||jsonb_build_array(jsonb_build_object('name',person->>'name','notes',person->>'quote','source_message_id',t.user_message_id))))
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

-- Null replacement means forget. The live projection is changed in the same
-- transaction as its history and source exclusion.
create or replace function public.edit_trusted_memory(p_user uuid,p_memory uuid,p_revision int,p_text text)
returns text language plpgsql set search_path=public,extensions,pg_temp as $$
declare m memory_summaries; cid uuid;
begin
  select s.companion_id into cid from memory_summaries s join companions c on c.id=s.companion_id where s.id=p_memory and c.user_id=p_user;
  if cid is null then return 'missing'; end if;
  perform 1 from companions where id=cid for update;
  select * into m from memory_summaries where id=p_memory for update;
  if not found then return 'missing'; end if;
  if p_revision is not null and p_revision<>m.revision then return 'conflict'; end if;
  if p_text is not null and length(trim(p_text)) not between 1 and 1000 then return 'invalid'; end if;
  insert into memory_versions(companion_id,memory_id,memory_key,revision,summary,source_message_id,status)
    values(cid,m.id,m.memory_key,m.revision,m.summary,m.source_message_id,case when p_text is null then 'deleted' else 'superseded' end);
  update chat_turns set excluded=true where companion_id=cid and user_message_id in
    (select source_message_id from memory_versions where memory_id=m.id union select message_id from memory_evidence where memory_id=m.id);
  if p_text is null then
    update memory_versions set summary=null,memory_key=md5(m.memory_key) where memory_id=m.id;
    delete from memory_summaries where id=m.id;
  else
    update memory_summaries set summary=trim(p_text),revision=revision+1,provenance='user_edit',embedding=null,effective_at=clock_timestamp() where id=m.id;
  end if;
  return 'ok';
end $$;

create or replace function public.edit_profile_fact(p_user uuid,p_companion uuid,p_path text[],p_at timestamptz,p_text text,p_expected jsonb)
returns text language plpgsql set search_path=public,pg_temp as $$
declare rec user_profiles; old_value jsonb; mid uuid:=gen_random_uuid();
begin
  if not ((cardinality(p_path)=2 and p_path[1] in ('basic_info','preferences','key_facts','ongoing_matters')) or p_path=array['personality_notes']) then return 'invalid'; end if;
  perform 1 from companions where id=p_companion and user_id=p_user for update;
  if not found then return 'missing'; end if;
  select * into rec from user_profiles where companion_id=p_companion for update;
  if not found then return 'missing'; end if;
  if p_at is not null and rec.updated_at is distinct from p_at then return 'conflict'; end if;
  old_value:=rec.profile #> p_path;
  if p_expected is not null and p_expected is distinct from old_value then
    if p_path[1] in ('key_facts','ongoing_matters') then
      select array[p_path[1],(min(n)-1)::text] into p_path from jsonb_array_elements(rec.profile->p_path[1]) with ordinality a(v,n) where v=p_expected having count(*)=1;
      if p_path is null then return 'conflict'; end if;
      old_value:=rec.profile #> p_path;
    else return 'conflict'; end if;
  end if;
  if old_value is null then return 'missing'; end if;
  if p_text is not null and length(trim(p_text)) not between 1 and 1000 then return 'invalid'; end if;
  update user_profiles set profile=profile #- p_path where companion_id=p_companion;
  if p_text is not null then
    insert into memory_summaries(id,companion_id,summary,revision,provenance) values(mid,p_companion,trim(p_text),2,'user_edit');
  end if;
  insert into memory_versions(companion_id,memory_id,revision,summary,status) values(p_companion,mid,1,
    case when p_text is null then null else old_value #>> '{}' end,case when p_text is null then 'deleted' else 'superseded' end);
  return 'ok';
end $$;
drop view if exists public.memory_eligible_messages;
create or replace view public.memory_eligible_messages as
select m.* from public.chat_messages m where not exists
  (select 1 from public.chat_turns t where t.session_id=m.session_id and t.excluded and m.id in(t.user_message_id,t.assistant_message_id));
revoke all on public.memory_eligible_messages from public,authenticated,anon;
grant select on public.memory_eligible_messages to service_role;

do $$ declare fn regprocedure;
begin
  for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
    ('begin_companion_turn','finish_companion_turn','claim_memory_turn','turn_history','apply_turn_memory','edit_trusted_memory','edit_profile_fact') loop
    execute format('revoke all on function %s from public, anon, authenticated',fn);
    execute format('grant execute on function %s to service_role',fn);
  end loop;
end $$;
-- A switch to "memory off" also cancels work accepted before the change.
create or replace function public.stop_pending_memory() returns trigger language plpgsql security definer
set search_path=public,pg_temp as $$
begin
  if not new.memory_enabled then
    update chat_turns set allow_memory=false,job_state=case when job_state='none' then 'none' else 'done' end,job_lease=null,next_attempt_at=null
      where user_id=new.user_id and (assistant_message_id is null or job_state in ('pending','running','failed'));
  end if;
  return new;
end $$;
revoke all on function public.stop_pending_memory() from public,anon,authenticated;
drop trigger if exists stop_pending_memory on public.user_settings;
create trigger stop_pending_memory after insert or update of memory_enabled on public.user_settings for each row execute function public.stop_pending_memory();

-- Auxiliary content sourced from an excluded turn must also leave future context.
create or replace function public.exclude_turn_derivatives() returns trigger language plpgsql
set search_path=public,pg_temp as $$
begin
  update companions set live_state='{}' where id=new.companion_id and live_state->>'updated_at'=to_jsonb(new.created_at)#>>'{}';
  update companions set emotion_state='{}' where id=new.companion_id and emotion_state->>'updated_at'=to_jsonb(new.created_at)#>>'{}';
  delete from relationship_events where companion_id=new.companion_id and source_message_id=new.user_message_id;
  update user_profiles u set profile=jsonb_set(profile,'{important_people}',coalesce((
    select jsonb_agg(person order by ord) from jsonb_array_elements(u.profile->'important_people') with ordinality a(person,ord)
    where (person->>'source_message_id') is distinct from new.user_message_id::text
  ),'[]'::jsonb))
  where companion_id=new.companion_id and (profile->'important_people') @> jsonb_build_array(jsonb_build_object('source_message_id',new.user_message_id));
  return new;
end $$;
drop trigger if exists exclude_turn_derivatives on public.chat_turns;
create trigger exclude_turn_derivatives after update of excluded on public.chat_turns for each row
  when (new.excluded and not old.excluded) execute function public.exclude_turn_derivatives();

create table if not exists public.amara_schema_versions(version text primary key, applied_at timestamptz not null default now());
alter table public.amara_schema_versions enable row level security;
revoke all on public.amara_schema_versions from public, anon, authenticated;
insert into public.amara_schema_versions(version) values('trusted_memory_v1') on conflict do nothing;

-- migrations/memory_system_v2.sql
-- Memory System v2:
-- 1) apply_turn_memory stores clean display summary (while still requiring verbatim quote evidence)
--    and persists importance (1..5, default 3 instead of table default 1).
-- 2) match_memory_summaries / match_relationship_events calibrate minimum cosine threshold to 0.48
--    for natural cross-phrasing recall on bge-large-zh-v1.5.
-- Idempotent upgrade after trusted_memory.sql.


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


-- migrations/dream_cognitive_layer.sql
-- Dream Cognitive Layer (Display vs. Cognitive decoupling + 3-tier recall):
-- 1) Stores compact cognitive residue (core_emotion, key_symbols, subconscious_shift)
--    generated alongside the display dream in a single LLM call (~30-50 tokens for chat).
-- 2) Stores engagement timestamp (engaged_at) and symbol_embedding so only user-engaged
--    dreams within the 30-day rolling window can trigger high-precision symbol easter eggs.
-- Idempotent upgrade after dream_phase2.sql.


alter table public.dream_entries
  add column if not exists core_emotion text,
  add column if not exists key_symbols text[] not null default '{}'::text[],
  add column if not exists subconscious_shift text,
  add column if not exists engaged_at timestamptz,
  add column if not exists symbol_embedding vector(1024);

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.dream_entries'::regclass
      and conname = 'dream_entries_core_emotion_length'
  ) then
    alter table public.dream_entries
      add constraint dream_entries_core_emotion_length
      check (core_emotion is null or char_length(core_emotion) <= 120);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.dream_entries'::regclass
      and conname = 'dream_entries_subconscious_shift_length'
  ) then
    alter table public.dream_entries
      add constraint dream_entries_subconscious_shift_length
      check (subconscious_shift is null or char_length(subconscious_shift) <= 240);
  end if;
end $$;

create index if not exists dream_entries_companion_engaged
  on public.dream_entries(companion_id, engaged_at desc)
  where status = 'published' and engaged_at is not null;

insert into public.amara_schema_versions(version)
  values('dream_cognitive_layer_v1')
  on conflict do nothing;


-- migrations/letters_v2.sql
-- Letters v2:
-- 1) Supports anti-mechanical letter kinds: milestone, urgent_care, open_when, time_capsule, reply.
-- 2) Adds emotional_tag, written_setting (companion's independent ambient moment), cognitive_summary
--    (compact 30-50 token awareness for chat), open_when_label, unlock_at (time capsule & slow-mail delay),
--    unsealed_at (wax seal interaction), sequence_number (chronicle numbering), and two-way user_reply.
-- Idempotent upgrade after letters.sql.


alter table public.letters
  add column if not exists letter_kind text not null default 'milestone',
  add column if not exists emotional_tag text,
  add column if not exists written_setting text,
  add column if not exists cognitive_summary text,
  add column if not exists open_when_label text,
  add column if not exists unlock_at timestamptz,
  add column if not exists unsealed_at timestamptz,
  add column if not exists user_reply text,
  add column if not exists user_replied_at timestamptz,
  add column if not exists reply_delay_hours integer,
  add column if not exists parent_letter_id uuid references public.letters(id) on delete set null,
  add column if not exists sequence_number integer;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_kind_check'
  ) then
    alter table public.letters
      add constraint letters_kind_check
      check (letter_kind in ('milestone', 'urgent_care', 'open_when', 'time_capsule', 'reply'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_emotional_tag_length'
  ) then
    alter table public.letters
      add constraint letters_emotional_tag_length
      check (emotional_tag is null or char_length(emotional_tag) <= 60);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_written_setting_length'
  ) then
    alter table public.letters
      add constraint letters_written_setting_length
      check (written_setting is null or char_length(written_setting) <= 180);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_cognitive_summary_length'
  ) then
    alter table public.letters
      add constraint letters_cognitive_summary_length
      check (cognitive_summary is null or char_length(cognitive_summary) <= 240);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_open_when_label_length'
  ) then
    alter table public.letters
      add constraint letters_open_when_label_length
      check (open_when_label is null or char_length(open_when_label) <= 140);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_user_reply_length'
  ) then
    alter table public.letters
      add constraint letters_user_reply_length
      check (user_reply is null or char_length(user_reply) between 1 and 3000);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_reply_delay_hours_check'
  ) then
    alter table public.letters
      add constraint letters_reply_delay_hours_check
      check (reply_delay_hours is null or reply_delay_hours in (0, 6, 24));
  end if;
end $$;

create index if not exists letters_companion_kind_created
  on public.letters(companion_id, letter_kind, created_at desc);

create index if not exists letters_companion_read_recent
  on public.letters(companion_id, read_at desc)
  where status = 'published' and read_at is not null;

-- Keep browser permissions tightly scoped: users may only mark read, unseal, or soft-delete.
-- Letter creation, reply generation, and content remain strictly server-owned via service_role.
grant update (read_at, status, unsealed_at) on table public.letters to authenticated;

insert into public.amara_schema_versions(version)
  values('letters_v2')
  on conflict do nothing;


-- migrations/multidimensional_memory_v1.sql
-- Multidimensional Memory v1 (Premium tier):
-- 1) Core Memory Pinning (is_pinned, pinned_at) on memory_summaries for zero-decay Tier 0 chat injection.
-- 2) Lightweight longitudinal emotion_snapshots for gentle 30-day mood weather & late-night rhythm.
-- 3) Periodic memory_insights_snapshots for Amara's first-person observation journal, soul portrait,
--    shared lexicon, growth comparison ("Then vs Now"), and compact chat prompt_anchor closure.
-- Idempotent upgrade after letters_v2.sql.


alter table public.memory_summaries
  add column if not exists is_pinned boolean not null default false,
  add column if not exists pinned_at timestamptz;

create index if not exists memory_summaries_companion_pinned
  on public.memory_summaries(companion_id, pinned_at desc)
  where is_pinned = true;

create table if not exists public.emotion_snapshots (
  id uuid primary key default gen_random_uuid(),
  companion_id uuid not null references public.companions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  local_date date not null,
  valence double precision not null check (valence between -1 and 1),
  arousal double precision not null check (arousal between 0 and 1),
  weather_code text not null check (weather_code in ('sunny', 'warm_breeze', 'cloudy', 'rain', 'starry_quiet')),
  hour_of_day smallint check (hour_of_day between 0 and 23),
  is_late_night boolean not null default false,
  source_message_id uuid references public.chat_messages(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists emotion_snapshots_companion_date
  on public.emotion_snapshots(companion_id, local_date desc, created_at desc);

create index if not exists emotion_snapshots_user_id
  on public.emotion_snapshots(user_id);

alter table public.emotion_snapshots enable row level security;
revoke all on public.emotion_snapshots from public, anon, authenticated;
grant select on public.emotion_snapshots to authenticated;
grant all on public.emotion_snapshots to service_role;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'emotion_snapshots' and policyname = 'emotion_snapshots_select_own'
  ) then
    create policy emotion_snapshots_select_own
      on public.emotion_snapshots for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;

create table if not exists public.memory_insights_snapshots (
  id uuid primary key default gen_random_uuid(),
  companion_id uuid not null references public.companions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  locale text not null default 'zh' check (locale in ('en', 'zh')),
  period_label text,
  observation_note text not null check (char_length(observation_note) between 10 and 2000),
  soul_portrait jsonb not null default '{}'::jsonb,
  bond_lexicon jsonb not null default '[]'::jsonb,
  mood_insights jsonb not null default '{}'::jsonb,
  growth_arcs jsonb not null default '[]'::jsonb,
  prompt_anchor text,
  comfort_style text check (comfort_style is null or comfort_style in ('empathy_first', 'balanced', 'gentle_clarity')),
  model text,
  prompt_version text not null default 'insights-v2',
  source_memory_count integer not null default 0,
  source_moment_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists memory_insights_snapshots_companion_created
  on public.memory_insights_snapshots(companion_id, created_at desc);

create index if not exists memory_insights_snapshots_user_id
  on public.memory_insights_snapshots(user_id);

alter table public.memory_insights_snapshots enable row level security;
revoke all on public.memory_insights_snapshots from public, anon, authenticated;
grant select on public.memory_insights_snapshots to authenticated;
grant all on public.memory_insights_snapshots to service_role;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'memory_insights_snapshots' and policyname = 'memory_insights_snapshots_select_own'
  ) then
    create policy memory_insights_snapshots_select_own
      on public.memory_insights_snapshots for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;

insert into public.amara_schema_versions(version)
  values('multidimensional_memory_v1')
  on conflict do nothing;


-- migrations/session_compaction.sql
-- Session Compaction v1:
-- Chunked rolling session summary for long single-session conversations (>24 messages).
-- Stabilizes prefix cache for 10+ consecutive turns between compactions while preserving
-- scene objects, emotional arcs, and open threads beyond the 30-message raw window.
-- Automatically invalidated whenever any turn in the session is marked excluded.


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


-- migrations/continuous_thread.sql
-- Continuous companion thread v1.
-- One durable primary session per relationship, relationship-wide reads/history,
-- server-authoritative proactive messages, and atomic relationship compaction.
-- Safe to run repeatedly as part of both fresh and upgrade schema plans.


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


-- migrations/knapp_relationship_v1.sql
-- Knapp 10-stage relationship engine & predictable persona rhythm v1.
-- 1) Adds server-owned `relationship_state` (Knapp 10-stage state machine + damped IOS overlap
--    + cross-session Crash drift signals) and `persona_rhythm` (gentle rhythm calibration that
--    never swaps base persona) to `public.companions`.
-- 2) Keeps internal background updates from reordering the user's active companion via
--    `set_companion_updated_at()`.
-- 3) Adds `public.relationship_evaluations` audit log (service_role only, strict backend-frontend
--    decoupling so raw rubric outputs never leak to the client UI).
-- Idempotent upgrade after continuous_thread.sql.


alter table public.companions
  add column if not exists relationship_state jsonb,
  add column if not exists persona_rhythm jsonb;

-- Ensure browser clients can never mutate server-owned relationship state or persona rhythm.
revoke insert (relationship_state), update (relationship_state) on public.companions from public, anon, authenticated;
revoke insert (persona_rhythm), update (persona_rhythm) on public.companions from public, anon, authenticated;
grant all on public.companions to service_role;

-- Background relationship / rhythm maintenance must not reorder the default active companion.
create or replace function public.set_companion_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if to_jsonb(new) - 'primary_session_id' - 'suggested_openers' - 'relationship_state' - 'persona_rhythm' - 'updated_at' =
     to_jsonb(old) - 'primary_session_id' - 'suggested_openers' - 'relationship_state' - 'persona_rhythm' - 'updated_at' then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end $$;
revoke all on function public.set_companion_updated_at() from public, anon, authenticated;

create table if not exists public.relationship_evaluations (
  id uuid primary key default gen_random_uuid(),
  companion_id uuid not null references public.companions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  turn_id uuid references public.chat_turns(id) on delete set null,
  local_date date not null,
  previous_stage text not null,
  next_stage text not null,
  disclosure_level text check (disclosure_level in ('G', 'M', 'H')),
  rubric jsonb,
  drift_score double precision not null default 0 check (drift_score between 0 and 1),
  surge_detected boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists relationship_evaluations_companion_created
  on public.relationship_evaluations(companion_id, created_at desc);

create index if not exists relationship_evaluations_user_id
  on public.relationship_evaluations(user_id);

alter table public.relationship_evaluations enable row level security;
revoke all on public.relationship_evaluations from public, anon, authenticated;
grant all on public.relationship_evaluations to service_role;

insert into public.amara_schema_versions(version)
  values('knapp_relationship_v1')
  on conflict do nothing;


-- migrations/memory_reliability_v3.sql
-- Memory Reliability v3 & Published Content Immutability:
-- 1) apply_turn_memory supports `supersede_keys` to archive completed/outdated memories
--    into memory_versions without excluding historical chat turns.
-- 2) BEFORE UPDATE triggers freeze title/content/date/identity on published dream_entries
--    and letters so offline content can never silently mutate after publication.
-- Idempotent upgrade after memory_system_v2.sql and knapp_relationship_v1.sql.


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


-- migrations/memory_reliability_v4.sql
-- Memory Reliability v4:
-- Adds companion-scoped FIFO claim RPC `claim_companion_memory_turn(p_companion uuid)`
-- so interactive turns can self-heal and drain any earlier pending/stale turns for the
-- same companion instead of deadlocking behind an un-claimed head-of-line turn.


create or replace function public.claim_companion_memory_turn(p_companion uuid)
returns setof public.chat_turns language plpgsql set search_path=public,extensions,pg_temp as $$
begin
  if p_companion is null then return; end if;
  update chat_turns
    set job_state='failed', job_lease=null
    where companion_id=p_companion
      and job_state='running'
      and attempts>=5
      and next_attempt_at<=now();
  return query update chat_turns
    set job_state='running',
        job_lease=gen_random_uuid(),
        attempts=attempts+1,
        next_attempt_at=now()+interval '90 seconds'
  where id=(
    select t.id
    from chat_turns t
    where t.companion_id=p_companion
      and t.job_state in ('pending','running')
      and t.next_attempt_at<=now()
      and not exists(
        select 1 from chat_turns prev
        where prev.companion_id=t.companion_id
          and prev.job_state in ('pending','running')
          and (prev.created_at,prev.id)<(t.created_at,t.id)
      )
    order by t.created_at,t.id
    limit 1
    for update skip locked
  )
  returning *;
end $$;

revoke all on function public.claim_companion_memory_turn(uuid) from public, anon, authenticated;
grant execute on function public.claim_companion_memory_turn(uuid) to service_role;

insert into public.amara_schema_versions(version) values('memory_reliability_v4') on conflict do nothing;


-- migrations/memory_reliability_v5.sql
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
