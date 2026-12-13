-- Prompt Debug v1 (developer tool, OFF by default):
-- Stores the exact messages array sent to DeepSeek for each chat turn, raw model attempts,
-- the final reply shown to the user, and a compact meta snapshot, so prompt behaviour can be
-- inspected at /admin/prompt-debug. Only written when COMPANION_PROMPT_DEBUG is enabled
-- (see lib/prompt-debug.ts). Rows older than 3 days are deleted by the recorder.
-- Service-role only; never exposed to anon/authenticated clients.

begin;

create table if not exists public.companion_prompt_debug (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null references auth.users(id) on delete cascade,
  companion_id uuid references public.companions(id) on delete cascade,
  session_id uuid,
  turn_id text,
  request_id text,
  model text,
  status text not null,
  user_message text,
  messages jsonb not null,
  message_stats jsonb,
  attempts jsonb not null default '[]'::jsonb,
  final_reply text,
  meta jsonb not null default '{}'::jsonb
);

create index if not exists companion_prompt_debug_created_idx
  on public.companion_prompt_debug(created_at desc);
create index if not exists companion_prompt_debug_user_idx
  on public.companion_prompt_debug(user_id, created_at desc);

alter table public.companion_prompt_debug enable row level security;
revoke all on public.companion_prompt_debug from public, anon, authenticated;
grant all on public.companion_prompt_debug to service_role;

insert into public.amara_schema_versions(version)
  values('prompt_debug_v1')
  on conflict do nothing;

commit;
