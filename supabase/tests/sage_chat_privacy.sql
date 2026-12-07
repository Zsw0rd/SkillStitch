-- The harness runs this regression only with disposable accounts.
begin;

insert into auth.users(id) values
  ('ce710000-0000-4000-8000-000000000001'),
  ('ce710000-0000-4000-8000-000000000002'),
  ('ce710000-0000-4000-8000-000000000003'),
  ('ce710000-0000-4000-8000-000000000004');
insert into public.admin_users(id, admin_role, display_name) values
  ('ce710000-0000-4000-8000-000000000002', 'mentor', 'Synthetic assigned mentor'),
  ('ce710000-0000-4000-8000-000000000003', 'admin', 'Synthetic administrator');
insert into public.mentor_assignments(mentor_id, user_id)
values ('ce710000-0000-4000-8000-000000000002', 'ce710000-0000-4000-8000-000000000001');
insert into public.chat_conversations(id, user_id, mentor_id, is_ai, title) values
  ('ce710000-0000-4000-8000-000000000011', 'ce710000-0000-4000-8000-000000000001',
   'ce710000-0000-4000-8000-000000000002', true, 'Synthetic Sage conversation'),
  ('ce710000-0000-4000-8000-000000000012', 'ce710000-0000-4000-8000-000000000001',
   null, false, 'Synthetic mentor conversation');

do $$
declare
  writer constant text := 'public.vf_save_ai_chat_message(uuid,uuid,text)';
begin
  if has_function_privilege('anon', writer, 'execute')
     or has_function_privilege('authenticated', writer, 'execute')
     or not has_function_privilege('service_role', writer, 'execute') then
    raise exception 'Incorrect trusted AI writer privileges';
  end if;
end $$;

set local role service_role;

do $$
declare
  learner constant uuid := 'ce710000-0000-4000-8000-000000000001';
  other_learner constant uuid := 'ce710000-0000-4000-8000-000000000004';
  ai_chat constant uuid := 'ce710000-0000-4000-8000-000000000011';
  mentor_chat constant uuid := 'ce710000-0000-4000-8000-000000000012';
  missing_chat constant uuid := 'ce710000-0000-4000-8000-000000000099';
  legacy_text constant text := repeat('a', 8001);
  saved uuid;
  target record;
begin
  saved := public.vf_save_ai_chat_message(ai_chat, learner, legacy_text);
  if not exists (
    select 1 from public.chat_messages
    where id = saved and conversation_id = ai_chat and sender_id is null
      and sender_role = 'ai' and content = legacy_text
  ) then
    raise exception 'AI writer did not retain provenance and content';
  end if;

  for target in select * from (values
    (ai_chat, other_learner), (mentor_chat, learner), (missing_chat, learner)
  ) as scope(conversation_id, user_id) loop
    begin
      perform public.vf_save_ai_chat_message(target.conversation_id, target.user_id, 'Synthetic out-of-scope response');
      raise exception 'AI writer accepted an out-of-scope conversation';
    exception when no_data_found then null;
    end;
  end loop;
  if (select count(*) from public.chat_messages where conversation_id in (ai_chat, mentor_chat)) <> 1 then
    raise exception 'An out-of-scope reply was stored';
  end if;
end $$;

reset role;
set local role authenticated;

do $$
declare
  learner constant uuid := 'ce710000-0000-4000-8000-000000000001';
  mentor constant uuid := 'ce710000-0000-4000-8000-000000000002';
  admin constant uuid := 'ce710000-0000-4000-8000-000000000003';
  ai_chat constant uuid := 'ce710000-0000-4000-8000-000000000011';
  mentor_chat constant uuid := 'ce710000-0000-4000-8000-000000000012';
  reserved_role text;
begin
  perform set_config('request.jwt.claim.sub', learner::text, true);
  insert into public.chat_messages(conversation_id, sender_id, sender_role, content) values
    (ai_chat, learner, 'user', 'Synthetic Sage question'),
    (mentor_chat, learner, 'user', 'Synthetic mentor question');
  if (select count(*) from public.chat_messages where conversation_id = ai_chat) <> 2 then
    raise exception 'Learner could not read both roles in their own Sage conversation';
  end if;

  foreach reserved_role in array array['ai', 'system'] loop
    begin
      insert into public.chat_messages(conversation_id, sender_id, sender_role, content)
      values (ai_chat, null, reserved_role, 'Synthetic browser reply');
      raise exception 'Browser could insert a reserved message role';
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.vf_save_ai_chat_message(ai_chat, learner, 'Synthetic browser call');
    raise exception 'Browser could execute the trusted AI writer';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', mentor::text, true);
  if exists (select 1 from public.chat_conversations where id = ai_chat)
     or exists (select 1 from public.chat_messages where conversation_id = ai_chat) then
    raise exception 'Assigned mentor could read Sage conversation data';
  end if;
  update public.chat_conversations set title = 'Synthetic denied title' where id = ai_chat;
  if found then
    raise exception 'Assigned mentor could update a Sage conversation';
  end if;
  delete from public.chat_messages where conversation_id = ai_chat;
  if found then
    raise exception 'Assigned mentor could delete a Sage message';
  end if;
  begin
    insert into public.chat_conversations(user_id, mentor_id, is_ai, title)
    values (learner, mentor, true, 'Synthetic denied Sage conversation');
    raise exception 'Mentor could create a foreign Sage conversation';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.chat_messages(conversation_id, sender_id, sender_role, content)
    values (ai_chat, mentor, 'mentor', 'Synthetic denied Sage message');
    raise exception 'Mentor could reply in a Sage conversation';
  exception when insufficient_privilege then null;
  end;

  insert into public.chat_conversations(user_id, mentor_id, is_ai, title)
  values (learner, mentor, false, 'Synthetic mentor-initiated conversation');
  insert into public.chat_messages(conversation_id, sender_id, sender_role, content)
  values (mentor_chat, mentor, 'mentor', 'Synthetic mentor reply');
  if (select count(*) from public.chat_messages where conversation_id = mentor_chat) <> 2 then
    raise exception 'Assigned mentor could not use the human conversation';
  end if;

  perform set_config('request.jwt.claim.sub', admin::text, true);
  if not exists (select 1 from public.chat_conversations where id = ai_chat) then
    raise exception 'Administrator moderation could not see the Sage conversation';
  end if;
  update public.chat_messages set flagged = true, flag_reason = 'Synthetic moderation'
  where conversation_id = ai_chat and sender_role = 'ai';
  if not found then
    raise exception 'Administrator moderation could not flag the Sage message';
  end if;
  begin
    update public.chat_messages set content = 'Synthetic denied edit' where conversation_id = ai_chat;
    raise exception 'Browser moderation could edit stored message content';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
