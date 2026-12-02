-- Multidimensional Memory v1 (Premium tier):
-- 1) Core Memory Pinning (is_pinned, pinned_at) on memory_summaries for zero-decay Tier 0 chat injection.
-- 2) Lightweight longitudinal emotion_snapshots for gentle 30-day mood weather & late-night rhythm.
-- 3) Periodic memory_insights_snapshots for Amara's first-person observation journal, soul portrait,
--    shared lexicon, growth comparison ("Then vs Now"), and compact chat prompt_anchor closure.
-- Idempotent upgrade after letters_v2.sql.

begin;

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

commit;
