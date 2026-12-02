-- Dream Cognitive Layer (Display vs. Cognitive decoupling + 3-tier recall):
-- 1) Stores compact cognitive residue (core_emotion, key_symbols, subconscious_shift)
--    generated alongside the display dream in a single LLM call (~30-50 tokens for chat).
-- 2) Stores engagement timestamp (engaged_at) and symbol_embedding so only user-engaged
--    dreams within the 30-day rolling window can trigger high-precision symbol easter eggs.
-- Idempotent upgrade after dream_phase2.sql.

begin;

alter table public.dream_entries
  add column if not exists core_emotion text,
  add column if not exists key_symbols text[] not null default '{}'::text[],
  add column if not exists subconscious_shift text,
  add column if not exists engaged_at timestamptz,
  add column if not exists symbol_embedding vector(1024);

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.dream_entries'::regclass
      and conname = 'dream_entries_core_emotion_length'
  ) then
    alter table public.dream_entries
      add constraint dream_entries_core_emotion_length
      check (core_emotion is null or char_length(core_emotion) <= 120);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.dream_entries'::regclass
      and conname = 'dream_entries_subconscious_shift_length'
  ) then
    alter table public.dream_entries
      add constraint dream_entries_subconscious_shift_length
      check (subconscious_shift is null or char_length(subconscious_shift) <= 240);
  end if;
end $$;

create index if not exists dream_entries_companion_engaged
  on public.dream_entries(companion_id, engaged_at desc)
  where status = 'published' and engaged_at is not null;

insert into public.amara_schema_versions(version)
  values('dream_cognitive_layer_v1')
  on conflict do nothing;

commit;
