-- LOCAL/CI ONLY. Verify executable result ownership and retry behavior.
begin;
do $verify$
declare
  learner uuid := gen_random_uuid();
  other_learner uuid := gen_random_uuid();
  attempt uuid := gen_random_uuid();
begin
  insert into auth.users(id) values (learner), (other_learner);

  assert not has_table_privilege('anon', 'public.practical_run_results', 'select'), 'Anonymous caller can read runs';
  assert not has_table_privilege('authenticated', 'public.practical_run_results', 'insert,update,delete'), 'Browser can write results';
  assert not has_table_privilege('service_role', 'public.practical_run_results', 'update'), 'Server can overwrite runs';

  execute 'set local role service_role';
  insert into public.practical_run_results(user_id,id,challenge_version,checks,checked_at)
    values (learner,attempt,'paid-order-rollup-v1',array[true,false],now());
  insert into public.practical_run_results(user_id,id,challenge_version,checks,checked_at)
    values (learner,attempt,'paid-order-rollup-v1',array[true,true],now())
    on conflict(user_id,id) do nothing;
  assert (select checks from public.practical_run_results where user_id=learner and id=attempt)=array[true,false],
    'Retry duplicated or overwrote a saved result';
  begin
    insert into public.practical_run_results(user_id,id,challenge_version,checks,checked_at)
      values (learner,gen_random_uuid(),'paid-order-rollup-v1',array[true,null],now());
    raise exception 'Invalid check values accepted';
  exception when check_violation then null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub',other_learner::text,true);
  execute 'set local role authenticated';
  assert (select count(*) from public.practical_run_results where id=attempt)=0, 'Another learner can read this result';
  reset role;
  perform set_config('request.jwt.claim.sub',learner::text,true);
  execute 'set local role authenticated';
  assert (select count(*) from public.practical_run_results where id=attempt)=1, 'Learner cannot read their own result';
  reset role;

  delete from public.profiles where id=learner;
  assert (select count(*) from public.practical_run_results where id=attempt)=0, 'Owner deletion must remove results';
end;
$verify$;
rollback;
