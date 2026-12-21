-- One clock and one public portfolio for Amara. Only the server can access it.
create table if not exists public.amara_projects (
  id smallint primary key check (id = 1),
  tick bigint not null default -1,
  shelf jsonb,
  constraint amara_projects_tick_matches check (
    (tick = -1 and shelf is null) or
    (tick >= 0 and shelf is not null and jsonb_typeof(shelf) = 'object'
      and shelf ? 'tick' and jsonb_typeof(shelf -> 'tick') = 'number'
      and (shelf ->> 'tick')::bigint = tick)
  )
);
alter table public.amara_projects enable row level security;
revoke all on public.amara_projects from public, anon, authenticated, service_role;
grant select, update (tick, shelf) on public.amara_projects to service_role;
insert into public.amara_projects (id) values (1) on conflict do nothing;
