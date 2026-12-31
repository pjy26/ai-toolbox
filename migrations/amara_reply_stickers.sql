begin;

-- Optional immutable sticker snapshot chosen by Amara for a turn, separate from
-- message text so memory pointers, history, and safety reviews stay pure.
alter table public.chat_turns add column if not exists reply_sticker text
  check (reply_sticker is null or (
    reply_sticker ~ '^[a-z0-9][a-z0-9_-]{0,39}$'
    and assistant_message_id is not null
  ));

-- Keep the existing lease check, queue and session updates in a single transaction.
create or replace function public.finish_companion_turn_with_meta(
  p_id uuid, p_lease uuid, p_reply text, p_cue text, p_sticker text
) returns void language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  perform public.finish_companion_turn(p_id, p_lease, p_reply);
  if p_cue is not null or p_sticker is not null then
    update public.chat_turns
       set reply_cue = coalesce(p_cue, reply_cue),
           reply_sticker = coalesce(p_sticker, reply_sticker)
     where id = p_id;
  end if;
end $$;

-- Durable voice memory path: persist reply, optional cue, optional sticker, and outbox job atomically.
create or replace function public.finish_voice_turn_with_sticker(
  p_id uuid, p_lease uuid, p_reply text, p_cue text, p_sticker text, p_context jsonb
) returns void language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  perform public.finish_voice_turn(p_id, p_lease, p_reply, p_cue, p_context);
  if p_sticker is not null then
    update public.chat_turns set reply_sticker = p_sticker where id = p_id;
  end if;
end $$;

revoke all on function public.finish_companion_turn_with_meta(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_companion_turn_with_meta(uuid,uuid,text,text,text) to service_role;

revoke all on function public.finish_voice_turn_with_sticker(uuid,uuid,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.finish_voice_turn_with_sticker(uuid,uuid,text,text,text,jsonb) to service_role;

commit;
