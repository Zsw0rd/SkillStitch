begin;

insert into auth.users (id) values ('2af70000-0000-4000-8000-000000000001'), ('2af70000-0000-4000-8000-000000000002');

do $$
declare
  learner uuid := '2af70000-0000-4000-8000-000000000001';
  other_learner uuid := '2af70000-0000-4000-8000-000000000002';
  claim uuid := gen_random_uuid();
  saved uuid;
  career_role uuid;
begin
  if not public.vf_reserve_billing_checkout(learner,'test','monthly',claim) then raise exception 'First checkout did not reserve'; end if;
  if public.vf_reserve_billing_checkout(learner,'test','yearly',gen_random_uuid()) then raise exception 'Duplicate checkout reserved'; end if;
  update public.billing_subscriptions set status = 'cancelled', paid_through = now() + interval '1 day' where user_id = learner;
  if (select revision from public.billing_subscriptions where user_id = learner) <> 1 then raise exception 'Checkout revision did not advance'; end if;
  if public.vf_reserve_billing_checkout(learner,'test','yearly',gen_random_uuid()) then raise exception 'Paid term allowed a second checkout'; end if;
  if not public.vf_reserve_billing_checkout(learner,'live','yearly',claim) then raise exception 'Test checkout blocked Live Mode'; end if;
  if public.vf_reserve_billing_checkout(learner,'test','yearly',gen_random_uuid()) then raise exception 'Test checkout replaced Live Mode'; end if;
  update public.billing_subscriptions set status = 'active', provider_subscription_id = 'sub_Example1', paid_through = now() + interval '1 day' where user_id = learner;

  begin
    delete from auth.users where id = learner;
    raise exception 'Active live mandate was detached';
  exception when check_violation then null;
  end;

  for i in 1..10 loop
    if not public.vf_consume_sage_budget(learner,10) then raise exception 'Free limit was consumed too early'; end if;
  end loop;
  if public.vf_consume_sage_budget(learner,10) then raise exception 'Free quota was exceeded'; end if;
  if not public.vf_consume_sage_budget(learner,100) then raise exception 'Upgrade failed to raise same-day quota'; end if;
  if not public.vf_consume_sage_budget(other_learner,10) then raise exception 'Sage quota leaked across owners'; end if;

  select id into career_role from public.roles order by name limit 1;
  update public.profiles set target_role_id = career_role, custom_target_role = 'First direction' where id = learner;
  if not public.vf_manage_saved_roadmap(learner,'live','save',null,'First') then raise exception 'Pro could not save active roadmap'; end if;
  select id into saved from public.saved_career_roadmaps where user_id = learner and label = 'First';
  update public.profiles set custom_target_role = 'Second direction' where id = learner;
  if not public.vf_manage_saved_roadmap(learner,'live','save',null,'Second') then raise exception 'Pro could not save a second roadmap'; end if;
  if not public.vf_manage_saved_roadmap(learner,'live','activate',saved) then raise exception 'Pro could not switch to a saved roadmap'; end if;
  if (select custom_target_role from public.profiles where id = learner) is distinct from 'First direction' then raise exception 'Restoring roadmap did not restore its goal'; end if;
  begin
    perform public.vf_manage_saved_roadmap(other_learner,'live','activate',saved);
    raise exception 'Free account could activate a saved roadmap';
  exception when insufficient_privilege then null;
  end;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '2af70000-0000-4000-8000-000000000002', true);
do $$
begin
  if (select count(user_id) from public.billing_subscriptions) <> 0 then raise exception 'Other learner can see billing'; end if;
  if (select count(*) from public.saved_career_roadmaps) <> 0 then raise exception 'Other learner can see saved roadmap'; end if;
  if has_column_privilege('public.billing_subscriptions','provider_subscription_id','select') then raise exception 'Provider identifier is readable by authenticated role'; end if;
  if has_function_privilege('public.vf_reserve_billing_checkout(uuid,text,text,uuid)','execute') then raise exception 'Authenticated role can reserve a billing row directly'; end if;
end $$;
select set_config('request.jwt.claim.sub', '2af70000-0000-4000-8000-000000000001', true);
do $$
begin
  if (select count(paid_through) from public.billing_subscriptions) <> 1 then raise exception 'Learner cannot check own entitlement'; end if;
  if (select count(*) from public.saved_career_roadmaps) <> 2 then raise exception 'Learner cannot view own saved roadmaps'; end if;
end $$;
reset role;

update public.billing_subscriptions set status = 'cancelled' where user_id = '2af70000-0000-4000-8000-000000000001';
delete from auth.users where id = '2af70000-0000-4000-8000-000000000001';

rollback;
