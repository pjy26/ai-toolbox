-- Curiosity & Self-Disclosure Guidance v1 (Phase 2 Incremental):
-- Extends `public.interaction_events.preference_value` check constraint to include
-- `'shareView'` (reciprocal self-disclosure preference when user explicitly welcomes
-- Amara sharing her own views/tastes), while keeping all Phase 1 rows, RLS, and
-- rollback compatibility 100% intact.
-- Idempotent upgrade after interaction_memory_v1.sql.

begin;

do $$
declare
  v_conname text;
begin
  for v_conname in
    select conname
    from pg_constraint
    where conrelid = 'public.interaction_events'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%preference_value%'
  loop
    execute format('alter table public.interaction_events drop constraint %I', v_conname);
  end loop;
end $$;

alter table public.interaction_events
  add constraint interaction_events_preference_value_check
  check (
    preference_value is null
    or preference_value in ('listen', 'start', 'celebrate', 'noProbe', 'shareView')
  );

insert into public.amara_schema_versions(version)
  values('curiosity_guidance_v1')
  on conflict do nothing;

commit;
