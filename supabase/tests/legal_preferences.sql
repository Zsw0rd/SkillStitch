begin;

insert into auth.users(id, raw_app_meta_data, raw_user_meta_data) values
  ('b6000000-0000-4000-8000-000000000001', '{"provider":"email"}', '{"terms_version":"2026-12-06","age_18_confirmed":true,"accepted_at":"2000-01-01"}'),
  ('b6000000-0000-4000-8000-000000000002', '{"provider":"google"}', '{"terms_version":"2026-12-06","age_18_confirmed":true}'),
  ('b6000000-0000-4000-8000-000000000003', '{"provider":"email"}', '{"terms_version":"2026-12-06","age_18_confirmed":"true"}');
update auth.users set raw_user_meta_data = '{"terms_version":"2026-12-06","age_18_confirmed":true}'
where id = 'b6000000-0000-4000-8000-000000000003';
insert into public.chat_conversations(id, user_id, is_ai) values
  ('b6000000-0000-4000-8000-000000000010', 'b6000000-0000-4000-8000-000000000002', false);

do $$ begin
  if (select count(*) from public.legal_terms_acceptances where user_id::text like 'b6000000-%') <> 1 then
    raise exception 'Only the initial proper email signup confirms terms';
  end if;
  if (select accepted_at from public.legal_terms_acceptances where user_id = 'b6000000-0000-4000-8000-000000000001') < transaction_timestamp() then
    raise exception 'Client-controlled signup timestamp was trusted';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b6000000-0000-4000-8000-000000000002', true);
do $$ begin
  if exists (select 1 from public.legal_terms_acceptances) then raise exception 'Other user terms visible'; end if;
  begin
    update public.chat_conversations set is_ai = true where id = 'b6000000-0000-4000-8000-000000000010';
    raise exception 'Human chat was relabelled for AI processing';
  exception when check_violation then null; end;
  update public.chat_conversations set title = 'Ordinary update' where id = 'b6000000-0000-4000-8000-000000000010';
  if not found then raise exception 'Existing authorized chat update stopped working'; end if;
  begin
    perform public.vf_set_external_ai_consent('2026-12-06', true);
    raise exception 'Consent bypassed terms precondition';
  exception when insufficient_privilege then null; end;
  begin
    perform public.vf_accept_learner_terms('stale', true);
    raise exception 'Stale version accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.vf_accept_learner_terms('2026-12-06', false);
    raise exception 'Missing adulthood affirmation accepted';
  exception when invalid_parameter_value then null; end;
end $$;
select public.vf_accept_learner_terms('2026-12-06', true);
select public.vf_accept_learner_terms('2026-12-06', true);
select public.vf_set_external_ai_consent('2026-12-06', true);
do $$ begin
  if (select count(*) from public.legal_terms_acceptances) <> 1 then raise exception 'Acceptance must be idempotent'; end if;
  if (select withdrawn_at from public.legal_ai_consents) is not null or (select count(*) from public.legal_ai_consents) <> 1 then
    raise exception 'Consent was not granted';
  end if;
  begin
    update public.legal_terms_acceptances set accepted_at = '2000-01-01';
    raise exception 'Authenticated user changed acceptance evidence directly';
  exception when insufficient_privilege then null; end;
end $$;
select public.vf_set_external_ai_consent('2026-12-06', false);
do $$ begin
  if (select withdrawn_at from public.legal_ai_consents) is null then raise exception 'Withdrawal missing'; end if;
end $$;
select set_config('request.jwt.claim.sub', 'b6000000-0000-4000-8000-000000000001', true);
do $$ begin
  if exists (select 1 from public.legal_ai_consents) then raise exception 'Other user consent visible'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
  begin
    perform public.vf_accept_learner_terms('2026-12-06', true);
    raise exception 'Anonymous terms RPC callable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.vf_set_external_ai_consent('2026-12-06', false);
    raise exception 'Anonymous consent RPC callable';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
