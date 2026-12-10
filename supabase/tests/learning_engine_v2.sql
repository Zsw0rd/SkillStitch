-- LOCAL/CI ONLY: run after the canonical baseline and every release migration,
-- including 20261210120000_learning_engine_v2.sql. Synthetic records only; the
-- whole file runs in one transaction that is rolled back at the end.
begin;

-- Fixture: learner, second learner, admin. Profiles come from the auth trigger.
insert into auth.users(id) values
  ('c7000000-0000-4000-8000-000000000001'),
  ('c7000000-0000-4000-8000-000000000002'),
  ('c7000000-0000-4000-8000-000000000003'),
  ('c7000000-0000-4000-8000-000000000004');
insert into public.admin_users(id, admin_role, display_name)
  values ('c7000000-0000-4000-8000-000000000003', 'admin', 'Synthetic content admin');
select set_config('vf.le2_skill', (select id::text from public.skills order by name limit 1), true);

-- Privilege boundaries.
do $$ begin
  assert not has_function_privilege('anon', 'public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb)', 'execute'), 'Anonymous v2 grading access';
  assert not has_function_privilege('authenticated', 'public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb)', 'execute'), 'Browser v2 grading access';
  assert has_function_privilege('service_role', 'public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb)', 'execute'), 'Missing server v2 grading access';
  assert not has_function_privilege('authenticated', 'public.vf_advance_assessment_session(uuid,uuid,integer,jsonb)', 'execute'), 'Browser session CAS access';
  assert not has_function_privilege('anon', 'public.vf_advance_assessment_session(uuid,uuid,integer,jsonb)', 'execute'), 'Anonymous session CAS access';
  assert has_function_privilege('service_role', 'public.vf_advance_assessment_session(uuid,uuid,integer,jsonb)', 'execute'), 'Missing server session CAS access';
  assert not has_function_privilege('authenticated', 'public.vf_question_report_rate_limit()', 'execute'), 'Trigger function exposed';
  assert not has_table_privilege('authenticated', 'public.assessment_sessions', 'select,insert,update,delete,truncate,references,trigger'), 'Browser can reach adaptive answer keys';
  assert not has_table_privilege('anon', 'public.assessment_sessions', 'select,insert,update,delete,truncate,references,trigger'), 'Anonymous can reach adaptive answer keys';
  assert not has_table_privilege('authenticated', 'public.question_exposures', 'insert,update,delete,truncate'), 'Browser exposure writes allowed';
  assert not has_table_privilege('authenticated', 'public.user_review_schedule', 'insert,update,delete,truncate'), 'Browser schedule writes allowed';
  assert has_table_privilege('authenticated', 'public.question_exposures', 'select'), 'Owner exposure read missing';
  assert not has_table_privilege('anon', 'public.question_exposures', 'select,insert,update,delete'), 'Anonymous exposure access';
  assert not has_table_privilege('anon', 'public.user_review_schedule', 'select,insert,update,delete'), 'Anonymous schedule access';
  assert not has_table_privilege('anon', 'public.question_reports', 'select,insert,update,delete'), 'Anonymous report access';
  assert not has_table_privilege('authenticated', 'public.question_reports', 'delete,truncate'), 'Browser report deletion allowed';
  assert not has_column_privilege('authenticated', 'public.question_reports', 'status', 'insert'), 'Learner can choose report status';
  assert not has_column_privilege('authenticated', 'public.question_reports', 'reviewed_by', 'insert'), 'Learner can claim a reviewer';
  assert not has_column_privilege('authenticated', 'public.question_reports', 'created_at', 'insert'), 'Learner can backdate a report';
  assert not has_column_privilege('authenticated', 'public.question_reports', 'question_id', 'update'), 'Report content is mutable';
  assert not has_sequence_privilege('authenticated', pg_get_serial_sequence('public.question_exposures', 'id'), 'usage,select,update'), 'Browser exposure sequence access';
  assert (select relrowsecurity from pg_class where oid = 'public.assessment_sessions'::regclass), 'Session RLS disabled';
  assert not exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'assessment_sessions'), 'Session table has a browser policy';
end $$;

-- Service role: serve-time exposure, adaptive session CAS, then the commit wrapper.
set local role service_role;
do $verify$
declare
  learner uuid := 'c7000000-0000-4000-8000-000000000001';
  other_learner uuid := 'c7000000-0000-4000-8000-000000000002';
  skill uuid := current_setting('vf.le2_skill')::uuid;
  submission uuid := gen_random_uuid();
  submission2 uuid := gen_random_uuid();
  expired_session uuid := gen_random_uuid();
  grade jsonb;
  grade2 jsonb;
  evidence jsonb;
  evidence2 jsonb;
  bad jsonb;
  first_result jsonb;
  next_result jsonb;
begin
  -- D4: the first question was recorded at serve time; the second was not.
  insert into public.question_exposures(user_id, session_id, question_id, question_version, family_id, skill_id, objective_id, difficulty, purpose)
    values (learner, submission, 'le2-q1', 3, 'fam-1', skill, 'obj-1', 2, 'adaptive');

  -- D7: compare-and-swap on step.
  insert into public.assessment_sessions(id, user_id, skill_id, purpose, state, expires_at)
    values (submission, learner, skill, 'adaptive', '{"keys":{"le2-q1":1}}', now() + interval '2 hours');
  assert public.vf_advance_assessment_session(submission, learner, 0, '{"s":1}'), 'Fresh step rejected';
  assert not public.vf_advance_assessment_session(submission, learner, 0, '{"fork":true}'), 'Stale step accepted (fork)';
  assert not public.vf_advance_assessment_session(submission, other_learner, 1, '{"s":2}'), 'Other learner advanced a session';
  assert public.vf_advance_assessment_session(submission, learner, 1, '{"s":2}'), 'Next step rejected';
  assert (select step from public.assessment_sessions where id = submission) = 2, 'Step counter mismatch';
  assert (select state from public.assessment_sessions where id = submission) = '{"s":2}'::jsonb, 'Forked state persisted';
  insert into public.assessment_sessions(id, user_id, skill_id, purpose, state, expires_at)
    values (expired_session, learner, skill, 'adaptive', '{}', now() - interval '1 minute');
  assert not public.vf_advance_assessment_session(expired_session, learner, 0, '{}'), 'Expired session advanced';
  begin
    insert into public.assessment_sessions(user_id, purpose, state, expires_at)
      values (learner, 'adaptive', '{}', now() + interval '8 days');
    raise exception 'Session outlived ledger replay retention';
  exception when check_violation then null; end;

  grade := jsonb_build_object('assessmentId', submission, 'metadata', jsonb_build_object('purpose', 'practice', 'difficulty', 2),
    'correct', 1, 'total', 2, 'score', 50,
    'review', jsonb_build_array(
      jsonb_build_object('id', 'le2-q1', 'selected_index', 1, 'correct_index', 1, 'is_correct', true),
      jsonb_build_object('id', 'le2-q2', 'selected_index', 0, 'correct_index', 2, 'is_correct', false)),
    'skills', jsonb_build_array(jsonb_build_object('skill_id', skill, 'skill_name', 'Synthetic skill', 'correct', 1, 'total', 2, 'score', 50)));
  evidence := jsonb_build_array(
    jsonb_build_object('question_id', 'le2-q1', 'question_version', 3, 'family_id', 'fam-1', 'skill_id', skill, 'subskill_id', null,
      'objective_id', 'obj-1', 'difficulty', 2, 'selected_index', 1, 'is_correct', true, 'review_key', 'obj-1'),
    jsonb_build_object('question_id', 'le2-q2', 'question_version', 1, 'family_id', 'fam-2', 'skill_id', skill, 'subskill_id', 'sub-2',
      'objective_id', 'obj-2', 'difficulty', 3, 'selected_index', 0, 'is_correct', false, 'review_key', 'obj-2'));

  -- Evidence that disagrees with the verified grade is rejected before any write.
  foreach bad in array array[
    jsonb_set(evidence, '{0,is_correct}', 'false'),                 -- verdict differs
    jsonb_set(evidence, '{1,selected_index}', '2'),                  -- answer differs
    jsonb_build_array(evidence->0),                                  -- missing question
    jsonb_set(evidence, '{1,question_id}', '"le2-q9"'),              -- different question set
    jsonb_build_array(evidence->0, evidence->0),                     -- duplicated question
    evidence || jsonb_build_array(evidence->1),                      -- extra row
    jsonb_set(evidence, '{0,review_key}', '""'),                     -- empty review key
    jsonb_set(evidence, '{0,difficulty}', '9'),                      -- out-of-range difficulty
    '{}'::jsonb                                                      -- not an array
  ] loop
    begin
      perform public.vf_commit_assessment_v2(submission, learner, grade, '{"le2-q1":1,"le2-q2":0}', bad);
      raise exception 'Mismatched evidence accepted: %', bad;
    exception when invalid_parameter_value then null; end;
  end loop;
  assert not exists(select 1 from public.vf_submission_ledger where id = submission), 'Rejected evidence wrote a ledger row';
  assert (select count(*) from public.question_exposures where user_id = learner and answered_at is not null) = 0, 'Rejected evidence wrote answers';

  first_result := public.vf_commit_assessment_v2(submission, learner, grade, '{"le2-q1":1,"le2-q2":0}', evidence);
  -- v1 ran inside v2 under the same advisory lock key: re-entrant, no self-deadlock.
  assert exists(select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted), 'Grading lock not held';
  assert (first_result->>'xp_total')::integer = 33, 'v1 practice award mismatch';
  assert (select count(*) from public.practice_attempts where user_id = learner) = 1, 'Practice attempt missing';
  assert (select count(*) from public.question_exposures where user_id = learner and session_id = submission) = 2, 'Exposure rows missing';
  assert (select purpose from public.question_exposures where session_id = submission and question_id = 'le2-q1') = 'adaptive', 'Serve-time exposure overwritten';
  assert (select question_version from public.question_exposures where session_id = submission and question_id = 'le2-q1') = 3, 'Served version overwritten';
  assert (select is_correct and selected_index = 1 and answered_at is not null from public.question_exposures
          where session_id = submission and question_id = 'le2-q1'), 'Served exposure not answered';
  assert (select purpose = 'practice' and not is_correct and selected_index = 0 and subskill_id = 'sub-2' from public.question_exposures
          where session_id = submission and question_id = 'le2-q2'), 'Missing exposure not inserted';
  assert (select step = 0 and last_correct and due_at = now() + interval '1 day' from public.user_review_schedule
          where user_id = learner and review_key = 'obj-1'), 'New correct key schedule mismatch';
  assert (select step = 0 and not last_correct and due_at = now() + interval '1 day' from public.user_review_schedule
          where user_id = learner and review_key = 'obj-2'), 'New incorrect key schedule mismatch';
  assert (select status from public.assessment_sessions where id = submission) = 'completed', 'Session not completed';
  assert not public.vf_advance_assessment_session(submission, learner, 2, '{}'), 'Committed session advanced';

  -- Replay: exact prior result, no new evidence, even with different evidence.
  next_result := public.vf_commit_assessment_v2(submission, learner, grade, '{"le2-q1":1,"le2-q2":0}', evidence);
  assert next_result = first_result, 'Replay returned a different result';
  next_result := public.vf_commit_assessment_v2(submission, learner, grade, '{}', jsonb_set(evidence, '{0,is_correct}', 'false'));
  assert next_result = first_result, 'Replay validated or applied new evidence';
  assert (select count(*) from public.question_exposures where user_id = learner) = 2, 'Replay duplicated exposures';
  assert (select step from public.user_review_schedule where user_id = learner and review_key = 'obj-1') = 0, 'Replay advanced the review schedule';
  assert (select count(*) from public.user_review_schedule where user_id = learner) = 2, 'Replay added schedule rows';
  assert (select count(*) from public.practice_attempts where user_id = learner) = 1, 'Replay duplicated the attempt';
  assert (select xp from public.user_stats where user_id = learner) = 33, 'Replay awarded XP twice';
  begin
    perform public.vf_commit_assessment_v2(submission, other_learner, grade, '{}', evidence);
    raise exception 'Cross-owner replay accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.vf_commit_assessment_v2(submission, learner, jsonb_set(grade, '{assessmentId}', to_jsonb(gen_random_uuid())), '{}', evidence);
    raise exception 'Grade for another assessment accepted';
  exception when invalid_parameter_value then null; end;

  -- Second assessment: two answers for one key advance it once (step 0 -> 1, 3 days).
  grade2 := jsonb_build_object('assessmentId', submission2, 'metadata', jsonb_build_object('purpose', 'practice', 'difficulty', 2),
    'correct', 2, 'total', 2, 'score', 100,
    'review', jsonb_build_array(
      jsonb_build_object('id', 'le2-q1', 'selected_index', 1, 'correct_index', 1, 'is_correct', true),
      jsonb_build_object('id', 'le2-q3', 'selected_index', 2, 'correct_index', 2, 'is_correct', true)),
    'skills', jsonb_build_array(jsonb_build_object('skill_id', skill, 'skill_name', 'Synthetic skill', 'correct', 2, 'total', 2, 'score', 100)));
  evidence2 := jsonb_build_array(
    jsonb_build_object('question_id', 'le2-q1', 'skill_id', skill, 'objective_id', 'obj-1', 'difficulty', 2,
      'selected_index', 1, 'is_correct', true, 'review_key', 'obj-1'),
    jsonb_build_object('question_id', 'le2-q3', 'skill_id', skill, 'objective_id', 'obj-1', 'difficulty', 4,
      'selected_index', 2, 'is_correct', true, 'review_key', 'obj-1'));
  perform public.vf_commit_assessment_v2(submission2, learner, grade2, '{"le2-q1":1,"le2-q3":2}', evidence2);
  assert (select step = 1 and last_correct and due_at = now() + interval '3 days' from public.user_review_schedule
          where user_id = learner and review_key = 'obj-1'), 'Correct key did not advance exactly one step';
  assert (select count(*) from public.question_exposures where user_id = learner and session_id = submission2) = 2, 'Second session exposures missing';
  assert (select question_version from public.question_exposures where session_id = submission2 and question_id = 'le2-q3') = 1, 'Default question version missing';

  -- Incorrect resets to step 0.
  update public.user_review_schedule set step = 5 where user_id = learner and review_key = 'obj-2';
  submission2 := gen_random_uuid();
  perform public.vf_commit_assessment_v2(submission2, learner,
    jsonb_build_object('assessmentId', submission2, 'metadata', jsonb_build_object('purpose', 'practice', 'difficulty', 2),
      'correct', 0, 'total', 1, 'score', 0,
      'review', jsonb_build_array(jsonb_build_object('id', 'le2-q2', 'selected_index', -1, 'correct_index', 2, 'is_correct', false)),
      'skills', jsonb_build_array(jsonb_build_object('skill_id', skill, 'skill_name', 'Synthetic skill', 'correct', 0, 'total', 1, 'score', 0))),
    '{"le2-q2":-1}',
    jsonb_build_array(jsonb_build_object('question_id', 'le2-q2', 'selected_index', -1, 'is_correct', false, 'review_key', 'obj-2')));
  assert (select step = 0 and not last_correct and due_at = now() + interval '1 day' from public.user_review_schedule
          where user_id = learner and review_key = 'obj-2'), 'Incorrect answer did not reset the key';
end $verify$;

-- D17: adaptive skill checks never change the legacy score blend or roadmap progress.
do $adaptive$
declare
  learner uuid := 'c7000000-0000-4000-8000-000000000004';
  fresh_skill uuid;          -- learner has no user_skill_scores row
  scored_skill uuid;         -- learner has a pre-existing row
  v_role uuid;
  stats_before public.user_stats;
  stats_after public.user_stats;
  sub uuid;
  grade jsonb;
  evidence jsonb;
  first_result jsonb;
  replay jsonb;
begin
  select id into fresh_skill from public.skills order by name offset 1 limit 1;
  select id into scored_skill from public.skills order by name offset 2 limit 1;
  select id into v_role from public.roles order by name limit 1;
  insert into public.user_roadmap(user_id, role_id, skill_id, category, priority, progress, updated_at) values
    (learner, v_role, fresh_skill, 'Missing', 1, 17, '2026-01-01 00:00:00+00'),
    (learner, v_role, scored_skill, 'Missing', 2, 22, '2026-01-02 00:00:00+00');
  insert into public.user_skill_scores(user_id, skill_id, score, updated_at)
    values (learner, scored_skill, 40, '2026-02-02 00:00:00+00');
  insert into public.user_stats(user_id, xp, level, streak, last_activity_date)
    values (learner, 120, 1, 2, date '2026-12-01')
    on conflict (user_id) do update set xp = 120, level = 1, streak = 2, last_activity_date = date '2026-12-01';
  select * into stats_before from public.user_stats where user_id = learner;

  -- (a) No pre-existing score row: v1 would insert 100; it must be removed again.
  sub := gen_random_uuid();
  grade := jsonb_build_object('assessmentId', sub,
    'metadata', jsonb_build_object('purpose', 'skill', 'difficulty', 3, 'skillId', fresh_skill, 'mode', 'adaptive'),
    'correct', 1, 'total', 1, 'score', 100,
    'review', jsonb_build_array(jsonb_build_object('id', 'le2-a1', 'selected_index', 0, 'correct_index', 0, 'is_correct', true)),
    'skills', jsonb_build_array(jsonb_build_object('skill_id', fresh_skill, 'skill_name', 'Fresh skill', 'correct', 1, 'total', 1, 'score', 100)));
  evidence := jsonb_build_array(jsonb_build_object('question_id', 'le2-a1', 'skill_id', fresh_skill, 'difficulty', 3,
    'selected_index', 0, 'is_correct', true, 'review_key', 'adaptive-obj-1'));
  first_result := public.vf_commit_assessment_v2(sub, learner, grade, '{"le2-a1":0}', evidence);
  assert not exists(select 1 from public.user_skill_scores where user_id = learner and skill_id = fresh_skill), 'Adaptive commit created a legacy score row';
  assert (select progress = 17 and updated_at = '2026-01-01 00:00:00+00' from public.user_roadmap
          where user_id = learner and skill_id = fresh_skill), 'Adaptive commit changed roadmap progress (no-row case)';
  assert (first_result->'legacyScoreUnchanged') = 'true'::jsonb, 'legacyScoreUnchanged missing';
  assert jsonb_array_length(first_result->'skillScores') = 1
     and first_result#>'{skillScores,0,score}' = 'null'::jsonb
     and first_result#>>'{skillScores,0,skill_id}' = fresh_skill::text
     and first_result#>>'{skillScores,0,skill_name}' = 'Fresh skill', 'Adaptive skillScores not patched to null';
  assert (select result from public.vf_submission_ledger where id = sub) = first_result, 'Ledger holds the unpatched result';
  replay := public.vf_commit_assessment_v2(sub, learner, grade, '{"le2-a1":0}', evidence);
  assert replay = first_result, 'Adaptive replay differs from the first result';
  assert (select count(*) from public.question_exposures where user_id = learner and session_id = sub and answered_at is not null) = 1,
    'Adaptive evidence not recorded';
  assert exists(select 1 from public.user_review_schedule where user_id = learner and review_key = 'adaptive-obj-1'), 'Adaptive schedule missing';

  -- (b) Pre-existing score row: score and updated_at restored exactly.
  sub := gen_random_uuid();
  grade := jsonb_build_object('assessmentId', sub,
    'metadata', jsonb_build_object('purpose', 'skill', 'difficulty', 3, 'skillId', scored_skill, 'mode', 'adaptive'),
    'correct', 1, 'total', 1, 'score', 100,
    'review', jsonb_build_array(jsonb_build_object('id', 'le2-a2', 'selected_index', 1, 'correct_index', 1, 'is_correct', true)),
    'skills', jsonb_build_array(jsonb_build_object('skill_id', scored_skill, 'skill_name', 'Scored skill', 'correct', 1, 'total', 1, 'score', 100)));
  evidence := jsonb_build_array(jsonb_build_object('question_id', 'le2-a2', 'skill_id', scored_skill,
    'selected_index', 1, 'is_correct', true, 'review_key', 'adaptive-obj-2'));
  first_result := public.vf_commit_assessment_v2(sub, learner, grade, '{"le2-a2":1}', evidence);
  assert (select score = 40 and updated_at = '2026-02-02 00:00:00+00' from public.user_skill_scores
          where user_id = learner and skill_id = scored_skill), 'Adaptive commit changed the legacy score';
  assert (select progress = 22 and updated_at = '2026-01-02 00:00:00+00' from public.user_roadmap
          where user_id = learner and skill_id = scored_skill), 'Adaptive commit changed roadmap progress';
  assert first_result#>'{skillScores,0,score}' = '40'::jsonb and (first_result->'legacyScoreUnchanged') = 'true'::jsonb,
    'Adaptive result does not report the unchanged legacy score';
  assert public.vf_commit_assessment_v2(sub, learner, grade, '{}', evidence) = first_result, 'Adaptive replay differs';
  assert (select result from public.vf_submission_ledger where id = sub) = first_result, 'Ledger result differs';

  -- Skill purpose awards no XP/streak/level.
  select * into stats_after from public.user_stats where user_id = learner;
  assert stats_after = stats_before, 'Adaptive skill check changed user_stats';

  -- (c) Non-adaptive skill commit still blends exactly as v1: round(40*.7+100*.3)=58;
  -- progress = round(58*.68 + 0*.32) = 39 (no assessed resources for this skill).
  sub := gen_random_uuid();
  grade := jsonb_set(jsonb_set(grade, '{assessmentId}', to_jsonb(sub)), '{metadata}', (grade->'metadata') - 'mode');
  first_result := public.vf_commit_assessment_v2(sub, learner, grade, '{"le2-a2":1}', evidence);
  assert (select score from public.user_skill_scores where user_id = learner and skill_id = scored_skill) = 58, 'Fixed-form blend changed';
  assert (select progress from public.user_roadmap where user_id = learner and skill_id = scored_skill) = 39, 'Fixed-form roadmap blend changed';
  assert first_result#>'{skillScores,0,score}' = '58'::jsonb and not (first_result ? 'legacyScoreUnchanged'), 'Fixed-form result was patched';
  select * into stats_after from public.user_stats where user_id = learner;
  assert stats_after = stats_before, 'Skill check changed user_stats';

  -- (d) Adaptive mode is only valid for skill purpose; rejected before any write.
  sub := gen_random_uuid();
  grade := jsonb_build_object('assessmentId', sub,
    'metadata', jsonb_build_object('purpose', 'daily', 'difficulty', 2, 'skillId', fresh_skill, 'mode', 'adaptive'),
    'correct', 1, 'total', 1, 'score', 100,
    'review', jsonb_build_array(jsonb_build_object('id', 'le2-a3', 'selected_index', 0, 'correct_index', 0, 'is_correct', true)),
    'skills', jsonb_build_array(jsonb_build_object('skill_id', fresh_skill, 'skill_name', 'Fresh skill', 'correct', 1, 'total', 1, 'score', 100)));
  evidence := jsonb_build_array(jsonb_build_object('question_id', 'le2-a3', 'selected_index', 0, 'is_correct', true, 'review_key', 'adaptive-obj-3'));
  begin
    perform public.vf_commit_assessment_v2(sub, learner, grade, '{"le2-a3":0}', evidence);
    raise exception 'Adaptive daily commit accepted';
  exception when invalid_parameter_value then
    assert sqlerrm = 'Adaptive mode requires a skill assessment', 'Wrong rejection: ' || sqlerrm;
  end;
  grade := jsonb_set(grade, '{metadata,purpose}', '"practice"');
  begin
    perform public.vf_commit_assessment_v2(sub, learner, grade, '{"le2-a3":0}', evidence);
    raise exception 'Adaptive practice commit accepted';
  exception when invalid_parameter_value then
    assert sqlerrm = 'Adaptive mode requires a skill assessment', 'Wrong rejection: ' || sqlerrm;
  end;
  assert not exists(select 1 from public.vf_submission_ledger where id = sub), 'Rejected adaptive commit wrote the ledger';
  assert not exists(select 1 from public.daily_attempts where user_id = learner), 'Rejected adaptive commit wrote a daily attempt';
  select * into stats_after from public.user_stats where user_id = learner;
  assert stats_after = stats_before, 'Rejected adaptive commit changed user_stats';
end $adaptive$;
reset role;

-- Learner (authenticated) boundaries.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000001', true);
do $$
declare report_id uuid;
begin
  begin
    perform 1 from public.assessment_sessions;
    raise exception 'Learner read adaptive session state';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.question_exposures(user_id, session_id, question_id, purpose)
      values ('c7000000-0000-4000-8000-000000000001', gen_random_uuid(), 'forged', 'practice');
    raise exception 'Learner inserted an exposure';
  exception when insufficient_privilege then null; end;
  begin
    update public.question_exposures set is_correct = true;
    raise exception 'Learner rewrote an exposure';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.user_review_schedule(user_id, review_key, step, due_at, last_correct)
      values ('c7000000-0000-4000-8000-000000000001', 'forged', 5, now(), true);
    raise exception 'Learner wrote a review schedule';
  exception when insufficient_privilege then null; end;
  begin
    perform public.vf_commit_assessment_v2(gen_random_uuid(), 'c7000000-0000-4000-8000-000000000001', '{}', '{}', '[]');
    raise exception 'Learner executed the v2 commit';
  exception when insufficient_privilege then null; end;
  begin
    perform public.vf_advance_assessment_session(gen_random_uuid(), 'c7000000-0000-4000-8000-000000000001', 0, '{}');
    raise exception 'Learner executed the session CAS';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.question_exposures) = 5, 'Owner exposures not readable';
  assert (select count(*) from public.user_review_schedule) = 2, 'Owner schedule not readable';

  insert into public.question_reports(question_id, question_version, reason, details)
    values ('le2-q1', 3, 'unclear', 'Synthetic: option wording is ambiguous.') returning id into report_id;
  assert (select user_id from public.question_reports where id = report_id) = 'c7000000-0000-4000-8000-000000000001', 'Report owner not defaulted';
  perform set_config('vf.le2_report', report_id::text, true);
  begin
    insert into public.question_reports(question_id, reason) values ('le2-q1', 'unclear');
    raise exception 'Second open report for the same reason accepted';
  exception when unique_violation then null; end;
  begin
    insert into public.question_reports(user_id, question_id, reason)
      values ('c7000000-0000-4000-8000-000000000002', 'le2-q1', 'outdated');
    raise exception 'Learner filed a report as another user';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.question_reports(question_id, reason, status) values ('le2-q1', 'outdated', 'resolved');
    raise exception 'Learner filed a pre-resolved report';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.question_reports(question_id, reason, reviewed_by)
      values ('le2-q1', 'outdated', 'c7000000-0000-4000-8000-000000000001');
    raise exception 'Learner filed a pre-reviewed report';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.question_reports(question_id, reason, details) values ('le2-q1', 'outdated', repeat('x', 1001));
    raise exception 'Oversized report details accepted';
  exception when check_violation then null; end;
  begin
    insert into public.question_reports(question_id, reason) values ('le2-q1', 'spam');
    raise exception 'Unknown report reason accepted';
  exception when check_violation then null; end;
  update public.question_reports set status = 'resolved' where id = report_id;
  assert not found, 'Learner triaged their own report';
  begin
    delete from public.question_reports where id = report_id;
    raise exception 'Learner deleted a report';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000002', true);
do $$ begin
  assert (select count(*) from public.question_exposures) = 0, 'Other learner exposures visible';
  assert (select count(*) from public.user_review_schedule) = 0, 'Other learner schedule visible';
  assert (select count(*) from public.question_reports) = 0, 'Other learner reports visible';
  update public.question_reports set status = 'rejected';
  assert not found, 'Learner triaged another learner report';
end $$;

-- Staff (admin) triage.
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000003', true);
do $$
declare report_id uuid := current_setting('vf.le2_report')::uuid;
begin
  assert (select count(*) from public.question_reports where id = report_id) = 1, 'Admin cannot read reports';
  update public.question_reports set status = 'triaged', reviewed_by = 'c7000000-0000-4000-8000-000000000003', reviewed_at = now()
    where id = report_id;
  assert found, 'Admin could not triage';
  assert (select status from public.question_reports where id = report_id) = 'triaged', 'Triage not saved';
  begin
    update public.question_reports set reviewed_by = 'c7000000-0000-4000-8000-000000000001' where id = report_id;
    raise exception 'Admin attributed a review to someone else';
  exception when insufficient_privilege then null; end;
  begin
    update public.question_reports set details = 'Rewritten' where id = report_id;
    raise exception 'Admin rewrote report content';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.question_reports where id = report_id;
    raise exception 'Admin deleted a report';
  exception when insufficient_privilege then null; end;
end $$;

-- Daily cap: 30 reports per learner per 24 hours (the triaged one counts).
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000001', true);
do $$ begin
  for i in 1..29 loop
    insert into public.question_reports(question_id, reason) values ('le2-cap-' || i, 'irrelevant');
  end loop;
  begin
    insert into public.question_reports(question_id, reason) values ('le2-cap-30', 'irrelevant');
    raise exception 'Report cap bypassed';
  exception when program_limit_exceeded then null; end;
end $$;
select set_config('request.jwt.claim.sub', 'c7000000-0000-4000-8000-000000000002', true);
insert into public.question_reports(question_id, reason) values ('le2-cap-other', 'irrelevant');
reset role;

-- Anonymous role has no access at all.
set local role anon;
do $$ begin
  begin
    perform 1 from public.question_exposures;
    raise exception 'Anonymous read exposures';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.question_reports(user_id, question_id, reason)
      values ('c7000000-0000-4000-8000-000000000001', 'le2-q1', 'outdated');
    raise exception 'Anonymous filed a report';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
