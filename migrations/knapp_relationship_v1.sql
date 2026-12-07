-- Knapp 10-stage relationship engine & predictable persona rhythm v1.
-- 1) Adds server-owned `relationship_state` (Knapp 10-stage state machine + damped IOS overlap
--    + cross-session Crash drift signals) and `persona_rhythm` (gentle rhythm calibration that
--    never swaps base persona) to `public.companions`.
-- 2) Keeps internal background updates from reordering the user's active companion via
--    `set_companion_updated_at()`.
-- 3) Adds `public.relationship_evaluations` audit log (service_role only, strict backend-frontend
--    decoupling so raw rubric outputs never leak to the client UI).
-- Idempotent upgrade after continuous_thread.sql.

begin;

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

commit;
