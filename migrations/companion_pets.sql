-- A pet belongs to one existing relationship. No profile is enrolled by default.
begin;
create table if not exists public.companion_pets (
  companion_id uuid primary key references public.companions(id) on delete cascade,
  name text not null default 'Mamo'
    check (char_length(name) between 1 and 20 and name = btrim(name) and name !~ '[[:cntrl:]]'),
  adopted_at timestamptz not null default now(),
  show_in_chronicles boolean not null default true
);

alter table public.companion_pets enable row level security;
drop policy if exists companion_pets_owner on public.companion_pets;
-- FOR ALL applies the same ownership check to both old and new rows.
create policy companion_pets_owner on public.companion_pets for all to authenticated
  using (exists (
    select 1 from public.companions c
    where c.id = companion_pets.companion_id and c.user_id = (select auth.uid())
  ));

revoke all on public.companion_pets from public, anon, authenticated;
grant select, delete on public.companion_pets to authenticated;
grant insert (companion_id), update (name, show_in_chronicles) on public.companion_pets to authenticated;
grant select on public.companion_pets to service_role;
commit;
