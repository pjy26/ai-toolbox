-- Memory Reliability v4:
-- Adds companion-scoped FIFO claim RPC `claim_companion_memory_turn(p_companion uuid)`
-- so interactive turns can self-heal and drain any earlier pending/stale turns for the
-- same companion instead of deadlocking behind an un-claimed head-of-line turn.

begin;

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

commit;
