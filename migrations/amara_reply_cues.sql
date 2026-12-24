begin;

-- An optional immutable display snapshot, separate from all message text.
alter table public.chat_turns add column if not exists reply_cue text
  check (reply_cue is null or (char_length(reply_cue) between 3 and 80
         and reply_cue !~ '[[:cntrl:]]' and assistant_message_id is not null));

-- Keep the existing lease check, queue and session updates in a single transaction.
create or replace function public.finish_companion_turn_with_cue(
  p_id uuid, p_lease uuid, p_reply text, p_cue text
) returns void language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  perform public.finish_companion_turn(p_id, p_lease, p_reply);
  update public.chat_turns set reply_cue = p_cue where id = p_id;
end $$;
revoke all on function public.finish_companion_turn_with_cue(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.finish_companion_turn_with_cue(uuid,uuid,text,text) to service_role;

commit;
