-- Apply after companion_pets.sql. companion_pets.name remains the private nickname
-- for compatibility with older exports. The species name is always Mamo.
begin;
alter table public.companion_pets add column if not exists adoption_turn_id uuid references public.chat_turns(id) on delete set null;
alter table public.companion_pets add column if not exists adopted_on date;
alter table public.chat_turns add column if not exists mamo_effect text
  check (mamo_effect in ('invite','pat','nap','letter','idle'));

create table if not exists public.companion_pet_journey (
  companion_id uuid primary key references public.companions(id) on delete cascade,
  met_at timestamptz,
  invited_at timestamptz,
  invite_turn_id uuid references public.chat_turns(id) on delete set null,
  declined_at timestamptz
);
create table if not exists public.companion_pet_events (
  companion_id uuid not null references public.companion_pets(companion_id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('adopt','rename','pat','nap','wake','letter')),
  created_at timestamptz not null default now(),
  primary key (companion_id,id)
);
create index if not exists pet_events_recent on public.companion_pet_events(companion_id,created_at desc);
alter table public.companion_pet_journey enable row level security;
alter table public.companion_pet_events enable row level security;
revoke all on public.companion_pet_journey, public.companion_pet_events from public, anon, authenticated;
-- Remove the old column grants too. Adoption always requires an active server invitation.
revoke insert (companion_id), update (name,show_in_chronicles) on public.companion_pets from authenticated;
revoke insert,update,delete on public.companion_pets from authenticated;
grant select,insert,update,delete on public.companion_pets, public.companion_pet_journey, public.companion_pet_events to service_role;

-- Only a confirmed action can create these keys. No fake user message, evidence or relationship score.
create or replace function public.write_mamo_memory(p_id uuid,p_key text,p_text text,p_day date)
returns void language plpgsql set search_path=public,pg_temp as $$
declare old_row public.memory_summaries;
begin
  select * into old_row from public.memory_summaries where companion_id=p_id and memory_key=p_key for update;
  if found then
    if old_row.provenance <> 'pet_event' or old_row.summary=p_text then return; end if;
    insert into public.memory_versions(companion_id,memory_id,memory_key,revision,summary,status)
      values(p_id,old_row.id,p_key,old_row.revision,old_row.summary,'superseded') on conflict do nothing;
    update public.memory_summaries set summary=p_text, revision=revision+1, effective_at=now(),
      event_date=p_day,lifecycle_state='active',embedding=null where id=old_row.id;
  else
    insert into public.memory_summaries(companion_id,memory_key,summary,importance,provenance,event_date,memory_tier)
      values(p_id,p_key,p_text,case when p_key='mamo.identity' then 4 else 2 end,'pet_event',p_day,
        case when p_key='mamo.identity' then 'semantic' else 'episodic' end);
  end if;
end $$;

-- Mark legacy adoptions once. Reapplying the migration cannot resurrect a forgotten memory.
do $$
declare r record;
begin
  for r in
    select p.companion_id,p.name,p.adopted_at,coalesce(s.memory_enabled,true) as remember,
      (p.adopted_at at time zone coalesce(z.name,'UTC'))::date as local_day,s.locale
    from public.companion_pets p join public.companions c on c.id=p.companion_id
    left join public.user_settings s on s.user_id=c.user_id
    left join pg_timezone_names z on z.name=s.timezone
    where p.adopted_on is null
  loop
    update public.companion_pets set adopted_on=r.local_day where companion_id=r.companion_id;
    if r.remember then
      perform public.write_mamo_memory(r.companion_id,'mamo.identity',
        case when r.locale='zh' then format('%s 在应用里共同领养小象 Mamo，昵称是「%s」。',r.local_day,r.name)
          else format('Adopted Mamo together in the app on %s. Nickname: %s.',r.local_day,r.name) end,r.local_day);
    end if;
  end loop;
end $$;

-- One scoped read for the fast path. Effects are stored with their actual assistant turn.
create or replace function public.mamo_context(p_user uuid,p_companion uuid)
returns jsonb language sql stable set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'pet',case when p.companion_id is null then null else to_jsonb(p)-'companion_id' end,
    'met',j.met_at is not null,'invited',j.invited_at is not null,'declined',j.declined_at is not null,
    'invite_turn_id',case when t.excluded=false and t.is_ephemeral=false and t.mamo_effect='invite'
      then t.id end,
    'memories',case when p.companion_id is not null and coalesce(s.memory_enabled,true) then
      (select jsonb_object_agg(m.memory_key,m.summary) from public.memory_summaries m
        where m.companion_id=c.id and m.provenance='pet_event' and m.lifecycle_state='active'
        and m.memory_key in ('mamo.identity','mamo.play')) end
  ) from public.companions c
  left join public.companion_pets p on p.companion_id=c.id
  left join public.companion_pet_journey j on j.companion_id=c.id
  left join public.chat_turns t on t.id=j.invite_turn_id and t.companion_id=c.id
  left join public.user_settings s on s.user_id=c.user_id
  where c.id=p_companion and c.user_id=p_user;
$$;

-- Lock in the same order as apply_turn_memory. The existing finish RPC still
-- owns the lease, chat rows and memory queue. Only selected turns use this wrapper.
create or replace function public.finish_mamo_turn(p_id uuid,p_lease uuid,p_reply text,p_action text)
returns text language plpgsql set search_path=public,extensions,pg_temp as $$
declare
  t public.chat_turns;
  cid uuid;
  j public.companion_pet_journey;
  effect text;
  adopted boolean;
begin
  select companion_id into strict cid from public.chat_turns where id=p_id and request_lease=p_lease;
  perform 1 from public.companions where id=cid for update;
  select * into strict t from public.chat_turns where id=p_id for update;
  perform public.finish_companion_turn(p_id,p_lease,p_reply);
  if t.excluded or t.is_ephemeral then return null; end if;
  select exists(select 1 from public.companion_pets where companion_id=cid) into adopted;
  if adopted then
    if p_action in ('pat','nap','letter','idle') then effect:=p_action; end if;
  else
    insert into public.companion_pet_journey(companion_id) values(cid) on conflict do nothing;
    select * into j from public.companion_pet_journey where companion_id=cid for update;
    if p_action='decline' then
      update public.companion_pet_journey set declined_at=now(),invite_turn_id=null where companion_id=cid;
    elsif p_action in ('invite','reopen') and (p_action='reopen' or (j.declined_at is null and j.invited_at is null)) then
      update public.companion_pet_journey set met_at=coalesce(met_at,now()),declined_at=null,
        invited_at=now(),invite_turn_id=t.id where companion_id=cid;
      effect:='invite';
    elsif p_action='meet' then
      update public.companion_pet_journey set met_at=coalesce(met_at,now()) where companion_id=cid;
    elsif p_action='close' then
      update public.companion_pet_journey set invite_turn_id=null where companion_id=cid;
    end if;
  end if;
  if effect is not null then update public.chat_turns set mamo_effect=effect where id=t.id; end if;
  return effect;
end $$;

create or replace function public.change_mamo(p_user uuid,p_companion uuid,p_action text,p_id uuid,
  p_name text default null,p_show boolean default null,p_timezone text default 'UTC',p_locale text default 'en')
returns jsonb language plpgsql set search_path=public,extensions,pg_temp as $$
declare
  j public.companion_pet_journey;
  pet public.companion_pets;
  remember boolean;
  d date;
  zh boolean:=p_locale='zh';
  play text;
begin
  perform 1 from public.companions where id=p_companion and user_id=p_user for update;
  if not found then return null; end if;
  select * into pet from public.companion_pets where companion_id=p_companion for update;
  select * into j from public.companion_pet_journey where companion_id=p_companion for update;
  select coalesce((select memory_enabled from public.user_settings where user_id=p_user),true) into remember;
  d:=(now() at time zone p_timezone)::date;
  if p_action='delete' then
    if pet.companion_id is not null then
      delete from public.companion_pets where companion_id=p_companion;
      delete from public.memory_versions where companion_id=p_companion and memory_key in ('mamo.identity','mamo.play');
      delete from public.memory_summaries where companion_id=p_companion and provenance='pet_event';
      update public.chat_turns set mamo_effect=null where companion_id=p_companion and mamo_effect is not null;
      insert into public.companion_pet_journey(companion_id,declined_at) values(p_companion,now())
        on conflict(companion_id) do update set invite_turn_id=null,declined_at=now();
    end if;
  elsif p_action in ('decline','adopt') then
    if pet.companion_id is not null and p_action='adopt' and pet.adoption_turn_id=p_id then
      return public.mamo_context(p_user,p_companion);
    end if;
    if pet.companion_id is not null or p_id is null or j.invite_turn_id is distinct from p_id
      or not exists(select 1 from public.chat_turns where id=p_id and companion_id=p_companion
        and user_id=p_user and not excluded and not is_ephemeral and mamo_effect='invite' and assistant_message_id is not null)
      or (p_action='adopt' and exists(
        select 1 from public.chat_turns prior join public.chat_turns newer on newer.companion_id=prior.companion_id
        where prior.id=p_id and newer.turn_seq>prior.turn_seq and not newer.excluded
      )) then return null; end if;
    update public.companion_pet_journey set invite_turn_id=null,
      declined_at=case when p_action='decline' then now() end where companion_id=p_companion;
    if p_action='adopt' then
      insert into public.companion_pets(companion_id,name,adoption_turn_id,adopted_on)
        values(p_companion,p_name,p_id,d) returning * into pet;
    end if;
  elsif pet.companion_id is null then return null;
  elsif p_action='rename' then
    if pet.name=p_name then return public.mamo_context(p_user,p_companion); end if;
    update public.companion_pets set name=p_name where companion_id=p_companion returning * into pet;
    if not remember then
      delete from public.memory_summaries where companion_id=p_companion and memory_key='mamo.identity' and provenance='pet_event';
    end if;
  elsif p_action='visibility' then
    update public.companion_pets set show_in_chronicles=p_show where companion_id=p_companion;
  elsif p_action not in ('pat','nap','wake','letter') then return null;
  end if;

  if remember and p_action in ('adopt','rename','pat','nap','wake','letter') then
    insert into public.companion_pet_events(companion_id,id,kind) values(p_companion,p_id,p_action) on conflict do nothing;
    if found then
      if p_action in ('adopt','rename') then
        d:=coalesce(pet.adopted_on,(pet.adopted_at at time zone p_timezone)::date);
        perform public.write_mamo_memory(p_companion,'mamo.identity',
          case when zh then format('%s 在应用里共同领养小象 Mamo，昵称是「%s」。',d,pet.name)
            else format('Adopted Mamo together in the app on %s. Nickname: %s.',d,pet.name) end,d);
      else
        -- One current play memory, with repeated taps collapsed into the same daily entry.
        play:=case p_action when 'pat' then case when zh then '摸了小象的耳朵' else 'patted the elephant’s ears' end
          when 'nap' then case when zh then '让小象打了个盹' else 'put the elephant down for a nap' end
          when 'wake' then case when zh then '轻轻叫醒了小象' else 'gently woke the elephant' end
          else case when zh then '接过了小象递来的纸条' else 'took a note from the elephant' end end;
        perform public.write_mamo_memory(p_companion,'mamo.play',format('%s · Mamo · %s',d,play),d);
      end if;
    end if;
  end if;
  return public.mamo_context(p_user,p_companion);
end $$;

revoke all on function public.write_mamo_memory(uuid,text,text,date),
  public.mamo_context(uuid,uuid),public.finish_mamo_turn(uuid,uuid,text,text),
  public.change_mamo(uuid,uuid,text,uuid,text,boolean,text,text) from public,anon,authenticated;
grant execute on function public.write_mamo_memory(uuid,text,text,date),
  public.mamo_context(uuid,uuid),public.finish_mamo_turn(uuid,uuid,text,text),
  public.change_mamo(uuid,uuid,text,uuid,text,boolean,text,text) to service_role;
commit;
