begin;

-- A conversation keeps the same classification throughout its lifetime.
create or replace function public.vf_reject_chat_conversation_type_change()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise check_violation using
    message = 'Conversation type cannot change after creation.',
    constraint = 'chat_conversations_is_ai_immutable';
end;
$$;

create or replace trigger chat_conversations_is_ai_immutable
after update on public.chat_conversations
for each row
when (old.is_ai is distinct from new.is_ai)
execute function public.vf_reject_chat_conversation_type_change();

revoke all on function public.vf_reject_chat_conversation_type_change() from public, anon, authenticated;

commit;
