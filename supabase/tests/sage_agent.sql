-- LOCAL/CI ONLY. Sage agent: privileges, RLS, evidence outbox, plans, tasks, jobs, budgets and scheduler.
-- Synthetic users only; everything (including the singleton runtime config change) is rolled back.
-- Cross-transaction behaviour (one outbox job per committed transaction, real concurrency) lives in
-- scripts/test-database.py because this file is a single transaction.
begin;

create function pg_temp.u(n integer) returns uuid language sql immutable as $$
  select ('a9e70000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.task(p_key text, p_date date, p_extra jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select jsonb_build_object('key', p_key, 'kind', 'learn', 'skill_name', 'Synthetic skill', 'title', 'Task ' || p_key,
    'scheduled_date', p_date, 'minutes', 20, 'priority', 1, 'reason', 'Synthetic reason') || coalesce(p_extra, '{}'::jsonb)
$$;

insert into auth.users (id) select pg_temp.u(n) from generate_series(1, 60) n;

-- ---------------------------------------------------------------------------------------------
-- 1. Privileges
-- ---------------------------------------------------------------------------------------------
do $$
declare
  v_role text;
  v_table text;
  v_fn record;
  v_rpc_count integer := 0;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    foreach v_table in array array['agent_runtime_config','agent_profiles','agent_goals','agent_plans','agent_plan_tasks','agent_memory',
      'agent_actions','agent_notifications','agent_jobs','agent_usage_global','agent_usage_daily','agent_model_calls'] loop
      if has_any_column_privilege(v_role, 'public.' || v_table, 'insert,update') then
        raise exception '% can insert/update (table or column level) on %', v_role, v_table;
      end if;
      if has_table_privilege(v_role, 'public.' || v_table, 'delete,truncate,references,trigger') then
        raise exception '% has delete/truncate/references/trigger on %', v_role, v_table;
      end if;
      if v_role = 'anon' and has_any_column_privilege(v_role, 'public.' || v_table, 'select') then
        raise exception 'anon can select from %', v_table;
      end if;
    end loop;
  end loop;

  foreach v_table in array array['agent_jobs','agent_runtime_config','agent_usage_global','agent_model_calls'] loop
    if has_any_column_privilege('authenticated', 'public.' || v_table, 'select') then
      raise exception 'authenticated can select from %', v_table;
    end if;
  end loop;
  foreach v_table in array array['agent_profiles','agent_goals','agent_plans','agent_plan_tasks','agent_memory','agent_notifications','agent_usage_daily'] loop
    if not has_table_privilege('authenticated', 'public.' || v_table, 'select') then
      raise exception 'authenticated cannot read own rows of %', v_table;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.agent_actions', 'undo', 'select') then
    raise exception 'authenticated can select agent_actions.undo';
  end if;
  if not has_column_privilege('authenticated', 'public.agent_actions', 'summary', 'select') then
    raise exception 'authenticated cannot select agent_actions.summary';
  end if;

  for v_fn in select p.oid::regprocedure as sig, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'vf\_agent\_%' loop
    if has_function_privilege('anon', v_fn.sig, 'execute') then raise exception 'anon can execute %', v_fn.sig; end if;
    if has_function_privilege('authenticated', v_fn.sig, 'execute') then raise exception 'authenticated can execute %', v_fn.sig; end if;
    if v_fn.proname not in ('vf_agent_touch_row', 'vf_agent_capture_evidence') then
      v_rpc_count := v_rpc_count + 1;
      if not has_function_privilege('service_role', v_fn.sig, 'execute') then raise exception 'service_role cannot execute %', v_fn.sig; end if;
    end if;
  end loop;
  if v_rpc_count <> 10 then raise exception 'Expected 10 service RPCs, found %', v_rpc_count; end if;
  if not has_table_privilege('service_role', 'public.agent_jobs', 'select,insert,update,delete') then raise exception 'service_role cannot manage agent_jobs'; end if;
end $$;

-- Behavioural proof under the real roles.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a9e70000-0000-4000-8000-000000000001', true);
do $$
declare
  v_table text;
  v_blocked boolean;
begin
  foreach v_table in array array['agent_jobs','agent_runtime_config','agent_usage_global','agent_model_calls'] loop
    v_blocked := false;
    begin
      execute format('select count(*) from public.%I', v_table);
    exception when insufficient_privilege then v_blocked := true; end;
    if not v_blocked then raise exception 'authenticated could read %', v_table; end if;
  end loop;

  v_blocked := false;
  begin perform undo from public.agent_actions; exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'authenticated could read agent_actions.undo'; end if;
  perform summary from public.agent_actions;

  v_blocked := false;
  begin
    insert into public.agent_profiles(user_id) values ('a9e70000-0000-4000-8000-000000000001');
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'authenticated could insert agent_profiles'; end if;

  v_blocked := false;
  begin update public.agent_plan_tasks set status = 'done'; exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'authenticated could update agent_plan_tasks'; end if;

  v_blocked := false;
  begin delete from public.agent_notifications; exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'authenticated could delete agent_notifications'; end if;

  v_blocked := false;
  begin
    perform public.vf_agent_enqueue('a9e70000-0000-4000-8000-000000000001', 'replan', 'authenticated-direct');
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'authenticated could call vf_agent_enqueue'; end if;

  v_blocked := false;
  begin
    perform public.vf_agent_replace_plan('a9e70000-0000-4000-8000-000000000001', 0, current_date, 7, '{}', 'x', 'user', '[]', '{}', '{}');
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'authenticated could call vf_agent_replace_plan'; end if;
end $$;
reset role;

set local role anon;
do $$
declare v_blocked boolean := false;
begin
  begin perform count(*) from public.agent_profiles; exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'anon could read agent_profiles'; end if;
  v_blocked := false;
  begin perform public.vf_agent_claim_jobs('anon-worker', 1, 60); exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'anon could claim jobs'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------------------------
-- 2. RLS isolation
-- ---------------------------------------------------------------------------------------------
do $$
declare
  v_user uuid;
  v_plan uuid;
begin
  foreach v_user in array array[pg_temp.u(1), pg_temp.u(2)] loop
    insert into public.agent_profiles(user_id) values (v_user);
    insert into public.agent_goals(user_id, title, kind, created_by) values (v_user, 'Synthetic goal', 'skill', 'user');
    insert into public.agent_plans(user_id, version, status, start_date, horizon_days, reason, created_by)
      values (v_user, 1, 'active', date '2030-01-10', 7, 'Synthetic', 'system') returning id into v_plan;
    insert into public.agent_plan_tasks(plan_id, user_id, task_key, kind, skill_name, title, scheduled_date, minutes, reason)
      values (v_plan, v_user, 'rls', 'learn', 'Synthetic skill', 'Synthetic task', date '2030-01-10', 20, 'Synthetic');
    insert into public.agent_memory(user_id, kind, key, value, source) values (v_user, 'preference', 'pace', '{"v":1}', 'user');
    insert into public.agent_actions(user_id, tool, summary, status, initiated_by, channel, undo, idempotency_key)
      values (v_user, 'move_task', 'Synthetic action', 'executed', 'agent', 'chat', '{"secret":1}', 'rls-idempotency-' || v_user::text);
    insert into public.agent_notifications(user_id, kind, title, body, dedupe_key) values (v_user, 'system', 'Synthetic', 'Synthetic body', 'rls');
    insert into public.agent_usage_daily(user_id, day) values (v_user, current_date);
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a9e70000-0000-4000-8000-000000000001', true);
do $$
declare
  v_table text;
  v_own integer;
  v_foreign integer;
begin
  foreach v_table in array array['agent_profiles','agent_goals','agent_plans','agent_plan_tasks','agent_memory','agent_notifications','agent_usage_daily'] loop
    execute format('select count(*) from public.%I', v_table) into v_own;
    execute format('select count(*) from public.%I where user_id = %L', v_table, 'a9e70000-0000-4000-8000-000000000002') into v_foreign;
    if v_own <> 1 or v_foreign <> 0 then raise exception 'RLS leak on %: visible %, foreign %', v_table, v_own, v_foreign; end if;
    execute format('select count(*) from public.%I where user_id = %L', v_table, 'a9e70000-0000-4000-8000-000000000001') into v_own;
    if v_own <> 1 then raise exception 'Learner A cannot see own row in %', v_table; end if;
  end loop;
  select count(id), count(id) filter (where user_id = 'a9e70000-0000-4000-8000-000000000002') into v_own, v_foreign from public.agent_actions;
  if v_own <> 1 or v_foreign <> 0 then raise exception 'RLS leak on agent_actions: visible %, foreign %', v_own, v_foreign; end if;
  if (select summary from public.agent_actions) <> 'Synthetic action' then raise exception 'Learner cannot read own action summary'; end if;
end $$;
-- Learner B sees exactly the mirror image, and a token without a subject sees nothing.
select set_config('request.jwt.claim.sub', 'a9e70000-0000-4000-8000-000000000002', true);
do $$
begin
  if (select count(*) from public.agent_goals where user_id = 'a9e70000-0000-4000-8000-000000000001') <> 0 then raise exception 'B sees A goals'; end if;
  if (select count(id) from public.agent_actions where user_id = 'a9e70000-0000-4000-8000-000000000001') <> 0 then raise exception 'B sees A actions'; end if;
end $$;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  if (select count(*) from public.agent_profiles) <> 0 or (select count(*) from public.agent_plan_tasks) <> 0 then raise exception 'Subject-less authenticated session can read agent rows'; end if;
end $$;
reset role;
delete from public.agent_profiles;
delete from public.agent_actions;
delete from public.agent_plans;

-- ---------------------------------------------------------------------------------------------
-- 3. Timezone trigger and revision counter
-- ---------------------------------------------------------------------------------------------
do $$
declare
  v_user uuid := pg_temp.u(10);
  v_failed boolean := false;
begin
  begin
    insert into public.agent_profiles(user_id, timezone) values (v_user, 'Not/AZone');
  exception when invalid_parameter_value then v_failed := true; end;
  if not v_failed then raise exception 'Unsupported timezone was accepted on insert'; end if;
  if exists (select 1 from public.agent_profiles where user_id = v_user) then raise exception 'Rejected insert left a row'; end if;

  insert into public.agent_profiles(user_id, timezone) values (v_user, 'Asia/Kolkata');
  if (select revision from public.agent_profiles where user_id = v_user) <> 0 then raise exception 'Initial revision is not 0'; end if;
  update public.agent_profiles set allow_notifications = false where user_id = v_user;
  if (select revision from public.agent_profiles where user_id = v_user) <> 1 then raise exception 'Revision did not increment to 1'; end if;
  update public.agent_profiles set horizon_days = 5 where user_id = v_user;
  if (select revision from public.agent_profiles where user_id = v_user) <> 2 then raise exception 'Revision did not increment to 2'; end if;

  v_failed := false;
  begin
    update public.agent_profiles set timezone = 'Mars/Olympus' where user_id = v_user;
  exception when invalid_parameter_value then v_failed := true; end;
  if not v_failed then raise exception 'Unsupported timezone was accepted on update'; end if;
  if (select timezone from public.agent_profiles where user_id = v_user) <> 'Asia/Kolkata' then raise exception 'Timezone changed after rejected update'; end if;
end $$;
delete from public.agent_profiles;

-- ---------------------------------------------------------------------------------------------
-- 4. Evidence outbox
-- ---------------------------------------------------------------------------------------------
delete from public.agent_jobs;
update public.agent_runtime_config set enabled = true, llm_enabled = false;
do $$
declare
  v_skills uuid[];
  v_user uuid;
  v_role uuid;
  v_course uuid;
  v_job public.agent_jobs;
  v_result jsonb;
  v_grade jsonb;
  v_submission uuid := gen_random_uuid();
begin
  select array_agg(id) into v_skills from (select id from public.skills order by name limit 3) s;
  if cardinality(v_skills) < 3 then raise exception 'Fixture needs at least 3 skills'; end if;

  -- (a) enabled + active profile: many writes in one transaction -> exactly one job.
  v_user := pg_temp.u(11);
  insert into public.agent_profiles(user_id) values (v_user);
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at)
    select v_user, s, 10, now() from unnest(v_skills) s
    on conflict (user_id, skill_id) do update set score = excluded.score;
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at)
    select v_user, s, 55, now() from unnest(v_skills) s
    on conflict (user_id, skill_id) do update set score = excluded.score;
  update public.user_skill_scores set score = 70 where user_id = v_user;
  if (select count(*) from public.agent_jobs where user_id = v_user and kind = 'evidence_changed') <> 1 then
    raise exception 'Expected exactly one evidence_changed job for a multi-row transaction, found %',
      (select count(*) from public.agent_jobs where user_id = v_user and kind = 'evidence_changed');
  end if;
  select * into v_job from public.agent_jobs where user_id = v_user and kind = 'evidence_changed';
  if v_job.status <> 'queued' or v_job.run_after <= clock_timestamp() or v_job.payload->>'source' <> 'user_skill_scores' then
    raise exception 'Evidence job is not a delayed queued outbox row (status %, payload %)', v_job.status, v_job.payload;
  end if;
  if exists (select 1 from public.vf_agent_claim_jobs('outbox-worker', 10, 60) c where c.id = v_job.id) then
    raise exception 'Evidence job was claimable before its debounce delay';
  end if;

  -- (b) config disabled -> no job.
  update public.agent_runtime_config set enabled = false;
  v_user := pg_temp.u(12);
  insert into public.agent_profiles(user_id) values (v_user);
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at) values (v_user, v_skills[1], 40, now());
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Job enqueued while agent disabled'; end if;
  update public.agent_runtime_config set enabled = true;

  -- (c) paused / disabled profile and (d) no profile -> no job.
  v_user := pg_temp.u(13);
  insert into public.agent_profiles(user_id, status) values (v_user, 'paused');
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at) values (v_user, v_skills[1], 40, now());
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Job enqueued for a paused profile'; end if;
  v_user := pg_temp.u(14);
  insert into public.agent_profiles(user_id, status) values (v_user, 'disabled');
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at) values (v_user, v_skills[1], 40, now());
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Job enqueued for a disabled profile'; end if;
  v_user := pg_temp.u(15);
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at) values (v_user, v_skills[1], 40, now());
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Job enqueued for a learner without a profile'; end if;
  if (select score from public.user_skill_scores where user_id = v_user) <> 40 then raise exception 'Skill write lost when agent has no profile'; end if;

  -- (e) resource completion: false->true enqueues once; true->true does not.
  v_user := pg_temp.u(16);
  insert into public.agent_profiles(user_id) values (v_user);
  insert into public.roadmap_courses(user_id, skill_id, title, type, completed) values (v_user, v_skills[1], 'Synthetic course', 'course', false) returning id into v_course;
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Inserting an uncompleted resource enqueued a job'; end if;
  update public.roadmap_courses set title = 'Renamed' where id = v_course;
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Unrelated resource update enqueued a job'; end if;
  update public.roadmap_courses set completed = true where id = v_course;
  if (select count(*) from public.agent_jobs where user_id = v_user and kind = 'resource_completed') <> 1 then raise exception 'Completion did not enqueue resource_completed'; end if;
  delete from public.agent_jobs where user_id = v_user;
  update public.roadmap_courses set completed = true where id = v_course;
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'true->true completion enqueued a job'; end if;

  -- (f) practical run result.
  v_user := pg_temp.u(17);
  insert into public.agent_profiles(user_id) values (v_user);
  insert into public.practical_run_results(user_id, id, challenge_version, checks, checked_at)
    values (v_user, gen_random_uuid(), 'paid-order-rollup-v1', array[true, false], now());
  if (select count(*) from public.agent_jobs where user_id = v_user and kind = 'practical_completed') <> 1 then raise exception 'Practical result did not enqueue practical_completed'; end if;

  -- (g) grading still succeeds for a learner with an active profile and enqueues one job.
  v_user := pg_temp.u(18);
  insert into public.agent_profiles(user_id) values (v_user);
  v_grade := jsonb_build_object('assessmentId', v_submission, 'metadata', jsonb_build_object('purpose', 'practice', 'difficulty', 2),
    'correct', 1, 'total', 1, 'score', 100, 'review', '[]'::jsonb,
    'skills', jsonb_build_array(jsonb_build_object('skill_id', v_skills[1], 'skill_name', 'Synthetic', 'correct', 1, 'total', 1, 'score', 100)));
  v_result := public.vf_commit_assessment(v_submission, v_user, v_grade, '{"q":0}');
  if (v_result->>'xp_total')::integer <> 33 then raise exception 'Grading result changed by the agent trigger: %', v_result; end if;
  if (select score from public.user_skill_scores where user_id = v_user and skill_id = v_skills[1]) <> 100 then raise exception 'Grading did not store the score'; end if;
  if (select count(*) from public.agent_jobs where user_id = v_user and kind = 'evidence_changed') <> 1 then
    raise exception 'Grading did not enqueue exactly one evidence_changed job, found %', (select count(*) from public.agent_jobs where user_id = v_user and kind = 'evidence_changed');
  end if;
end $$;

-- A capture failure must never break the learner write.
do $$
declare v_user uuid := pg_temp.u(19); v_skill uuid;
begin
  select id into v_skill from public.skills order by name limit 1;
  insert into public.agent_profiles(user_id) values (v_user);
  alter table public.agent_jobs add constraint sage_test_reject check (kind = 'never') not valid;
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at) values (v_user, v_skill, 12, now());
  alter table public.agent_jobs drop constraint sage_test_reject;
  if (select score from public.user_skill_scores where user_id = v_user) <> 12 then raise exception 'Outbox failure blocked the skill write'; end if;
  if exists (select 1 from public.agent_jobs where user_id = v_user) then raise exception 'Failed outbox insert left a job'; end if;
end $$;
delete from public.agent_profiles;
delete from public.agent_jobs;

-- ---------------------------------------------------------------------------------------------
-- 5. vf_agent_replace_plan
-- ---------------------------------------------------------------------------------------------
do $$
declare
  a uuid := pg_temp.u(20);
  b uuid := pg_temp.u(21);
  v_start date := date '2030-01-10';
  v_own_course uuid;
  v_other_course uuid;
  v_tasks jsonb;
  v_result jsonb;
  v_plan1 uuid;
  v_plan2 uuid;
  v_other_task uuid;
  v_own_task uuid;
  v_raised boolean;
  v_task_a uuid;
  v_task_c uuid;
begin
  insert into public.agent_profiles(user_id) values (a);
  insert into public.roadmap_courses(user_id, title, type) values (a, 'Own resource', 'course') returning id into v_own_course;
  insert into public.roadmap_courses(user_id, title, type) values (b, 'Other resource', 'course') returning id into v_other_course;

  -- First plan through the real service role.
  v_tasks := jsonb_build_array(pg_temp.task('a', v_start), pg_temp.task('b', v_start + 1), pg_temp.task('c', v_start + 4),
    pg_temp.task('d', v_start + 5, jsonb_build_object('resource_id', v_own_course)), pg_temp.task('e', v_start + 6));
  execute 'set local role service_role';
  v_result := public.vf_agent_replace_plan(a, 0, v_start, 7, '{"focus":"synthetic"}', 'First plan', 'system', v_tasks, '{}', '{}', null);
  execute 'reset role';
  if not (v_result->>'ok')::boolean or (v_result->>'version')::integer <> 1 or (v_result->>'tasks')::integer <> 5 then
    raise exception 'First plan failed: %', v_result;
  end if;
  v_plan1 := (v_result->>'plan_id')::uuid;
  if (select last_planned_on from public.agent_profiles where user_id = a) is distinct from v_start then raise exception 'Profile last_planned_on not updated'; end if;

  -- Stale expected_version.
  v_result := public.vf_agent_replace_plan(a, 0, v_start, 7, '{}', 'Stale', 'system', v_tasks, '{}', '{}', null);
  if (v_result->>'ok')::boolean or v_result->>'reason' <> 'conflict' or (v_result->>'version')::integer <> 1 then raise exception 'Stale version not rejected: %', v_result; end if;
  if (select count(*) from public.agent_plans where user_id = a) <> 1 then raise exception 'Conflict created a plan'; end if;
  v_result := public.vf_agent_replace_plan(a, 5, v_start, 7, '{}', 'Ahead', 'system', v_tasks, '{}', '{}', null);
  if (v_result->>'ok')::boolean then raise exception 'Future expected version accepted'; end if;

  -- Learner marks one task done; it must survive supersession.
  select id into v_task_c from public.agent_plan_tasks where plan_id = v_plan1 and task_key = 'c';
  select id into v_task_a from public.agent_plan_tasks where plan_id = v_plan1 and task_key = 'a';
  if not (public.vf_agent_set_task_status(a, v_task_c, 'done')->>'ok')::boolean then raise exception 'Could not mark task done'; end if;

  -- Supersede: new plan starts two days later.
  v_tasks := jsonb_build_array(pg_temp.task('n1', v_start + 2), pg_temp.task('n2', v_start + 3), pg_temp.task('n3', v_start + 8));
  v_result := public.vf_agent_replace_plan(a, 1, v_start + 2, 7, '{}', 'Second plan', 'agent', v_tasks, '{}', '{}', null);
  if not (v_result->>'ok')::boolean or (v_result->>'version')::integer <> 2 then raise exception 'Second plan failed: %', v_result; end if;
  v_plan2 := (v_result->>'plan_id')::uuid;
  if (select count(*) from public.agent_plans where user_id = a and status = 'active') <> 1 then raise exception 'More than one active plan'; end if;
  if (select status from public.agent_plans where id = v_plan1) <> 'superseded' then raise exception 'Previous plan not superseded'; end if;
  if (select status from public.agent_plan_tasks where plan_id = v_plan1 and task_key = 'a') <> 'missed'
    or (select status from public.agent_plan_tasks where plan_id = v_plan1 and task_key = 'b') <> 'missed' then
    raise exception 'Pending tasks before the new start date were not marked missed';
  end if;
  if (select status from public.agent_plan_tasks where plan_id = v_plan1 and task_key = 'd') <> 'cancelled'
    or (select status from public.agent_plan_tasks where plan_id = v_plan1 and task_key = 'e') <> 'cancelled' then
    raise exception 'Pending tasks on/after the new start date were not cancelled';
  end if;
  if (select status from public.agent_plan_tasks where id = v_task_c) <> 'done' then raise exception 'Done task was altered by supersession'; end if;
  if (select last_planned_on from public.agent_profiles where user_id = a) is distinct from v_start + 2 then raise exception 'last_planned_on not advanced'; end if;

  -- Other learner has a plan with a task (carry-over target).
  v_result := public.vf_agent_replace_plan(b, 0, v_start, 7, '{}', 'Other plan', 'system', jsonb_build_array(pg_temp.task('b1', v_start)), '{}', '{}', null);
  if not (v_result->>'ok')::boolean then raise exception 'Other learner plan failed'; end if;
  select id into v_other_task from public.agent_plan_tasks where user_id = b;

  -- Foreign resource.
  v_raised := false;
  begin
    perform public.vf_agent_replace_plan(a, 2, v_start + 2, 7, '{}', 'Foreign resource', 'agent',
      jsonb_build_array(pg_temp.task('x', v_start + 2, jsonb_build_object('resource_id', v_other_course))), '{}', '{}', null);
  exception when insufficient_privilege then v_raised := true; end;
  if not v_raised then raise exception 'Foreign resource_id accepted'; end if;

  -- Foreign carried_from_task_id.
  v_raised := false;
  begin
    perform public.vf_agent_replace_plan(a, 2, v_start + 2, 7, '{}', 'Foreign carry', 'agent',
      jsonb_build_array(pg_temp.task('x', v_start + 2, jsonb_build_object('carried_from_task_id', v_other_task))), '{}', '{}', null);
  exception when insufficient_privilege then v_raised := true; end;
  if not v_raised then raise exception 'Foreign carried_from_task_id accepted'; end if;

  -- Outside the horizon (after the end and before the start).
  v_raised := false;
  begin
    perform public.vf_agent_replace_plan(a, 2, v_start + 2, 7, '{}', 'Late', 'agent', jsonb_build_array(pg_temp.task('x', v_start + 9)), '{}', '{}', null);
  exception when insufficient_privilege then v_raised := true; end;
  if not v_raised then raise exception 'Task after the horizon accepted'; end if;
  v_raised := false;
  begin
    perform public.vf_agent_replace_plan(a, 2, v_start + 2, 7, '{}', 'Early', 'agent', jsonb_build_array(pg_temp.task('x', v_start + 1)), '{}', '{}', null);
  exception when insufficient_privilege then v_raised := true; end;
  if not v_raised then raise exception 'Task before the start date accepted'; end if;

  -- More than 60 tasks.
  v_raised := false;
  begin
    select jsonb_agg(pg_temp.task('k' || i, v_start + 2 + (i % 7))) into v_tasks from generate_series(1, 61) i;
    perform public.vf_agent_replace_plan(a, 2, v_start + 2, 7, '{}', 'Too many', 'agent', v_tasks, '{}', '{}', null);
  exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'More than 60 tasks accepted'; end if;

  -- None of the rejected calls changed anything.
  if (select count(*) from public.agent_plans where user_id = a) <> 2
    or (select version from public.agent_plans where user_id = a and status = 'active') <> 2
    or (select count(*) from public.agent_plan_tasks where plan_id = v_plan2 and status = 'pending') <> 3 then
    raise exception 'A rejected plan left side effects';
  end if;

  -- Own carry-over and exactly 60 tasks are fine.
  select id into v_own_task from public.agent_plan_tasks where plan_id = v_plan2 and task_key = 'n1';
  v_result := public.vf_agent_replace_plan(a, 2, v_start + 2, 7, '{}', 'Carry', 'agent',
    jsonb_build_array(pg_temp.task('n1', v_start + 3, jsonb_build_object('carried_from_task_id', v_own_task, 'reschedule_count', 1, 'resource_id', v_own_course))),
    array[v_own_task], '{}', null);
  if not (v_result->>'ok')::boolean or (v_result->>'version')::integer <> 3 or (v_result->>'closed_tasks')::integer <> 3 then raise exception 'Own carry-over failed: %', v_result; end if;
  select jsonb_agg(pg_temp.task('k' || i, v_start + 2 + (i % 7))) into v_tasks from generate_series(1, 60) i;
  v_result := public.vf_agent_replace_plan(a, 3, v_start + 2, 7, '{}', 'Sixty', 'agent', v_tasks, '{}', '{}', null);
  if not (v_result->>'ok')::boolean or (v_result->>'tasks')::integer <> 60 then raise exception 'Sixty tasks rejected: %', v_result; end if;
  if (select count(*) from public.agent_plans where user_id = a and status = 'active') <> 1 then raise exception 'Active plan invariant broken'; end if;
  begin
    insert into public.agent_plans(user_id, version, status, start_date, horizon_days, reason, created_by)
      values (a, 99, 'active', v_start, 7, 'Second active', 'system');
    raise exception 'Database allowed two active plans';
  exception when unique_violation then null; end;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. vf_agent_set_task_status
-- ---------------------------------------------------------------------------------------------
do $$
declare
  a uuid := pg_temp.u(22);
  b uuid := pg_temp.u(23);
  v_start date := date '2030-01-10';
  v_result jsonb;
  v_plan uuid;
  v_t1 uuid;
  v_t2 uuid;
  v_t3 uuid;
  v_raised boolean;
begin
  v_result := public.vf_agent_replace_plan(a, 0, v_start, 7, '{}', 'Plan', 'system',
    jsonb_build_array(pg_temp.task('t1', v_start), pg_temp.task('t2', v_start + 1), pg_temp.task('t3', v_start + 2)), '{}', '{}', null);
  v_plan := (v_result->>'plan_id')::uuid;
  perform public.vf_agent_replace_plan(b, 0, v_start, 7, '{}', 'Other', 'system', jsonb_build_array(pg_temp.task('t1', v_start)), '{}', '{}', null);
  select id into v_t1 from public.agent_plan_tasks where plan_id = v_plan and task_key = 't1';
  select id into v_t2 from public.agent_plan_tasks where plan_id = v_plan and task_key = 't2';
  select id into v_t3 from public.agent_plan_tasks where plan_id = v_plan and task_key = 't3';

  v_result := public.vf_agent_set_task_status(a, v_t1, 'done');
  if not (v_result->>'ok')::boolean or v_result->>'status' <> 'done' or (select completed_at from public.agent_plan_tasks where id = v_t1) is null then raise exception 'Mark done failed: %', v_result; end if;
  v_result := public.vf_agent_set_task_status(a, v_t1, 'skipped');
  if not (v_result->>'ok')::boolean or (select completed_at from public.agent_plan_tasks where id = v_t1) is not null then raise exception 'Mark skipped failed or kept completed_at'; end if;
  v_result := public.vf_agent_set_task_status(a, v_t1, 'pending');
  if not (v_result->>'ok')::boolean or (select status from public.agent_plan_tasks where id = v_t1) <> 'pending' then raise exception 'Mark pending failed'; end if;

  -- Another learner cannot touch it.
  v_result := public.vf_agent_set_task_status(b, v_t1, 'done');
  if (v_result->>'ok')::boolean or (select status from public.agent_plan_tasks where id = v_t1) <> 'pending' then raise exception 'Cross-learner status change accepted'; end if;
  v_result := public.vf_agent_set_task_status(a, gen_random_uuid(), 'done');
  if (v_result->>'ok')::boolean then raise exception 'Unknown task accepted'; end if;

  -- Invalid status values.
  v_raised := false;
  begin perform public.vf_agent_set_task_status(a, v_t1, 'missed'); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Status missed accepted'; end if;
  v_raised := false;
  begin perform public.vf_agent_set_task_status(a, v_t1, null); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Null status accepted'; end if;
  v_raised := false;
  begin perform public.vf_agent_set_task_status(a, v_t1, 'bogus'); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Bogus status accepted'; end if;

  -- System-owned states cannot be rewritten by the learner.
  update public.agent_plan_tasks set status = 'missed' where id = v_t3;
  v_result := public.vf_agent_set_task_status(a, v_t3, 'done');
  if (v_result->>'ok')::boolean or (select status from public.agent_plan_tasks where id = v_t3) <> 'missed' then raise exception 'Missed task was rewritten'; end if;

  -- Superseded plan tasks are frozen (including done ones).
  perform public.vf_agent_set_task_status(a, v_t2, 'done');
  v_result := public.vf_agent_replace_plan(a, 1, v_start, 7, '{}', 'Newer', 'system', jsonb_build_array(pg_temp.task('t1', v_start)), '{}', '{}', null);
  if not (v_result->>'ok')::boolean then raise exception 'Supersede failed'; end if;
  v_result := public.vf_agent_set_task_status(a, v_t2, 'pending');
  if (v_result->>'ok')::boolean or (select status from public.agent_plan_tasks where id = v_t2) <> 'done' then raise exception 'Superseded plan task was modified'; end if;
  v_result := public.vf_agent_set_task_status(a, v_t1, 'done');
  if (v_result->>'ok')::boolean then raise exception 'Cancelled task on superseded plan was modified'; end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 7. vf_agent_move_task
-- ---------------------------------------------------------------------------------------------
do $$
declare
  a uuid := pg_temp.u(24);
  b uuid := pg_temp.u(25);
  v_start date := date '2030-01-10';
  v_result jsonb;
  v_plan uuid;
  v_m1 uuid;
  v_m2 uuid;
  v_m3 uuid;
begin
  v_result := public.vf_agent_replace_plan(a, 0, v_start, 7, '{}', 'Plan', 'system',
    jsonb_build_array(pg_temp.task('m1', v_start + 1), pg_temp.task('m2', v_start + 2), pg_temp.task('m3', v_start + 3)), '{}', '{}', null);
  v_plan := (v_result->>'plan_id')::uuid;
  select id into v_m1 from public.agent_plan_tasks where plan_id = v_plan and task_key = 'm1';
  select id into v_m2 from public.agent_plan_tasks where plan_id = v_plan and task_key = 'm2';
  select id into v_m3 from public.agent_plan_tasks where plan_id = v_plan and task_key = 'm3';

  v_result := public.vf_agent_move_task(a, v_m1, v_start + 3, v_start + 1);
  if not (v_result->>'ok')::boolean or (select scheduled_date from public.agent_plan_tasks where id = v_m1) <> v_start + 3 then raise exception 'Move within the window failed: %', v_result; end if;
  v_result := public.vf_agent_move_task(a, v_m1, v_start + 4, v_start + 1);
  if (v_result->>'ok')::boolean or (select scheduled_date from public.agent_plan_tasks where id = v_m1) <> v_start + 3 then raise exception 'Stale expected date accepted'; end if;
  v_result := public.vf_agent_move_task(b, v_m1, v_start + 4, v_start + 3);
  if (v_result->>'ok')::boolean then raise exception 'Cross-learner move accepted'; end if;

  v_result := public.vf_agent_move_task(a, v_m2, v_start + 14, v_start + 2);
  if (v_result->>'ok')::boolean or (select scheduled_date from public.agent_plan_tasks where id = v_m2) <> v_start + 2 then raise exception 'Move beyond start+13 accepted'; end if;
  v_result := public.vf_agent_move_task(a, v_m2, v_start - 1, v_start + 2);
  if (v_result->>'ok')::boolean then raise exception 'Move before plan start accepted'; end if;
  v_result := public.vf_agent_move_task(a, v_m2, v_start + 13, v_start + 2);
  if not (v_result->>'ok')::boolean then raise exception 'Move to start+13 rejected'; end if;

  perform public.vf_agent_set_task_status(a, v_m3, 'done');
  v_result := public.vf_agent_move_task(a, v_m3, v_start + 5, v_start + 3);
  if (v_result->>'ok')::boolean then raise exception 'Moved a non-pending task'; end if;
end $$;
delete from public.agent_profiles;

-- ---------------------------------------------------------------------------------------------
-- 8. Job queue
-- ---------------------------------------------------------------------------------------------
delete from public.agent_jobs;
do $$
declare
  u1 uuid := pg_temp.u(30);
  u2 uuid := pg_temp.u(31);
  v_ids bigint[];
  v_job public.agent_jobs;
  v_first bigint;
  v_second bigint;
  v_other bigint;
  v_ok boolean;
  v_raised boolean;
begin
  -- enqueue / dedupe / validation
  if not public.vf_agent_enqueue(u1, 'replan', 'q-dedupe') then raise exception 'First enqueue refused'; end if;
  if public.vf_agent_enqueue(u1, 'replan', 'q-dedupe') then raise exception 'Duplicate dedupe key enqueued'; end if;
  v_raised := false;
  begin perform public.vf_agent_enqueue(u1, 'replan', 'q-neg', '{}', -1); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Negative delay accepted'; end if;
  v_raised := false;
  begin perform public.vf_agent_enqueue(u1, 'replan', 'q-big', '{}', 604801); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Excessive delay accepted'; end if;
  v_raised := false;
  begin perform public.vf_agent_claim_jobs('bad worker!', 5, 60); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Invalid worker accepted'; end if;
  v_raised := false;
  begin perform public.vf_agent_claim_jobs('w', 5, 5); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Short visibility accepted'; end if;
  delete from public.agent_jobs;

  -- run_after is respected, claimed via the real service role.
  perform public.vf_agent_enqueue(u1, 'replan', 'q-future', '{}', 3600);
  select array_agg(id) into v_ids from public.agent_jobs;
  execute 'set local role service_role';
  select array_agg(c.id) into v_ids from public.vf_agent_claim_jobs('w-future', 10, 60) c;
  execute 'reset role';
  if v_ids is not null then raise exception 'Job claimed before run_after'; end if;
  delete from public.agent_jobs;

  -- Two queued jobs for one learner: only one per claim call, and none while one is running.
  perform public.vf_agent_enqueue(u2, 'replan', 'q-u2-a');
  perform public.vf_agent_enqueue(u2, 'replan', 'q-u2-b');
  perform public.vf_agent_enqueue(null, 'daily_check', 'q-userless');

  update public.agent_runtime_config set enabled = false;
  execute 'set local role service_role';
  select array_agg(c.id) into v_ids from public.vf_agent_claim_jobs('paused-worker', 10, 60) c;
  execute 'reset role';
  if v_ids is not null or exists (select 1 from public.agent_jobs where status <> 'queued' or attempts <> 0) then
    raise exception 'A paused runtime changed queued jobs';
  end if;
  update public.agent_runtime_config set enabled = true;

  execute 'set local role service_role';
  select array_agg(c.id order by c.id) into v_ids from public.vf_agent_claim_jobs('w1', 10, 60) c;
  execute 'reset role';
  if cardinality(v_ids) <> 2 then raise exception 'Expected one job for the learner plus the user-less job, got %', v_ids; end if;
  if (select count(*) from public.agent_jobs where user_id = u2 and status = 'running') <> 1 then raise exception 'Learner has more than one running job'; end if;
  select id into v_first from public.agent_jobs where user_id = u2 and status = 'running';
  select id into v_second from public.agent_jobs where user_id = u2 and status = 'queued';
  select id into v_other from public.agent_jobs where user_id is null;
  if (select count(*) from public.vf_agent_claim_jobs('w2', 10, 60)) <> 0 then raise exception 'Second job for a busy learner was claimed'; end if;

  -- finish: wrong worker / wrong state / invalid outcome.
  if public.vf_agent_finish_job(v_first, 'w2', 'done') then raise exception 'Wrong worker finished a job'; end if;
  if public.vf_agent_finish_job(v_second, 'w1', 'done') then raise exception 'Queued job finished'; end if;
  v_raised := false;
  begin perform public.vf_agent_finish_job(v_first, 'w1', 'bogus'); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Invalid outcome accepted'; end if;
  if not public.vf_agent_finish_job(v_other, 'w1', 'done') then raise exception 'Could not finish user-less job'; end if;
  if (select status from public.agent_jobs where id = v_other) <> 'done' or (select finished_at from public.agent_jobs where id = v_other) is null then raise exception 'Done job not finalised'; end if;

  -- retry: requeued in the future, attempts preserved.
  if not public.vf_agent_finish_job(v_first, 'w1', 'retry', 'Synthetic failure', 120) then raise exception 'Retry refused'; end if;
  select * into v_job from public.agent_jobs where id = v_first;
  if v_job.status <> 'queued' or v_job.attempts <> 1 or v_job.locked_by is not null or v_job.locked_until is not null
    or v_job.run_after < clock_timestamp() + interval '100 seconds' or v_job.last_error <> 'Synthetic failure' or v_job.finished_at is not null then
    raise exception 'Retry state is wrong: %', to_jsonb(v_job);
  end if;
  -- The sibling job can now run (learner has no running job), the retried one is still delayed.
  select array_agg(c.id) into v_ids from public.vf_agent_claim_jobs('w3', 10, 60) c;
  if v_ids is distinct from array[v_second] then raise exception 'Expected only the sibling job, got %', v_ids; end if;
  if not public.vf_agent_finish_job(v_second, 'w3', 'done') then raise exception 'Could not finish sibling'; end if;

  -- max_attempts -> dead.
  delete from public.agent_jobs;
  perform public.vf_agent_enqueue(u1, 'replan', 'q-dead');
  update public.agent_jobs set max_attempts = 2 where dedupe_key = 'q-dead';
  select id into v_first from public.agent_jobs where dedupe_key = 'q-dead';
  perform public.vf_agent_claim_jobs('w4', 5, 60);
  if not public.vf_agent_finish_job(v_first, 'w4', 'retry', 'once', 30) then raise exception 'First retry refused'; end if;
  if (select status from public.agent_jobs where id = v_first) <> 'queued' then raise exception 'Job with attempts left was not requeued'; end if;
  update public.agent_jobs set run_after = clock_timestamp() where id = v_first;
  perform public.vf_agent_claim_jobs('w4', 5, 60);
  if (select attempts from public.agent_jobs where id = v_first) <> 2 then raise exception 'Attempts did not increment on reclaim'; end if;
  if not public.vf_agent_finish_job(v_first, 'w4', 'retry', 'twice', 30) then raise exception 'Final retry refused'; end if;
  select * into v_job from public.agent_jobs where id = v_first;
  if v_job.status <> 'dead' or v_job.finished_at is null or v_job.attempts <> 2 then raise exception 'Exhausted job is not dead: %', to_jsonb(v_job); end if;

  -- Expired visibility: recovered (and reclaimed by another worker) with attempts preserved.
  delete from public.agent_jobs;
  perform public.vf_agent_enqueue(u1, 'replan', 'q-expire');
  select id into v_first from public.agent_jobs where dedupe_key = 'q-expire';
  perform public.vf_agent_claim_jobs('w5', 5, 60);
  update public.agent_jobs set locked_until = clock_timestamp() - interval '1 minute' where id = v_first;
  select array_agg(c.id) into v_ids from public.vf_agent_claim_jobs('w6', 5, 60) c;
  select * into v_job from public.agent_jobs where id = v_first;
  if v_ids is distinct from array[v_first] or v_job.locked_by <> 'w6' or v_job.attempts <> 2 or v_job.status <> 'running' then
    raise exception 'Expired job was not recovered: %', to_jsonb(v_job);
  end if;
  if public.vf_agent_finish_job(v_first, 'w5', 'done') then raise exception 'Stale worker finished a reclaimed job'; end if;
  if not public.vf_agent_finish_job(v_first, 'w6', 'done') then raise exception 'New owner could not finish'; end if;

  -- Expired visibility with exhausted attempts -> dead, not returned.
  delete from public.agent_jobs;
  perform public.vf_agent_enqueue(u1, 'replan', 'q-expire-dead');
  update public.agent_jobs set max_attempts = 1 where dedupe_key = 'q-expire-dead';
  select id into v_first from public.agent_jobs where dedupe_key = 'q-expire-dead';
  perform public.vf_agent_claim_jobs('w7', 5, 60);
  update public.agent_jobs set locked_until = clock_timestamp() - interval '1 minute' where id = v_first;
  select array_agg(c.id) into v_ids from public.vf_agent_claim_jobs('w8', 5, 60) c;
  select * into v_job from public.agent_jobs where id = v_first;
  if v_ids is not null or v_job.status <> 'dead' or v_job.finished_at is null or v_job.locked_by is not null then raise exception 'Expired exhausted job was not killed: %', to_jsonb(v_job); end if;
end $$;
delete from public.agent_jobs;

-- ---------------------------------------------------------------------------------------------
-- 9. Inference budget
-- ---------------------------------------------------------------------------------------------
do $$
declare
  u1 uuid := pg_temp.u(50);
  u2 uuid := pg_temp.u(51);
  u3 uuid := pg_temp.u(52);
  r jsonb;
  v_day date;
  g public.agent_usage_global;
  d public.agent_usage_daily;
begin
  delete from public.agent_usage_daily;
  delete from public.agent_usage_global;

  -- Disabled switches.
  update public.agent_runtime_config set enabled = true, llm_enabled = false;
  r := public.vf_agent_reserve_budget(u1, 100, 10);
  if (r->>'allowed')::boolean or r->>'reason' <> 'disabled' then raise exception 'llm disabled not honoured: %', r; end if;
  update public.agent_runtime_config set enabled = false, llm_enabled = true;
  r := public.vf_agent_reserve_budget(u1, 100, 10);
  if (r->>'allowed')::boolean or r->>'reason' <> 'disabled' then raise exception 'agent disabled not honoured: %', r; end if;
  if exists (select 1 from public.agent_usage_global) then raise exception 'Disabled reservation touched counters'; end if;

  -- Per-learner call limit, with refund of the global counters.
  update public.agent_runtime_config set enabled = true, llm_enabled = true, user_daily_call_limit = 2;
  execute 'set local role service_role';
  r := public.vf_agent_reserve_budget(u1, 100, 10);
  execute 'reset role';
  if not (r->>'allowed')::boolean then raise exception 'First reservation denied: %', r; end if;
  v_day := (r->>'day')::date;
  execute 'set local role service_role';
  r := public.vf_agent_reserve_budget(u1, 100, 10);
  execute 'reset role';
  if not (r->>'allowed')::boolean then raise exception 'Second reservation denied: %', r; end if;
  r := public.vf_agent_reserve_budget(u1, 100, 10);
  if (r->>'allowed')::boolean or r->>'reason' <> 'user_budget' then raise exception 'Third reservation not denied by user budget: %', r; end if;
  select * into g from public.agent_usage_global where day = v_day;
  select * into d from public.agent_usage_daily where user_id = u1 and day = v_day;
  if g.calls <> 2 or g.budget_tokens <> 200 or g.budget_cost_micros <> 20 then raise exception 'Global counters not refunded: %', to_jsonb(g); end if;
  if d.calls <> 2 or d.budget_tokens <> 200 then raise exception 'User counters wrong: %', to_jsonb(d); end if;
  r := public.vf_agent_reserve_budget(u2, 100, 10);
  if not (r->>'allowed')::boolean then raise exception 'One learner exhausted another learner call budget'; end if;

  -- Per-learner token limit.
  update public.agent_runtime_config set user_daily_call_limit = 40, user_daily_token_limit = 150;
  r := public.vf_agent_reserve_budget(u3, 200, 0);
  if (r->>'allowed')::boolean or r->>'reason' <> 'user_budget' then raise exception 'User token limit not enforced: %', r; end if;

  -- Global token limit.
  delete from public.agent_usage_daily;
  delete from public.agent_usage_global;
  update public.agent_runtime_config set user_daily_token_limit = 40000, global_daily_token_limit = 500;
  r := public.vf_agent_reserve_budget(u1, 400, 10);
  if not (r->>'allowed')::boolean then raise exception 'Reservation within the global limit denied: %', r; end if;
  r := public.vf_agent_reserve_budget(u3, 200, 10);
  if (r->>'allowed')::boolean or r->>'reason' <> 'global_budget' then raise exception 'Global token limit not enforced: %', r; end if;
  select * into g from public.agent_usage_global where day = v_day;
  if g.calls <> 1 or g.budget_tokens <> 400 then raise exception 'Global denial changed counters: %', to_jsonb(g); end if;
  if exists (select 1 from public.agent_usage_daily where user_id = u3 and calls > 0) then raise exception 'Global denial charged the learner'; end if;

  -- Global cost limit.
  delete from public.agent_usage_global;
  update public.agent_runtime_config set global_daily_token_limit = 2000000, global_daily_cost_limit_micros = 100;
  r := public.vf_agent_reserve_budget(u1, 1, 200);
  if (r->>'allowed')::boolean or r->>'reason' <> 'global_budget' then raise exception 'Global cost limit not enforced: %', r; end if;

  -- Invalid reservations.
  begin perform public.vf_agent_reserve_budget(u1, 0, 0); raise exception 'Zero-token reservation accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.vf_agent_reserve_budget(u1, 1, -1); raise exception 'Negative cost accepted';
  exception when invalid_parameter_value then null; end;
end $$;

do $$
declare
  u1 uuid := pg_temp.u(53);
  r jsonb;
  v_day date;
  g public.agent_usage_global;
  d public.agent_usage_daily;
  c public.agent_model_calls;
begin
  delete from public.agent_usage_daily;
  delete from public.agent_usage_global;
  delete from public.agent_model_calls;
  update public.agent_runtime_config set enabled = true, llm_enabled = true, global_daily_token_limit = 2000000,
    global_daily_cost_limit_micros = 2000000, user_daily_token_limit = 40000, user_daily_call_limit = 40;
  r := public.vf_agent_reserve_budget(u1, 1000, 5000);
  v_day := (r->>'day')::date;

  execute 'set local role service_role';
  perform public.vf_agent_settle_usage(u1, v_day, 1000, 5000, 'test', 'test-model-1', 'chat', 'ok', null, 100, 50, 25, 10, 700, 321, 1);
  execute 'reset role';

  select * into g from public.agent_usage_global where day = v_day;
  select * into d from public.agent_usage_daily where user_id = u1 and day = v_day;
  if g.budget_tokens <> 175 or g.budget_cost_micros <> 700 or g.input_tokens <> 100 or g.output_tokens <> 50 or g.reasoning_tokens <> 25
    or g.cached_tokens <> 10 or g.cost_micros <> 700 or g.failures <> 0 or g.calls <> 1 then
    raise exception 'Global settle wrong: %', to_jsonb(g);
  end if;
  if d.budget_tokens <> 175 or d.budget_cost_micros <> 700 or d.input_tokens <> 100 or d.cost_micros <> 700 or d.calls <> 1 then
    raise exception 'User settle wrong: %', to_jsonb(d);
  end if;
  select * into c from public.agent_model_calls;
  if (select count(*) from public.agent_model_calls) <> 1 or c.user_id <> u1 or c.provider <> 'test' or c.model <> 'test-model-1'
    or c.purpose <> 'chat' or c.status <> 'ok' or c.input_tokens <> 100 or c.latency_ms <> 321 or c.retries <> 1 then
    raise exception 'Model call row wrong: %', to_jsonb(c);
  end if;

  -- A failed call is counted and recorded.
  r := public.vf_agent_reserve_budget(u1, 500, 100);
  perform public.vf_agent_settle_usage(u1, v_day, 500, 100, 'test', 'test-model-1', 'tool', 'error', 'timeout', 0, 0, 0, 0, 0, 5000, 2);
  select * into g from public.agent_usage_global where day = v_day;
  if g.failures <> 1 or g.budget_tokens <> 175 or g.calls <> 2 then raise exception 'Failure settle wrong: %', to_jsonb(g); end if;
  if (select count(*) from public.agent_model_calls where status = 'error' and error_kind = 'timeout') <> 1 then raise exception 'Failed call not recorded'; end if;

  -- Invalid usage rolls back everything (negative token counts violate the audit constraint).
  begin
    perform public.vf_agent_settle_usage(u1, v_day, 0, 0, 'test', 'test-model-1', 'chat', 'ok', null, -5, 0, 0, 0, 0, 1, 0);
    raise exception 'Negative usage accepted';
  exception when check_violation then null; end;
  select * into g from public.agent_usage_global where day = v_day;
  if g.input_tokens <> 100 then raise exception 'Rejected settle changed counters: %', to_jsonb(g); end if;
end $$;

-- authenticated learners can read only their own usage; model-call audit rows stay private.
insert into public.agent_usage_daily(user_id, day) values (pg_temp.u(54), current_date) on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a9e70000-0000-4000-8000-000000000055', true);
do $$
declare v_blocked boolean := false;
begin
  if (select count(*) from public.agent_usage_daily) <> 0 then raise exception 'Learner sees another learner usage'; end if;
  begin perform 1 from public.agent_model_calls; exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'Learner can read model calls'; end if;
end $$;
reset role;
delete from public.agent_usage_daily;
delete from public.agent_usage_global;
delete from public.agent_model_calls;

-- ---------------------------------------------------------------------------------------------
-- 10. Scheduler sweep
-- ---------------------------------------------------------------------------------------------
delete from public.agent_jobs;
delete from public.agent_profiles;
do $$
declare
  v_before integer;
  v_added integer;
  v_returned integer;
  v_raised boolean := false;
begin
  insert into public.agent_profiles(user_id, status, timezone, allow_weekly_summary) values
    (pg_temp.u(40), 'active', 'UTC', false),
    (pg_temp.u(41), 'active', 'Asia/Kolkata', false);
  insert into public.agent_profiles(user_id, status, allow_weekly_summary) values
    (pg_temp.u(42), 'paused', false),
    (pg_temp.u(43), 'disabled', false);
  insert into public.agent_profiles(user_id, status, paused_until, allow_weekly_summary) values
    (pg_temp.u(44), 'paused', clock_timestamp() - interval '1 hour', false),
    (pg_temp.u(45), 'paused', clock_timestamp() + interval '1 day', false);

  -- Disabled application: nothing happens, including no reactivation.
  update public.agent_runtime_config set enabled = false;
  if public.vf_agent_schedule_sweep() <> 0 then raise exception 'Sweep ran while disabled'; end if;
  if exists (select 1 from public.agent_jobs) then raise exception 'Sweep created jobs while disabled'; end if;
  if (select status from public.agent_profiles where user_id = pg_temp.u(44)) <> 'paused' then raise exception 'Sweep reactivated a profile while disabled'; end if;
  update public.agent_runtime_config set enabled = true;

  begin perform public.vf_agent_schedule_sweep(0); exception when invalid_parameter_value then v_raised := true; end;
  if not v_raised then raise exception 'Invalid sweep limit accepted'; end if;

  select count(*) into v_before from public.agent_jobs;
  v_returned := public.vf_agent_schedule_sweep(500);
  select count(*) into v_added from public.agent_jobs;
  v_added := v_added - v_before;
  if v_returned <> 3 or v_added <> 3 then raise exception 'First sweep: returned %, added % (expected 3)', v_returned, v_added; end if;
  if (select count(*) from public.agent_jobs where kind = 'daily_check' and user_id in (pg_temp.u(40), pg_temp.u(41), pg_temp.u(44))) <> 3 then
    raise exception 'Expected one daily_check per active learner';
  end if;
  if exists (select 1 from public.agent_jobs where user_id in (pg_temp.u(42), pg_temp.u(43), pg_temp.u(45))) then raise exception 'Sweep scheduled paused/disabled learners'; end if;
  if (select payload->>'local_day' from public.agent_jobs where user_id = pg_temp.u(41)) <> ((clock_timestamp() at time zone 'Asia/Kolkata')::date)::text
    or (select dedupe_key from public.agent_jobs where user_id = pg_temp.u(41)) <> 'daily:' || pg_temp.u(41)::text || ':' || (clock_timestamp() at time zone 'Asia/Kolkata')::date::text then
    raise exception 'Daily check does not use the learner local day';
  end if;
  if (select status from public.agent_profiles where user_id = pg_temp.u(44)) <> 'active' or (select paused_until from public.agent_profiles where user_id = pg_temp.u(44)) is not null then
    raise exception 'Expired pause was not lifted';
  end if;
  if (select status from public.agent_profiles where user_id = pg_temp.u(45)) <> 'paused' then raise exception 'Future pause was lifted'; end if;

  -- Idempotent.
  select count(*) into v_before from public.agent_jobs;
  if public.vf_agent_schedule_sweep(500) <> 0 then raise exception 'Second sweep enqueued work'; end if;
  select count(*) into v_added from public.agent_jobs;
  if v_added <> v_before then raise exception 'Second sweep changed the queue'; end if;

  -- Weekly summaries are opt-out; dedupe key is per ISO week.
  update public.agent_profiles set allow_weekly_summary = true where user_id = pg_temp.u(40);
  v_returned := public.vf_agent_schedule_sweep(500);
  v_returned := public.vf_agent_schedule_sweep(500);
  if v_returned <> 0 then raise exception 'Weekly sweep is not idempotent'; end if;
  if (select count(*) from public.agent_jobs where kind = 'weekly_summary' and user_id <> pg_temp.u(40)) <> 0 then raise exception 'Weekly summary ignored opt-out'; end if;
end $$;

do $$
declare v_role text; v_seq text;
begin
  foreach v_role in array array['anon','authenticated'] loop
    foreach v_seq in array array['public.agent_jobs_id_seq','public.agent_model_calls_id_seq'] loop
      if has_sequence_privilege(v_role, v_seq, 'USAGE') or has_sequence_privilege(v_role, v_seq, 'UPDATE') or has_sequence_privilege(v_role, v_seq, 'SELECT') then
        raise exception '% can use sequence %', v_role, v_seq;
      end if;
    end loop;
  end loop;
end $$;

rollback;
