begin;

-- Replace both the bootstrap and deployed versions of these policies by name.
drop policy if exists chat_conv_select on public.chat_conversations;
create policy chat_conv_select on public.chat_conversations
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select public.is_admin())
  or (
    not is_ai and (
      mentor_id = (select auth.uid())
      or exists (
        select 1 from public.mentor_assignments ma
        where ma.user_id = chat_conversations.user_id and ma.mentor_id = (select auth.uid())
      )
    )
  )
);

drop policy if exists chat_conv_insert on public.chat_conversations;
create policy chat_conv_insert on public.chat_conversations
for insert to authenticated
with check (
  (
    user_id = (select auth.uid()) and (
      mentor_id is null
      or exists (
        select 1 from public.mentor_assignments ma
        where ma.user_id = chat_conversations.user_id and ma.mentor_id = chat_conversations.mentor_id
      )
    )
  )
  or (
    not is_ai and (
      (select public.is_admin())
      or (
        mentor_id = (select auth.uid())
        and exists (
          select 1 from public.mentor_assignments ma
          where ma.user_id = chat_conversations.user_id and ma.mentor_id = (select auth.uid())
        )
      )
    )
  )
);

drop policy if exists chat_conv_update_owner_or_assigned_mentor on public.chat_conversations;
create policy chat_conv_update_owner_or_assigned_mentor on public.chat_conversations
for update to authenticated
using (
  user_id = (select auth.uid())
  or (select public.is_admin())
  or (
    not is_ai and (
      mentor_id = (select auth.uid())
      or exists (
        select 1 from public.mentor_assignments ma
        where ma.user_id = chat_conversations.user_id and ma.mentor_id = (select auth.uid())
      )
    )
  )
);

-- The parent conversation's SELECT policy also controls access to its messages.
drop policy if exists chat_msg_select on public.chat_messages;
create policy chat_msg_select on public.chat_messages
for select to authenticated
using (
  exists (select 1 from public.chat_conversations cc where cc.id = chat_messages.conversation_id)
);

drop policy if exists chat_msg_insert on public.chat_messages;
create policy chat_msg_insert on public.chat_messages
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and exists (
    select 1 from public.chat_conversations cc
    where cc.id = chat_messages.conversation_id and (
      (chat_messages.sender_role = 'user' and cc.user_id = (select auth.uid()))
      or (
        chat_messages.sender_role = 'mentor' and not cc.is_ai and (
          cc.mentor_id = (select auth.uid())
          or exists (
            select 1 from public.mentor_assignments ma
            where ma.user_id = cc.user_id and ma.mentor_id = (select auth.uid())
          )
          or (select public.is_admin())
        )
      )
    )
  )
);

drop policy if exists chat_msg_delete_owner_or_assigned_mentor on public.chat_messages;
create policy chat_msg_delete_owner_or_assigned_mentor on public.chat_messages
for delete to authenticated
using (
  exists (
    select 1 from public.chat_conversations cc
    where cc.id = chat_messages.conversation_id and (
      cc.user_id = (select auth.uid())
      or (select public.is_admin())
      or (
        not cc.is_ai and (
          cc.mentor_id = (select auth.uid())
          or exists (
            select 1 from public.mentor_assignments ma
            where ma.user_id = cc.user_id and ma.mentor_id = (select auth.uid())
          )
        )
      )
    )
  )
);

drop policy if exists chat_msg_update_flag on public.chat_messages;
create policy chat_msg_update_flag on public.chat_messages
for update to authenticated
using ((select public.is_admin()));

revoke update on public.chat_messages from public, anon, authenticated;
revoke update (id, conversation_id, sender_id, sender_role, content, created_at)
  on public.chat_messages from public, anon, authenticated;
grant update (flagged, flag_reason) on public.chat_messages to authenticated, service_role;

create or replace function public.vf_save_ai_chat_message(p_conversation_id uuid, p_user_id uuid, p_content text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_message_id uuid;
begin
  -- Hold the verified owner and type stable through the insert.
  perform 1 from public.chat_conversations cc
  where cc.id = p_conversation_id and cc.user_id = p_user_id and cc.is_ai
  for share;
  if not found then
    raise no_data_found using message = 'AI conversation not found.';
  end if;

  insert into public.chat_messages(conversation_id, sender_id, sender_role, content)
  values (p_conversation_id, null, 'ai', p_content)
  returning id into v_message_id;
  return v_message_id;
end;
$$;

revoke all on function public.vf_save_ai_chat_message(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vf_save_ai_chat_message(uuid, uuid, text) to service_role;

commit;
