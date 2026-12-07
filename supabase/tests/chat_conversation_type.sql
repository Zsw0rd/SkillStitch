-- The harness runs this regression only with disposable accounts.
begin;

insert into auth.users(id) values
  ('cce10000-0000-4000-8000-000000000001'),
  ('cce10000-0000-4000-8000-000000000002');
insert into public.admin_users(id, admin_role, display_name)
values ('cce10000-0000-4000-8000-000000000002', 'mentor', 'Synthetic mentor');
insert into public.mentor_assignments(mentor_id, user_id)
values ('cce10000-0000-4000-8000-000000000002', 'cce10000-0000-4000-8000-000000000001');

set local role authenticated;

do $$
declare
  learner constant uuid := 'cce10000-0000-4000-8000-000000000001';
  mentor constant uuid := 'cce10000-0000-4000-8000-000000000002';
  ai_chat uuid;
  mentor_chat uuid;
  conversation uuid;
  rejected_constraint text;
begin
  perform set_config('request.jwt.claim.sub', learner::text, true);

  insert into public.chat_conversations(user_id, is_ai, title)
  values (learner, true, 'Synthetic AI conversation') returning id into strict ai_chat;
  insert into public.chat_conversations(user_id, is_ai, title)
  values (learner, false, 'Synthetic mentor conversation') returning id into strict mentor_chat;

  foreach conversation in array array[ai_chat, mentor_chat] loop
    begin
      update public.chat_conversations set is_ai = not is_ai where id = conversation;
      raise exception 'Expected conversation classification constraint';
    exception when check_violation then
      get stacked diagnostics rejected_constraint = constraint_name;
      if rejected_constraint is distinct from 'chat_conversations_is_ai_immutable' then
        raise;
      end if;
    end;
  end loop;

  update public.chat_conversations set is_ai = true, title = 'Synthetic renamed AI conversation'
  where id = ai_chat and is_ai;
  if not found then
    raise exception 'AI classification or no-op update was not preserved';
  end if;

  update public.chat_conversations set is_ai = false, clear_requested_by = learner
  where id = mentor_chat and not is_ai;
  if not found then
    raise exception 'Mentor classification or clear request was not preserved';
  end if;
  insert into public.chat_messages(conversation_id, sender_id, sender_role, content)
  values (mentor_chat, learner, 'user', 'Synthetic conversation message');

  perform set_config('request.jwt.claim.sub', mentor::text, true);
  update public.chat_conversations set mentor_id = mentor where id = mentor_chat and not is_ai;
  if not found then
    raise exception 'Assigned mentor could not attach to the conversation';
  end if;
  delete from public.chat_messages where conversation_id = mentor_chat;
  if not found then
    raise exception 'Assigned mentor could not clear the conversation messages';
  end if;
  update public.chat_conversations set clear_requested_by = null
  where id = mentor_chat and clear_requested_by = learner and mentor_id = mentor;
  if not found then
    raise exception 'Assigned mentor could not resolve the clear request';
  end if;
end $$;

rollback;
