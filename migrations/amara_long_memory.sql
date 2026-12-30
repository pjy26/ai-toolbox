begin;
set local search_path=public,extensions,pg_temp;

-- The version is a capability marker, independent of the legacy scene writer.
alter table public.companions add column if not exists voice_memory_version smallint not null default 2;
revoke insert(voice_memory_version), update(voice_memory_version) on public.companions from public,anon,authenticated;

create table if not exists public.voice_memory_entries (
  id text primary key, lineage text not null,
  source uuid not null references public.chat_turns(id) on delete cascade,
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  companion_id uuid not null, user_id uuid not null,
  foreign key(companion_id,user_id) references public.companions(id,user_id) on delete cascade,
  occurred_at timestamptz not null, active boolean not null,
  pointer jsonb not null, fact_key text, embedding vector(1024),
  check (pointer->>'id'=id and pointer->>'source'=source::text and pointer->>'session'=session_id::text)
);
create unique index if not exists voice_current on public.voice_memory_entries(lineage) where active;
create unique index if not exists voice_fact on public.voice_memory_entries(session_id,fact_key)
  where active and fact_key is not null;
create index if not exists voice_recent on public.voice_memory_entries(companion_id,session_id,occurred_at desc) where active;
create index if not exists voice_source on public.voice_memory_entries(source);
create index if not exists voice_versions on public.voice_memory_entries(lineage,occurred_at desc);

-- A pre-deletion job can extract the same quote as a new fact with no prior.
-- Store the cutoff with a field name or a session-scoped fingerprint, never
-- the quote, message ID or embedding. Later turns can explicitly reintroduce it.
create or replace function public.voice_quote_key(sid uuid, body text)
returns text language sql immutable strict set search_path=pg_catalog,pg_temp as $$
  select 'quote:'||encode(sha256(convert_to(sid::text||':'||
    lower(regexp_replace(body,'[[:space:]，。！？,.!?、；;「」“”]+','','g')), 'UTF8')),'hex')
$$;
create table if not exists public.voice_memory_cutoffs (
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  fact_key text not null, removed_at timestamptz not null, primary key(session_id,fact_key)
);
alter table public.voice_memory_cutoffs enable row level security;
revoke all on public.voice_memory_cutoffs from public,anon,authenticated;
grant all on public.voice_memory_cutoffs to service_role;

create table if not exists public.voice_memory_focus (
  source uuid primary key references public.chat_turns(id) on delete cascade,
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  occurred_at timestamptz not null, focus jsonb not null
);
create index if not exists voice_focus_recent on public.voice_memory_focus(session_id,occurred_at desc);

-- Only offsets, IDs and decision flags. No transcript, model output or private hypotheses.
create table if not exists public.voice_memory_jobs (
  source uuid primary key references public.chat_turns(id) on delete cascade,
  companion_id uuid not null references public.companions(id) on delete cascade,
  context jsonb not null, attempts integer not null default 0,
  due timestamptz default now(), lease uuid, last_error text
);
create index if not exists voice_pending on public.voice_memory_jobs(due) where due is not null;
alter table public.voice_memory_entries enable row level security;
alter table public.voice_memory_focus enable row level security;
alter table public.voice_memory_jobs enable row level security;
revoke all on public.voice_memory_entries,public.voice_memory_focus,public.voice_memory_jobs from public,anon,authenticated;
grant all on public.voice_memory_entries,public.voice_memory_focus,public.voice_memory_jobs to service_role;

create or replace view public.voice_memory_sources as
  select t.id,t.companion_id,t.user_id,t.session_id,t.user_message_id,t.created_at,
         q.content as question,a.content as answer
    from public.chat_turns t
    join public.chat_sessions s on s.id=t.session_id and s.user_id=t.user_id and s.companion_id=t.companion_id
    join public.chat_messages q on q.id=t.user_message_id and q.session_id=t.session_id and q.role='user'
    join public.chat_messages a on a.id=t.assistant_message_id and a.session_id=t.session_id and a.role='assistant'
    where not t.excluded and not t.is_ephemeral and not t.allow_memory;
revoke all on public.voice_memory_sources from public,anon,authenticated;
grant select on public.voice_memory_sources to service_role;

-- Offsets originate in JavaScript. A non-BMP character occupies two UTF-16 units.
create or replace function public.voice_span(body text, pos integer, len integer)
returns text language plpgsql immutable strict set search_path=public,pg_temp as $$
declare i integer; units integer:=0; first_idx integer; ch text;
begin
  if pos<0 or len not between 1 and 180 then return null; end if;
  if body !~ '[^\u0001-\uFFFF]' then
    if pos+len<=char_length(body) then return substr(body,pos+1,len); end if;
    return null;
  end if;
  for i in 1..char_length(body) loop
    if units=pos then first_idx:=i; end if;
    ch:=substr(body,i,1);
    units:=units+case when ascii(ch)>65535 then 2 else 1 end;
    if units>=pos+len then
      if units=pos+len and first_idx is not null then return substr(body,first_idx,i-first_idx+1); end if;
      return null;
    end if;
  end loop;
  return null;
end $$;

-- Only unambiguous, single-valued self descriptions may replace one another
-- without the extractor explicitly linking a prior ID. Never merge interests.
create or replace function public.voice_fact_key(body text)
returns text language sql immutable strict set search_path=public,pg_temp as $$
  with clean as (
    select regexp_replace(
      trim(body),
      '^(?:(?:对了|其实|顺便说一下|顺便一提|嗯|那个|by the way|actually)[，,、\s]+)+',
      '',
      'i'
    ) as text
  )
  select case
    when text ~* '(什么|[？?]|吗|么|[，,。].+|如果|假如|可能|以前|曾经|谁|哪里|哪儿|哪座|maybe|used to)' then null
    when text ~* '^(我叫(?!他|你|她|人|了)|我的名字是|我名叫|my name is )[^，。！？,!?]{1,40}[。.!]?$' then 'name'
    when text ~* '^(以后)?(请)?(叫我|称呼我|call me )[^，。！？,!?]{1,40}[。.!]?$' then 'nickname'
    when text ~* '^((现在|目前)?我(现在|目前|已经)?(住在|搬到|搬去了)|i (now )?live in )[^，。！？,!?]{1,45}[。.!]?$' then 'city'
    when text ~* '^(我的?生日是|my birthday is )[^，。！？,!?]{1,40}[。.!]?$' then 'birthday'
    when text ~* '^(我的?(?:工作|职业)是|i work as )[^，。！？,!?]{1,40}[。.!]?$' then 'occupation'
  end
  from clean
$$;

-- Recheck single-valued statements against the actual message under the
-- write lock. An older extractor may have clipped away a condition or a
-- question mark. Offsets are UTF-16, including the context before the quote.
create or replace function public.voice_asserts_fact(body text, pos integer, q text)
returns boolean language plpgsql immutable strict set search_path=pg_catalog,pg_temp as $$
declare units text; preceding text; following text;
begin
  units:=regexp_replace(body,'[^\u0001-\uFFFF]','  ','g');
  preceding:=regexp_replace(left(units,pos),'^.*[。！？!?；;\n]','','s');
  following:=substr(units,pos+char_length(regexp_replace(q,'[^\u0001-\uFFFF]','  ','g'))+1);
  if q ~ '^(现在|目前)(已经)?(搬到|搬去了|住在)' and
      preceding !~ '(^|[，,[:space:]])我(以前|之前|原来|曾经|过去)?(住在|住|在)[^，,]{1,40}[，,][[:space:]]*$|我$' then
    return false;
  end if;
  if preceding ~* '(如果|假如|假设|万一|要是|倘若|哪怕|就算|除非|假装|以为|并非|不是|没说|[“「"]|(?:^|[[:space:]])(?:if|suppose|imagine|unless|never said)\M)'
      and preceding !~ '^如果你(想知道|问的?是?)(我的?(名字|姓名|住址|工作|职业|生日)|的话)[，,][[:space:]]*$'
      and preceding !~ '(其实|实际上|事实上|但现实中|更正一下)[，,[:space:]]*$' then return false; end if;
  if following ~ '^[^，,。！!；;\n]*[?？]' or following ~ '^[[:space:]]*(的话|吗|么|才怪|才不是|是假的)'
      or following ~* '^[，,。！!；;.[:space:]]*((刚才|刚刚|前面|上面|我刚才)(说的|那句|说的那句)?都?(是|只是|在)?)?(开玩笑|玩笑|骗你的|说错了|假的|逗你|just kidding)' then
    return false;
  end if;
  -- Reject a fragment cut in the middle of a name, city or other value.
  return q ~ '[。！!.,，]$' or following !~ '^[[:alnum:]一-鿿]' or following ~ '^(了|的|呀|啊|呢)([。！!，,[:space:]]|$)';
end $$;

-- Adopt only surviving, eligible v1 references. Never re-extract historical chats.
-- Source and scope are verified by joins, never trusted from the old JSON.
do $$
declare r record; k text; chain text; q text;
begin
  for r in
    select v.*,p from public.companions c
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.live_state#>'{amara_v1,refs}')='array'
      then c.live_state#>'{amara_v1,refs}' else '[]'::jsonb end) p
    join public.voice_memory_sources v on v.id::text=p->>'source' and v.session_id::text=p->>'session'
      and v.user_id=c.user_id and v.companion_id=c.id
    where p->>'kind' in ('shared','view','plan','interest') and length(p->>'id') between 1 and 128
      and p->>'start' ~ '^[0-9]{1,7}$' and p->>'length' ~ '^[0-9]{1,3}$'
      and p->>'topicStart' ~ '^[0-9]{1,7}$' and p->>'topicLength' ~ '^[0-9]{1,2}$'
    order by v.created_at desc,v.id desc
  loop
    q:=public.voice_span(case when r.p->>'userQuote'='true' then r.question else r.answer end,
      (r.p->>'start')::int,(r.p->>'length')::int);
    if q is null then continue; end if;
    k:=case when r.p->>'kind'='shared' and r.p->>'userQuote'='true' then public.voice_fact_key(q) end;
    select lineage into chain from public.voice_memory_entries where session_id=r.session_id and active and fact_key=k;
    insert into public.voice_memory_entries(id,lineage,source,session_id,companion_id,user_id,occurred_at,active,pointer,fact_key)
      values(r.p->>'id',coalesce(chain,r.p->>'id'),r.id,r.session_id,r.companion_id,r.user_id,r.created_at,
        chain is null,r.p||jsonb_build_object('at',r.created_at),k) on conflict do nothing;
  end loop;
  insert into public.voice_memory_focus(source,session_id,occurred_at,focus)
    select v.id,v.session_id,v.created_at,f from public.companions c
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.live_state#>'{amara_v1,focus}')='array'
      then c.live_state#>'{amara_v1,focus}' else '[]'::jsonb end) f
    join public.voice_memory_sources v on v.user_message_id::text=f->>'messageId' and v.session_id::text=f->>'session'
      and v.user_id=c.user_id and v.companion_id=c.id
    on conflict do nothing;
  update public.companions set live_state=live_state-'amara_v1' where live_state ? 'amara_v1';
end $$;

create or replace function public.finish_voice_turn(p_id uuid,p_lease uuid,p_reply text,p_cue text,p_context jsonb)
returns void language plpgsql set search_path=public,extensions,pg_temp as $$
begin
  perform public.finish_companion_turn(p_id,p_lease,p_reply);
  if p_cue is not null then update chat_turns set reply_cue=p_cue where id=p_id; end if;
  if p_context is not null then
    insert into voice_memory_jobs(source,companion_id,context)
      select v.id,v.companion_id,p_context from voice_memory_sources v where v.id=p_id
      and coalesce((select memory_enabled from user_settings where user_id=v.user_id),true);
  end if;
end $$;

create or replace function public.claim_voice_job(p_id uuid default null,p_companion uuid default null)
returns jsonb language plpgsql set search_path=public,extensions,pg_temp as $$
declare j voice_memory_jobs; t chat_turns;
begin
  update voice_memory_jobs set due=null,lease=null,last_error='attempts_exhausted'
    where due<=now() and attempts>=5;
  select * into j from voice_memory_jobs where due<=now() and (p_id is null or source=p_id)
    and (p_companion is null or companion_id=p_companion) order by due,source limit 1 for update skip locked;
  if not found then return null; end if;
  select * into t from chat_turns where id=j.source;
  if not exists(select from voice_memory_sources where id=j.source) or
     not coalesce((select memory_enabled from user_settings where user_id=t.user_id),true) then
    delete from voice_memory_jobs where source=j.source;
    return jsonb_build_object('skipped',true);
  end if;
  update voice_memory_jobs set attempts=attempts+1,lease=gen_random_uuid(),due=now()+interval '60 seconds'
    where source=j.source returning * into j;
  return jsonb_build_object('lease',j.lease,'context',j.context,'userId',t.user_id,'companionId',t.companion_id,
    'sessionId',t.session_id,'turnId',t.id,'messageId',t.user_message_id,
    -- Re-read only the preceding visible pairs, at claim time. Neither
    -- later arrivals nor disabled/safety turns become extraction context.
    'recent',coalesce((select jsonb_agg(jsonb_build_object(
        'question',left(h.question,120),'answer',left(h.answer,120)) order by h.created_at,h.id)
      from (
        select v.question,v.answer,v.created_at,v.id from voice_memory_sources v
        where v.user_id=t.user_id and v.companion_id=t.companion_id and v.session_id=t.session_id
          and v.created_at<t.created_at
          and (not (j.context ? 'recentIds') or (j.context->'recentIds') ? v.user_message_id::text)
          and (exists(select from voice_memory_focus f where f.source=v.id)
            or exists(select from voice_memory_jobs prior_job where prior_job.source=v.id))
        order by v.created_at desc,v.id desc limit 2
      ) h),'[]'::jsonb),
    'unembedded',array(select e.id from voice_memory_entries e
      where e.session_id=t.session_id and e.user_id=t.user_id and e.companion_id=t.companion_id
      and e.active and e.embedding is null order by e.occurred_at,e.id limit 12));
end $$;

create or replace function public.fail_voice_job(p_id uuid,p_lease uuid)
returns void language sql set search_path=public,pg_temp as $$
  update voice_memory_jobs set lease=null,last_error='extraction_or_write_failed',
    due=case when attempts<5 then now()+interval '1 minute'*(1<<(attempts-1)) end
    where source=p_id and lease=p_lease;
$$;

-- Lock the source, job lease and companion before merging. Later turns win,
-- including two corrections based on the same old version finishing in reverse.
create or replace function public.apply_voice_job(p_id uuid,p_lease uuid,p_changes jsonb)
returns integer language plpgsql set search_path=public,extensions,pg_temp as $$
declare t chat_turns; j voice_memory_jobs; item jsonb; p jsonb; prev voice_memory_entries;
  current_entry voice_memory_entries; k text; q text; original text; fingerprint text; winners text[]:='{}'; newer boolean; chain text;
begin
  select * into t from chat_turns where id=p_id for update;
  select * into j from voice_memory_jobs where source=p_id and lease=p_lease for update;
  if not found then return 0; end if;
  perform 1 from companions where id=t.companion_id and user_id=t.user_id for update;
  if not exists(select from voice_memory_sources where id=p_id) or
     not coalesce((select memory_enabled from user_settings where user_id=t.user_id),true) then
    delete from voice_memory_jobs where source=p_id;
    return 0;
  end if;
  for item in select value from jsonb_array_elements(p_changes) loop
    if item ? 'vectorFor' then
      -- Backfill only existing, still eligible rows in this session. This
      -- branch can never create, reactivate or move a memory.
      update voice_memory_entries e set embedding=(item->>'embedding')::vector
        where e.id=item->>'vectorFor' and e.user_id=t.user_id and e.companion_id=t.companion_id
          and e.session_id=t.session_id and e.active and e.embedding is null
          and exists(select from voice_memory_sources v where v.id=e.source and v.session_id=t.session_id);
      continue;
    end if;
    p:=item->'pointer';
    select * into prev from voice_memory_entries where id=item->>'prior' and session_id=t.session_id
      and companion_id=t.companion_id and user_id=t.user_id;
    if item->>'prior' is not null and prev.id is null then continue; end if;
    if item->>'done'='true' then
      update voice_memory_entries set active=false,embedding=null where id=prev.id and active
        and pointer->>'kind' in ('plan','interest') and (occurred_at,source)<(t.created_at,t.id);
      continue;
    end if;
    if p->>'kind' not in ('shared','view','plan','interest') or
       (prev.id is not null and (prev.pointer->>'kind'<>p->>'kind'
         or coalesce(prev.pointer->>'userQuote'='true',false) <> coalesce(p->>'userQuote'='true',false))) then continue; end if;
    select voice_span(case when p->>'userQuote'='true' then question else answer end,
      (p->>'start')::int,(p->>'length')::int),question into q,original from voice_memory_sources where id=p_id;
    if q is null then continue; end if;
    k:=case when p->>'kind'='shared' and p->>'userQuote'='true' then voice_fact_key(q) end;
    -- A move can omit "我" when the preceding clause already supplied it.
    if p->>'kind'='shared' and p->>'userQuote'='true' and q ~ '^(现在|目前)(已经)?(搬到|搬去了|住在)' then
      k:=voice_fact_key('我'||q);
    end if;
    -- A supplied prior is never authority to turn unrelated text into a
    -- new city/name, or to turn an unrelated preference into a field.
    if prev.id is not null and prev.fact_key is distinct from k then continue; end if;
    if k is not null and not voice_asserts_fact(original,(p->>'start')::int,q) then continue; end if;
    fingerprint:=voice_quote_key(t.session_id,q);
    if exists(select from voice_memory_cutoffs where session_id=t.session_id
      and fact_key in (k,fingerprint,(p->>'kind')||case when p->>'userQuote'='true' then ':user:' else ':amara:' end||fingerprint)
      and removed_at>=t.created_at)
      then continue; end if;
    if prev.id is null and k is null and exists (
      select 1 from voice_memory_entries e
      join voice_memory_sources v on v.id=e.source and v.session_id=e.session_id
        and v.user_id=e.user_id and v.companion_id=e.companion_id
      where e.user_id=t.user_id and e.companion_id=t.companion_id and e.session_id=t.session_id
        and e.active and e.pointer->>'kind'=p->>'kind'
        and coalesce(e.pointer->>'userQuote'='true',false)=coalesce(p->>'userQuote'='true',false)
        and voice_span(case when e.pointer->>'userQuote'='true' then v.question else v.answer end,
          (e.pointer->>'start')::int,(e.pointer->>'length')::int)=q
    ) then continue; end if;
    select * into current_entry from voice_memory_entries where session_id=t.session_id and active
      and case when prev.id is not null then lineage=prev.lineage else fact_key=k end;
    if prev.id is not null and current_entry.id is null then continue; end if;
    if k is not null and exists(select from voice_memory_entries where session_id=t.session_id
       and active and fact_key=k and lineage is distinct from current_entry.lineage) then continue; end if;
    chain:=coalesce(current_entry.lineage,p->>'id');
    newer:=current_entry.id is null or (t.created_at,t.id)>(current_entry.occurred_at,current_entry.source);
    if newer and current_entry.id is not null then
      update voice_memory_entries set active=false,embedding=null where id=current_entry.id;
    end if;
    insert into voice_memory_entries(id,lineage,source,session_id,companion_id,user_id,occurred_at,active,pointer,fact_key,embedding)
      values(p->>'id',chain,p_id,t.session_id,t.companion_id,t.user_id,t.created_at,newer,
        p||jsonb_build_object('at',t.created_at),k,case when newer then (item->>'embedding')::vector end);
    if newer then winners:=array_append(winners,p->>'id'); end if;
  end loop;
  insert into voice_memory_focus(source,session_id,occurred_at,focus)
    values(p_id,t.session_id,t.created_at,jsonb_strip_nulls(jsonb_build_object(
      'messageId',t.user_message_id,'session',t.session_id,'at',t.created_at,
      'used',coalesce((select jsonb_agg(e.id order by u.ord)
        from jsonb_array_elements_text(j.context->'used') with ordinality as u(id,ord)
        join voice_memory_entries e on e.id=u.id and e.session_id=t.session_id and e.active),'[]'::jsonb)||to_jsonb(winners),
      'invited',j.context->>'mode'='invited','action',case
        when j.context#>>'{decision,action,ref}' is null or exists(
          select from voice_memory_entries e where e.id=j.context#>>'{decision,action,ref}'
          and e.session_id=t.session_id and e.active) then j.context#>'{decision,action}' end)));
  delete from voice_memory_focus where source in (
    select source from voice_memory_focus where session_id=t.session_id order by occurred_at desc,source desc offset 24);
  delete from voice_memory_jobs where source=p_id;
  return cardinality(winners);
end $$;

create or replace function public.delete_voice_memory(p_user uuid,p_companion uuid,p_entry text)
returns boolean language plpgsql set search_path=public,pg_temp as $$
declare chain text; removed text[]; sid uuid;
begin
  perform 1 from companions where id=p_companion and user_id=p_user for update;
  select lineage,session_id into chain,sid from voice_memory_entries
    where user_id=p_user and companion_id=p_companion and id=p_entry and active;
  if not found then return false; end if;
  select array_agg(id) into removed from voice_memory_entries where lineage=chain;
  insert into voice_memory_cutoffs(session_id,fact_key,removed_at)
    select sid,fact_key,clock_timestamp() from voice_memory_entries where id=p_entry and fact_key is not null
    on conflict(session_id,fact_key) do update set removed_at=excluded.removed_at;
  -- Separate speakers and kinds. Existing unscoped cutoffs are still honored.
  -- Record every version before removing it. Job application and deletion
  -- both hold the companion lock, including a claim that is already running.
  insert into voice_memory_cutoffs(session_id,fact_key,removed_at)
    select sid, fingerprint, clock_timestamp() from (
      select distinct (e.pointer->>'kind')||case when e.pointer->>'userQuote'='true' then ':user:' else ':amara:' end||
        voice_quote_key(sid,voice_span(
        case when e.pointer->>'userQuote'='true' then v.question else v.answer end,
        (e.pointer->>'start')::int,(e.pointer->>'length')::int)) fingerprint
      from voice_memory_entries e join voice_memory_sources v on v.id=e.source
        and v.user_id=p_user and v.companion_id=p_companion and v.session_id=sid
      where e.lineage=chain
    ) fingerprints where fingerprint is not null
    on conflict(session_id,fact_key) do update set removed_at=excluded.removed_at;
  delete from voice_memory_entries where lineage=chain;
  update voice_memory_focus set focus=jsonb_set(
    case when focus#>>'{action,ref}'=any(removed) then focus-'action' else focus end,
    '{used}',coalesce(focus->'used','[]'::jsonb)-removed)
    where session_id=sid and (focus->'used' ?| removed or focus#>>'{action,ref}'=any(removed));
  return true;
end $$;

-- A withdrawn source cannot be reconstructed from a retry, a vector or a
-- superseded version. Revoking memory cancels outstanding work permanently.
create or replace function public.clear_voice_source() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
  delete from voice_memory_jobs where source=new.id;
  delete from voice_memory_entries where source=new.id;
  delete from voice_memory_focus where source=new.id;
  return new;
end $$;
drop trigger if exists voice_source_withdrawn on public.chat_turns;
create trigger voice_source_withdrawn after update of excluded,is_ephemeral,allow_memory,assistant_message_id on public.chat_turns
  for each row when (new.excluded or new.is_ephemeral or new.allow_memory or new.assistant_message_id is null)
  execute function public.clear_voice_source();

create or replace function public.cancel_voice_jobs() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  delete from public.voice_memory_jobs j using public.chat_turns t where j.source=t.id and t.user_id=new.user_id;
  return new;
end $$;
drop trigger if exists voice_memory_disabled on public.user_settings;
create trigger voice_memory_disabled after insert or update of memory_enabled on public.user_settings
  for each row when (new.memory_enabled=false) execute function public.cancel_voice_jobs();

-- Search all eligible current versions in the session. Only a bounded
-- candidate set travels back to the original four-entry dialogue selector.
create or replace function public.recall_voice_memory(p_user uuid,p_companion uuid,p_session uuid,
  p_terms text[],p_vector vector default null)
returns jsonb language sql stable set search_path=public,extensions,pg_temp as $$
  with pool as materialized (
    select e.id,e.pointer,e.occurred_at,e.fact_key,
      case when p_vector is not null and e.embedding is not null then 1-(e.embedding <=> p_vector) end as score,
      lower(voice_span(case when e.pointer->>'userQuote'='true' then v.question else v.answer end,
         (e.pointer->>'start')::int,(e.pointer->>'length')::int)) as body,
      lower(voice_span(case when e.pointer->>'userTopic'='true' then v.question else v.answer end,
         (e.pointer->>'topicStart')::int,(e.pointer->>'topicLength')::int)) as topic
    from voice_memory_entries e join voice_memory_sources v on v.id=e.source and v.session_id=e.session_id
      and v.user_id=e.user_id and v.companion_id=e.companion_id
    where e.user_id=p_user and e.companion_id=p_companion and e.session_id=p_session and e.active
      and coalesce((select memory_enabled from user_settings where user_id=p_user),true)
  ), matches as (
    select id,occurred_at,(select sum(case when strpos(topic,w)>0 then 4 else 1 end * least(length(w),4))
      from unnest(p_terms[1:96]) w where strpos(body,w)>0 or strpos(topic,w)>0) as hits from pool
  ), selected as (
    (select id from pool order by occurred_at desc,id limit 64)
    union (select id from pool where fact_key is not null)
    union (select id from matches where hits>0 order by hits desc,occurred_at desc,id limit 48)
    union (select id from pool where score>=0.56 order by score desc,id limit 32)
  )
  select jsonb_build_object(
    'refs',coalesce((select jsonb_agg(pointer||jsonb_strip_nulls(jsonb_build_object('factKey',fact_key,'score',score))
        order by occurred_at desc,id) from pool join selected using(id)),'[]'::jsonb),
    'focus',coalesce((select jsonb_agg(f.focus order by f.occurred_at desc) from voice_memory_focus f
      join voice_memory_sources v on v.id=f.source where v.user_id=p_user and v.companion_id=p_companion
      and v.session_id=p_session and f.session_id=p_session),'[]'::jsonb))
$$;

-- Search the whole web archive without sending every summary to the app.
-- Return IDs only. The authenticated client re-reads the selected rows and
-- checks source eligibility and expiration again before using any text.
create or replace function public.search_web_note_ids(p_user uuid,p_companion uuid,p_terms text[])
returns table(id uuid) language sql stable set search_path=public,pg_temp as $$
  select m.id from memory_summaries m
  join companions c on c.id=m.companion_id and c.user_id=p_user
  cross join lateral (
    select sum(least(length(w),4)) as hit from unnest(p_terms[1:96]) w
    where w<>'' and strpos(lower(m.summary),w)>0
  ) matches
  where m.companion_id=p_companion and m.lifecycle_state='active'
    and (m.valid_until is null or m.valid_until>now()) and matches.hit is not null
    and coalesce((select memory_enabled from user_settings where user_id=p_user),true)
    and (m.provenance='user_edit' or exists (
      select from chat_turns t join chat_sessions s on s.id=t.session_id
        and s.user_id=t.user_id and s.companion_id=t.companion_id
      where t.user_id=p_user and t.companion_id=p_companion
        and t.session_id=m.source_session_id and t.user_message_id=m.source_message_id
        and t.allow_memory and not t.excluded and not t.is_ephemeral and t.assistant_message_id is not null
        and s.title !~* '^QQ[[:space:]]*·'
    ))
  order by matches.hit desc,m.is_pinned desc,m.effective_at desc,m.id limit 64
$$;

create or replace function public.voice_memory_counts(p_users uuid[])
returns table(user_id uuid, total bigint) language sql stable set search_path=public,pg_temp as $$
  select e.user_id,count(*) from voice_memory_entries e where e.active and e.user_id=any(p_users) group by e.user_id
$$;

-- Restrict every entry point, including helper and trigger functions.
do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname=any(array['search_web_note_ids','voice_quote_key','voice_memory_counts','voice_span','voice_fact_key','voice_asserts_fact','finish_voice_turn','claim_voice_job',
      'fail_voice_job','apply_voice_job','delete_voice_memory','recall_voice_memory','clear_voice_source','cancel_voice_jobs'])
  loop
    execute format('revoke all on function %s from public,anon,authenticated',fn);
    execute format('grant execute on function %s to service_role',fn);
  end loop;
end $$;

commit;
