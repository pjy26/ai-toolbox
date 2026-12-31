begin;

-- A separate, explicit opt-in per conversation. Never store a raw QQ OpenID.
create table if not exists public.chat_outreach_subscriptions (
  session_id uuid primary key references public.chat_sessions on delete cascade,
  channel text not null check(channel in ('web','qq')),
  recipient_key text,
  enabled_at timestamptz not null default now(),
  check ((channel='web' and recipient_key is null) or
         (channel='qq' and recipient_key is not null and recipient_key ~ '^[0-9a-f]{64}$'))
);
create table if not exists public.chat_outreach_attempts (
  source uuid primary key references public.chat_turns on delete cascade,
  session_id uuid not null references public.chat_sessions on delete cascade,
  companion_id uuid not null references public.companions on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  channel text not null check(channel in ('web','qq')),
  enabled_at timestamptz not null,
  attempted_at timestamptz not null default now(),
  state text not null check(state in ('drafting','skipped','dispatching','sent','failed')),
  message_id uuid unique references public.chat_messages on delete cascade
);
create index if not exists chat_outreach_cooldown on public.chat_outreach_attempts(companion_id,attempted_at desc);
create index if not exists chat_outreach_session on public.chat_outreach_attempts(session_id,attempted_at desc) where state='sent';
alter table public.chat_outreach_subscriptions enable row level security;
alter table public.chat_outreach_attempts enable row level security;
revoke all on public.chat_outreach_subscriptions, public.chat_outreach_attempts from public, anon, authenticated;
grant select,insert,update,delete on public.chat_outreach_subscriptions to service_role;
grant select,insert,update,delete on public.chat_outreach_attempts to service_role;

-- Find the latest turn before checking eligibility. A later private, excluded,
-- incomplete or other-channel turn must suppress contact, never be skipped over.
create or replace view public.chat_outreach_due as
select t.id as source, s.user_id, s.companion_id, s.id as session_id, o.channel,
       o.recipient_key, o.enabled_at, t.locale, z.name as zone, a.created_at as last_at, t.user_message_id
from public.chat_outreach_subscriptions o
join public.chat_sessions s on s.id=o.session_id
join public.companions c on c.id=s.companion_id and c.user_id=s.user_id
left join public.user_settings u on u.user_id=s.user_id
join lateral (
  select v.* from public.chat_turns v where v.companion_id=s.companion_id and v.user_id=s.user_id
  order by v.created_at desc, v.id desc limit 1
) t on t.session_id=s.id
join public.chat_messages a on a.id=t.assistant_message_id and a.session_id=s.id and a.role='assistant'
join pg_timezone_names z on z.name=coalesce(nullif(u.timezone,'UTC'), nullif(t.timezone,''), 'UTC')
where t.excluded=false and t.is_ephemeral=false
  and coalesce(u.proactive_enabled,true) and coalesce(u.memory_enabled,true)
  and (u.active_companion_id is null or u.active_companion_id=s.companion_id)
  and extract(hour from now() at time zone z.name) >= 10
  and extract(hour from now() at time zone z.name) < 21
  and a.created_at > now() - interval '72 hours'
  and greatest(a.created_at,o.enabled_at) <= now() - make_interval(hours => 24 + get_byte(uuid_send(t.id),0) % 9)
  and exists (
    select 1 from public.chat_turns p where p.session_id=s.id and p.user_id=s.user_id
      and p.companion_id=s.companion_id and p.created_at<t.created_at and not p.is_ephemeral
      and not p.excluded and p.assistant_message_id is not null
  )
  and a.id=(select m.id from public.chat_messages m where m.session_id=s.id
            order by m.created_at desc, m.id desc limit 1)
  and not exists (
    select 1 from public.chat_outreach_attempts r where r.companion_id=s.companion_id
      and r.attempted_at > now()-interval '72 hours' and r.source<>t.id
      and r.state in ('dispatching','sent','failed')
  );
revoke all on public.chat_outreach_due from public, anon, authenticated;

-- A source is considered once, even if two schedulers run together. Only
-- fetch the last user text for local boundary checks after the claim.
create or replace function public.claim_chat_outreach(p_limit integer default 6)
returns setof jsonb language sql set search_path=public,pg_temp as $$
  with due as materialized (
    select d.* from public.chat_outreach_due d
    where not exists (select 1 from public.chat_outreach_attempts r where r.source=d.source)
    order by d.last_at, d.source limit greatest(1,least(p_limit,12))
  ), claimed as (
    insert into public.chat_outreach_attempts(source,session_id,user_id,companion_id,channel,enabled_at,state)
    select source,session_id,user_id,companion_id,channel,enabled_at,'drafting' from due
    on conflict do nothing returning source
  )
  select to_jsonb(d) || jsonb_build_object('user_text',m.content,'user_at',m.created_at)
    from claimed k join due d using(source)
    join public.chat_messages m on m.id=d.user_message_id and m.session_id=d.session_id and m.role='user'
$$;

-- Serialize with begin_companion_turn and recheck opt-in, local time and the
-- exact source after model work. QQ must win this transition before any HTTP
-- send. Never retry an ambiguous delivery or display a failed send as received.
create or replace function public.commit_chat_outreach(p_source uuid,p_action text,p_text text default null)
returns boolean language plpgsql set search_path=public,pg_temp as $$
declare r public.chat_outreach_attempts; mid uuid;
begin
  select * into r from public.chat_outreach_attempts where source=p_source for update;
  if not found then return false; end if;
  if p_action='skip' and r.state='drafting' then
    update public.chat_outreach_attempts set state='skipped' where source=p_source;
    return true;
  end if;
  if p_action='defer' and r.state='drafting' then
    delete from public.chat_outreach_attempts where source=p_source;
    return true;
  end if;
  if p_action='failed' and r.state='dispatching' then
    update public.chat_outreach_attempts set state='failed' where source=p_source;
    return true;
  end if;
  if coalesce(length(trim(p_text)),0) not between 1 and 240 then return false; end if;
  if p_action='confirm' and r.channel='qq' and r.state='dispatching' then
    -- Acknowledge a confirmed QQ delivery even if the user has since replied.
    null;
  elsif p_action='send' and r.state='drafting' and r.attempted_at > now()-interval '2 minutes' then
    perform 1 from public.companions where id=r.companion_id and user_id=r.user_id for update;
    perform 1 from public.chat_outreach_subscriptions where session_id=r.session_id for update;
    if not exists (select 1 from public.chat_outreach_due d where d.source=r.source
        and d.enabled_at=r.enabled_at and d.channel=r.channel and d.session_id=r.session_id
        and d.user_id=r.user_id and d.companion_id=r.companion_id) then
      update public.chat_outreach_attempts set state='skipped' where source=p_source;
      return false;
    end if;
    if exists (
      select 1 from public.chat_outreach_attempts h
      join public.chat_messages m on m.id=h.message_id
      where h.session_id=r.session_id and h.state='sent' and h.attempted_at>now()-interval '30 days'
        and m.content=trim(p_text)
    ) then
      update public.chat_outreach_attempts set state='skipped' where source=p_source;
      return false;
    end if;
    if r.channel='qq' then
      update public.chat_outreach_attempts set state='dispatching' where source=p_source;
      return true;
    end if;
  else return false;
  end if;
  insert into public.chat_messages(session_id,role,content) values(r.session_id,'assistant',trim(p_text)) returning id into mid;
  update public.chat_outreach_attempts set state='sent',message_id=mid where source=p_source;
  return true;
end $$;

revoke all on function public.claim_chat_outreach(integer),public.commit_chat_outreach(uuid,text,text) from public,anon,authenticated;
grant select on public.chat_outreach_due to service_role;
grant execute on function public.claim_chat_outreach(integer),public.commit_chat_outreach(uuid,text,text) to service_role;
commit;
