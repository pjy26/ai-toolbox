-- Letters v2:
-- 1) Supports anti-mechanical letter kinds: milestone, urgent_care, open_when, time_capsule, reply.
-- 2) Adds emotional_tag, written_setting (companion's independent ambient moment), cognitive_summary
--    (compact 30-50 token awareness for chat), open_when_label, unlock_at (time capsule & slow-mail delay),
--    unsealed_at (wax seal interaction), sequence_number (chronicle numbering), and two-way user_reply.
-- Idempotent upgrade after letters.sql.

begin;

alter table public.letters
  add column if not exists letter_kind text not null default 'milestone',
  add column if not exists emotional_tag text,
  add column if not exists written_setting text,
  add column if not exists cognitive_summary text,
  add column if not exists open_when_label text,
  add column if not exists unlock_at timestamptz,
  add column if not exists unsealed_at timestamptz,
  add column if not exists user_reply text,
  add column if not exists user_replied_at timestamptz,
  add column if not exists reply_delay_hours integer,
  add column if not exists parent_letter_id uuid references public.letters(id) on delete set null,
  add column if not exists sequence_number integer;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_kind_check'
  ) then
    alter table public.letters
      add constraint letters_kind_check
      check (letter_kind in ('milestone', 'urgent_care', 'open_when', 'time_capsule', 'reply'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_emotional_tag_length'
  ) then
    alter table public.letters
      add constraint letters_emotional_tag_length
      check (emotional_tag is null or char_length(emotional_tag) <= 60);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_written_setting_length'
  ) then
    alter table public.letters
      add constraint letters_written_setting_length
      check (written_setting is null or char_length(written_setting) <= 180);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_cognitive_summary_length'
  ) then
    alter table public.letters
      add constraint letters_cognitive_summary_length
      check (cognitive_summary is null or char_length(cognitive_summary) <= 240);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_open_when_label_length'
  ) then
    alter table public.letters
      add constraint letters_open_when_label_length
      check (open_when_label is null or char_length(open_when_label) <= 140);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_user_reply_length'
  ) then
    alter table public.letters
      add constraint letters_user_reply_length
      check (user_reply is null or char_length(user_reply) between 1 and 3000);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.letters'::regclass
      and conname = 'letters_reply_delay_hours_check'
  ) then
    alter table public.letters
      add constraint letters_reply_delay_hours_check
      check (reply_delay_hours is null or reply_delay_hours in (0, 6, 24));
  end if;
end $$;

create index if not exists letters_companion_kind_created
  on public.letters(companion_id, letter_kind, created_at desc);

create index if not exists letters_companion_read_recent
  on public.letters(companion_id, read_at desc)
  where status = 'published' and read_at is not null;

-- Keep browser permissions tightly scoped: users may only mark read, unseal, or soft-delete.
-- Letter creation, reply generation, and content remain strictly server-owned via service_role.
grant update (read_at, status, unsealed_at) on table public.letters to authenticated;

insert into public.amara_schema_versions(version)
  values('letters_v2')
  on conflict do nothing;

commit;
