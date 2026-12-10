-- Learning Engine V2 (DATA_CONTRACTS.md section 5; DECISIONS.md D4, D7, D8, D9).
-- Additive and repeatable: creates new tables/functions only. It does not alter,
-- backfill or delete any existing learner record, and it does not redefine the
-- audited public.vf_commit_assessment grading function (D8).
-- Apply before the application release that enables the LEARNING_V2_* flags.
-- Every new table is unreachable from anon; authenticated may read only its own
-- rows (assessment_sessions: not at all). All derived writes are service_role only.
begin;

-- ---------------------------------------------------------------------------
-- 1. question_exposures: one row per served question (D4).
-- ---------------------------------------------------------------------------
create table if not exists public.question_exposures (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  question_id text not null check (char_length(question_id) between 1 and 100),
  question_version integer not null default 1 check (question_version >= 1),
  family_id text check (family_id is null or char_length(family_id) between 1 and 100),
  skill_id uuid references public.skills(id) on delete set null,
  subskill_id text check (subskill_id is null or char_length(subskill_id) between 1 and 100),
  objective_id text check (objective_id is null or char_length(objective_id) between 1 and 100),
  difficulty smallint check (difficulty between 1 and 5),
  purpose text not null check (purpose in ('daily','practice','skill','course','adaptive')),
  served_at timestamptz not null default now(),
  answered_at timestamptz,
  selected_index smallint check (selected_index between -1 and 5),
  is_correct boolean,
  -- Unanswered rows carry no answer data; answered rows always carry a verdict.
  constraint question_exposures_answer_shape check (
    (answered_at is null and selected_index is null and is_correct is null)
    or (answered_at is not null and is_correct is not null)
  ),
  constraint question_exposures_user_session_question_key unique (user_id, session_id, question_id)
);
create index if not exists question_exposures_user_served_idx
  on public.question_exposures (user_id, served_at desc);
create index if not exists question_exposures_user_question_idx
  on public.question_exposures (user_id, question_id);
create index if not exists question_exposures_user_family_idx
  on public.question_exposures (user_id, family_id);

alter table public.question_exposures enable row level security;
revoke all on public.question_exposures from public, anon, authenticated;
grant select on public.question_exposures to authenticated;
grant all on public.question_exposures to service_role;
drop policy if exists question_exposures_owner_read on public.question_exposures;
create policy question_exposures_owner_read on public.question_exposures
  for select to authenticated using ((select auth.uid()) = user_id);

-- Platform default privileges grant browser roles sequence access; identity
-- values are only needed by the service role.
do $$ declare seq text := pg_get_serial_sequence('public.question_exposures', 'id'); begin
  execute format('revoke all on sequence %s from public, anon, authenticated', seq);
  execute format('grant usage, select on sequence %s to service_role', seq);
end $$;

comment on table public.question_exposures is
  'Learning Engine V2 (D4): one row per question served to a learner, written by the service role at assessment creation; answer fields are filled only by vf_commit_assessment_v2. Learners may read their own rows; browsers cannot write.';
comment on column public.question_exposures.session_id is
  'Assessment id (the sealed token id or assessment_sessions.id) used as p_id when the assessment is committed.';
comment on column public.question_exposures.question_version is
  'Authored version of the question content served; reports and evidence refer to this version.';
comment on column public.question_exposures.selected_index is
  'Selected option index (-1 = no answer). Null until answered; may stay null on an answered row.';
comment on column public.question_exposures.answered_at is
  'Set once by vf_commit_assessment_v2. Null rows are served-but-unanswered (abandoned) exposures that still count for repeat avoidance.';
comment on constraint question_exposures_answer_shape on public.question_exposures is
  'Answer fields are all null (unanswered) or answered_at and is_correct are both set.';
comment on index public.question_exposures_user_served_idx is 'Recent exposures per learner (recent_question_ids, D5).';
comment on index public.question_exposures_user_question_idx is 'Per-question repeat lookups per learner (seen_question_ids, D5).';
comment on index public.question_exposures_user_family_idx is 'Per-family repeat lookups per learner (seen_family_ids, D5).';
comment on policy question_exposures_owner_read on public.question_exposures is
  'A learner may read only their own exposures. No browser insert/update/delete policy exists by design.';

-- ---------------------------------------------------------------------------
-- 2. user_review_schedule: spaced repetition per review key (D9).
-- ---------------------------------------------------------------------------
create table if not exists public.user_review_schedule (
  user_id uuid not null references auth.users(id) on delete cascade,
  review_key text not null check (char_length(review_key) between 1 and 200),
  skill_id uuid references public.skills(id) on delete set null,
  step smallint not null default 0 check (step between 0 and 5),
  due_at timestamptz not null,
  last_correct boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, review_key)
);
create index if not exists user_review_schedule_user_due_idx
  on public.user_review_schedule (user_id, due_at);

alter table public.user_review_schedule enable row level security;
revoke all on public.user_review_schedule from public, anon, authenticated;
grant select on public.user_review_schedule to authenticated;
grant all on public.user_review_schedule to service_role;
drop policy if exists user_review_schedule_owner_read on public.user_review_schedule;
create policy user_review_schedule_owner_read on public.user_review_schedule
  for select to authenticated using ((select auth.uid()) = user_id);

comment on table public.user_review_schedule is
  'Learning Engine V2 (D9): spaced-repetition state per learner and review key (objective_id, else family_id, else question_id). Intervals 1,3,7,14,30,60 days indexed by step. Written only by vf_commit_assessment_v2 / service role; learners read their own rows.';
comment on column public.user_review_schedule.step is 'Index into the 1,3,7,14,30,60-day interval ladder (0..5).';
comment on column public.user_review_schedule.due_at is 'When this key is next due for review.';
comment on index public.user_review_schedule_user_due_idx is 'Due-review lookups per learner.';
comment on policy user_review_schedule_owner_read on public.user_review_schedule is
  'A learner may read only their own review schedule. Writes are service role only.';

-- ---------------------------------------------------------------------------
-- 3. question_reports: learner-filed question quality reports.
-- ---------------------------------------------------------------------------
create table if not exists public.question_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id text not null check (char_length(question_id) between 1 and 100),
  question_version integer not null default 1 check (question_version >= 1),
  session_id uuid,
  reason text not null check (reason in ('incorrect_answer','multiple_valid','unclear','outdated',
                                         'irrelevant','wrong_difficulty','repetitive')),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','triaged','resolved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz
);
create unique index if not exists question_reports_one_open_idx
  on public.question_reports (user_id, question_id, reason) where status = 'open';
create index if not exists question_reports_user_created_idx
  on public.question_reports (user_id, created_at desc);
create index if not exists question_reports_status_created_idx
  on public.question_reports (status, created_at desc);

alter table public.question_reports enable row level security;
revoke all on public.question_reports from public, anon, authenticated;
-- Column grants: a learner can only name the question, reason and details
-- (user_id is also allowed but must equal auth.uid()). Status, review fields,
-- id and created_at keep their defaults. Staff may update only triage fields.
grant select on public.question_reports to authenticated;
grant insert (user_id, question_id, question_version, session_id, reason, details)
  on public.question_reports to authenticated;
grant update (status, reviewed_by, reviewed_at) on public.question_reports to authenticated;
grant all on public.question_reports to service_role;

drop policy if exists question_reports_owner_insert on public.question_reports;
create policy question_reports_owner_insert on public.question_reports
  for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'open'
              and reviewed_by is null and reviewed_at is null);
drop policy if exists question_reports_owner_or_staff_read on public.question_reports;
create policy question_reports_owner_or_staff_read on public.question_reports
  for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
drop policy if exists question_reports_staff_triage on public.question_reports;
create policy question_reports_staff_triage on public.question_reports
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin())
              and (reviewed_by is null or reviewed_by = (select auth.uid())));
-- No delete policy or grant: reports are retained for content audit.

-- Abuse limit: at most 30 reports per learner in any rolling 24 hours. A
-- per-learner advisory lock (distinct key from grading) makes the count exact
-- under concurrent inserts.
create or replace function public.vf_question_report_rate_limit()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('question_reports:' || new.user_id::text, 0));
  if (select count(*) from public.question_reports
      where user_id = new.user_id and created_at > now() - interval '24 hours') >= 30 then
    raise exception 'Question report limit reached' using errcode = '54000';
  end if;
  return new;
end $$;
revoke all on function public.vf_question_report_rate_limit() from public, anon, authenticated;
drop trigger if exists vf_question_report_rate_limit on public.question_reports;
create trigger vf_question_report_rate_limit before insert on public.question_reports
  for each row execute function public.vf_question_report_rate_limit();

comment on table public.question_reports is
  'Learning Engine V2: learner reports about a served question. Learners insert open reports for themselves and read their own; admins (public.is_admin) read all and update status/reviewed_*. No deletes. Capped at 30 per learner per 24h.';
comment on column public.question_reports.details is 'Optional learner explanation, at most 1000 characters. Untrusted free text.';
comment on column public.question_reports.status is 'open -> triaged -> resolved | rejected. Only staff or the service role change it.';
comment on index public.question_reports_one_open_idx is 'One open report per learner, question and reason.';
comment on index public.question_reports_user_created_idx is 'Per-learner rate-limit counting and own-report listing.';
comment on index public.question_reports_status_created_idx is 'Staff triage queue.';
comment on policy question_reports_owner_insert on public.question_reports is
  'A learner may file only their own open, unreviewed report (column grants restrict the writable columns).';
comment on policy question_reports_owner_or_staff_read on public.question_reports is
  'A learner reads their own reports; admins read all.';
comment on policy question_reports_staff_triage on public.question_reports is
  'Admins may update status/reviewed_by/reviewed_at only (column grants); reviewed_by must be null or themselves.';
comment on function public.vf_question_report_rate_limit() is
  'Trigger: rejects a question report when its learner already filed 30 in the last 24 hours (errcode 54000).';
comment on trigger vf_question_report_rate_limit on public.question_reports is
  'Per-learner 24-hour question report cap.';

-- ---------------------------------------------------------------------------
-- 4. assessment_sessions: adaptive server-side state (D7). Holds answer keys.
-- ---------------------------------------------------------------------------
create table if not exists public.assessment_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  skill_id uuid references public.skills(id) on delete cascade,
  purpose text not null check (purpose in ('daily','practice','skill','course','adaptive')),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  step integer not null default 0 check (step >= 0),
  status text not null default 'active' check (status in ('active','completed','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Replay protection relies on vf_submission_ledger, which is retained 7 days.
  constraint assessment_sessions_bounded_lifetime check (expires_at <= created_at + interval '7 days')
);
create index if not exists assessment_sessions_user_status_idx
  on public.assessment_sessions (user_id, status, expires_at);

alter table public.assessment_sessions enable row level security;
-- No policies: with RLS on and no grants, browsers cannot see or change sessions.
revoke all on public.assessment_sessions from public, anon, authenticated;
grant all on public.assessment_sessions to service_role;

comment on table public.assessment_sessions is
  'Learning Engine V2 (D7): adaptive assessment state including answer keys. Service role only: RLS enabled with no policies and no anon/authenticated grants. Advance only via vf_advance_assessment_session (compare-and-swap on step).';
comment on column public.assessment_sessions.state is 'Server-only adaptive state (served questions, answer keys, responses). Never send to a browser.';
comment on column public.assessment_sessions.step is 'Monotonic step counter used for compare-and-swap; prevents forking/replaying an earlier step.';
comment on constraint assessment_sessions_bounded_lifetime on public.assessment_sessions is
  'Sessions must expire within the 7-day vf_submission_ledger retention so commit replay protection outlives them.';
comment on index public.assessment_sessions_user_status_idx is 'Active-session lookups and expiry sweeps per learner.';

create or replace function public.vf_advance_assessment_session(
  p_id uuid, p_user_id uuid, p_expected_step integer, p_state jsonb
) returns boolean language plpgsql set search_path = public, pg_temp as $$
begin
  if p_id is null or p_user_id is null or p_expected_step is null or p_expected_step < 0
     or jsonb_typeof(p_state) is distinct from 'object' then
    raise exception 'Invalid assessment session advance' using errcode = '22023';
  end if;
  update public.assessment_sessions
     set state = p_state, step = step + 1, updated_at = now()
   where id = p_id and user_id = p_user_id and step = p_expected_step
     and status = 'active' and expires_at > now();
  return found;
end $$;
revoke all on function public.vf_advance_assessment_session(uuid,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.vf_advance_assessment_session(uuid,uuid,integer,jsonb) to service_role;
comment on function public.vf_advance_assessment_session(uuid,uuid,integer,jsonb) is
  'Service role only (security invoker): compare-and-swap advance of an active, unexpired adaptive session owned by p_user_id from p_expected_step to p_expected_step+1. Returns false for a stale step, wrong owner, completed or expired session.';

-- ---------------------------------------------------------------------------
-- 5. vf_commit_assessment_v2: evidence-recording wrapper around v1 (D8).
-- ---------------------------------------------------------------------------
-- Advisory-lock re-entrancy: PostgreSQL documents (Explicit Locking, "Advisory
-- Locks") that "if a session already holds a given advisory lock, additional
-- requests by it will always succeed, even if other sessions are awaiting the
-- lock ... regardless of whether the existing lock hold and new request are at
-- session level or transaction level." v2 and v1 run in the same session and
-- transaction, so v1's pg_advisory_xact_lock on the same key succeeds
-- immediately; both holds are released together at commit/rollback. Taking the
-- lock in v2 first makes the replay check and evidence validation serialize
-- with every other grading call for this learner.
create or replace function public.vf_commit_assessment_v2(
  p_id uuid, p_user_id uuid, p_grade jsonb, p_answers jsonb, p_evidence jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prior public.vf_submission_ledger;
  v_result jsonb;
  review jsonb := p_grade->'review';
  n integer;
  matched integer;
  v_purpose text := p_grade#>>'{metadata,purpose}';
  -- D17: metadata.mode = 'adaptive' marks an ability-targeted skill check. v1
  -- reads only metadata.purpose, .difficulty, .courseId and .skillId (verified
  -- against the version in force, 20261110130000_resource_progress_scope.sql),
  -- so the extra 'mode' key passes through v1 unread and unchanged.
  v_adaptive boolean := coalesce(p_grade#>>'{metadata,mode}' = 'adaptive', false);
  v_skill uuid;
  v_score_row public.user_skill_scores;
  v_had_score boolean := false;
  v_roadmap jsonb;
begin
  -- Pure argument checks only: a null user would make the lock key null and
  -- pg_advisory_xact_lock (strict) would silently not lock.
  if p_id is null or p_user_id is null or p_grade->>'assessmentId' is distinct from p_id::text then
    raise exception 'Invalid verified grade' using errcode = '22023';
  end if;
  -- Same key as vf_commit_assessment / vf_claim_submission.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  -- Replay: return the exact stored result and record no new evidence.
  select * into prior from vf_submission_ledger where id = p_id;
  if found then
    if prior.user_id <> p_user_id then
      raise exception 'Submission owner mismatch' using errcode = '42501';
    end if;
    if prior.status = 'completed' then return prior.result; end if;
    -- pending/failed legacy rows: v1 below raises 55000 before any write.
  end if;

  -- Evidence must describe exactly the graded questions, with the same verdicts.
  if jsonb_typeof(review) is distinct from 'array' or jsonb_typeof(p_evidence) is distinct from 'array' then
    raise exception 'Evidence does not match verified grade' using errcode = '22023';
  end if;
  n := jsonb_array_length(review);
  if n not between 1 and 20 or jsonb_array_length(p_evidence) <> n
     or p_grade->>'total' is distinct from n::text
     or p_grade->>'correct' is distinct from
        (select count(*) from jsonb_array_elements(review) r where r->'is_correct' = 'true'::jsonb)::text
     or (select count(distinct r->>'id') from jsonb_array_elements(review) r) <> n
     or (select count(distinct e->>'question_id') from jsonb_array_elements(p_evidence) e) <> n then
    raise exception 'Evidence does not match verified grade' using errcode = '22023';
  end if;
  -- CASE guards every cast: SQL does not guarantee AND evaluation order, and a
  -- malformed value must fail as 22023 rather than as a cast error.
  select count(*) into matched
    from jsonb_array_elements(p_evidence) e
    join jsonb_array_elements(review) r on r->>'id' = e->>'question_id'
   where case when jsonb_typeof(e) <> 'object' then false else
           jsonb_typeof(e->'question_id') = 'string' and char_length(e->>'question_id') between 1 and 100
       and jsonb_typeof(e->'is_correct') = 'boolean' and r->'is_correct' = e->'is_correct'
       and r->'selected_index' = e->'selected_index'
       and case when jsonb_typeof(e->'selected_index') = 'number'
                then (e->>'selected_index')::numeric in (-1, 0, 1, 2, 3, 4, 5) else false end
       and jsonb_typeof(e->'review_key') = 'string' and char_length(e->>'review_key') between 1 and 200
       and case coalesce(jsonb_typeof(e->'question_version'), 'null')
             when 'null' then true
             when 'number' then (e->>'question_version')::numeric between 1 and 2147483647
                            and (e->>'question_version')::numeric = trunc((e->>'question_version')::numeric)
             else false end
       and case coalesce(jsonb_typeof(e->'difficulty'), 'null')
             when 'null' then true
             when 'number' then (e->>'difficulty')::numeric in (1, 2, 3, 4, 5)
             else false end
       and case coalesce(jsonb_typeof(e->'skill_id'), 'null')
             when 'null' then true
             when 'string' then e->>'skill_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             else false end
       and case coalesce(jsonb_typeof(e->'family_id'), 'null')
             when 'null' then true when 'string' then char_length(e->>'family_id') between 1 and 100 else false end
       and case coalesce(jsonb_typeof(e->'subskill_id'), 'null')
             when 'null' then true when 'string' then char_length(e->>'subskill_id') between 1 and 100 else false end
       and case coalesce(jsonb_typeof(e->'objective_id'), 'null')
             when 'null' then true when 'string' then char_length(e->>'objective_id') between 1 and 100 else false end
         end;
  if matched <> n then
    raise exception 'Evidence does not match verified grade' using errcode = '22023';
  end if;

  -- D17: adaptive items are chosen near the learner's ability, so percent
  -- correct converges (~60%) for everyone and must not feed the legacy 0.7/0.3
  -- user_skill_scores blend or user_roadmap.progress. Snapshot both (including
  -- the absence of a score row) before v1 and restore them exactly afterwards.
  -- Skill purpose awards no XP, attempt row or course completion in v1.
  if v_adaptive then
    if v_purpose is distinct from 'skill'
       or coalesce(p_grade#>>'{metadata,skillId}', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Adaptive mode requires a skill assessment' using errcode = '22023';
    end if;
    v_skill := (p_grade#>>'{metadata,skillId}')::uuid;
    select * into v_score_row from public.user_skill_scores
     where user_id = p_user_id and skill_id = v_skill for update;
    v_had_score := found;
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_roadmap
      from (select id, progress, updated_at from public.user_roadmap
             where user_id = p_user_id and skill_id = v_skill for update) r;
  end if;

  -- The audited v1 RPC: validation, ledger, scores, XP; same transaction.
  v_result := public.vf_commit_assessment(p_id, p_user_id, p_grade, p_answers);

  if v_adaptive then
    if v_had_score then
      update public.user_skill_scores set score = v_score_row.score, updated_at = v_score_row.updated_at
       where user_id = p_user_id and skill_id = v_skill;
    else
      delete from public.user_skill_scores where user_id = p_user_id and skill_id = v_skill;
    end if;
    update public.user_roadmap r set progress = s.progress, updated_at = s.updated_at
      from jsonb_populate_recordset(null::public.user_roadmap, v_roadmap) s
     where r.id = s.id;
    -- Report the unchanged legacy score, and store the same JSON in the ledger
    -- so a replay returns an identical result.
    v_result := v_result || jsonb_build_object(
      'skillScores', jsonb_build_array(jsonb_build_object(
        'skill_id', v_skill,
        'skill_name', v_result#>'{skillScores,0,skill_name}',
        'score', case when v_had_score then to_jsonb(v_score_row.score) else 'null'::jsonb end)),
      'legacyScoreUnchanged', true);
    update public.vf_submission_ledger set result = v_result
     where id = p_id and user_id = p_user_id and status = 'completed';
  end if;

  -- A second daily token on the same UTC day is not counted by v1 (no score or
  -- XP); keep evidence consistent with what was counted. The ledger now holds
  -- this result, so a replay returns it without evidence as well.
  if coalesce((v_result->>'alreadyCompleted')::boolean, false) then
    update public.assessment_sessions set status = 'completed', updated_at = now()
     where id = p_id and user_id = p_user_id and status = 'active';
    return v_result;
  end if;

  -- Fill answer fields on the serve-time exposure rows (write-once), inserting
  -- a row when the best-effort serve-time insert never happened (D4).
  insert into public.question_exposures as x
    (user_id, session_id, question_id, question_version, family_id, skill_id, subskill_id,
     objective_id, difficulty, purpose, served_at, answered_at, selected_index, is_correct)
  select p_user_id, p_id, e->>'question_id', coalesce((e->>'question_version')::integer, 1),
         e->>'family_id', (e->>'skill_id')::uuid, e->>'subskill_id', e->>'objective_id',
         (e->>'difficulty')::smallint, v_purpose, now(), now(),
         (e->>'selected_index')::smallint, (e->>'is_correct')::boolean
    from jsonb_array_elements(p_evidence) e
  on conflict (user_id, session_id, question_id) do update
     set answered_at = excluded.answered_at,
         selected_index = excluded.selected_index,
         is_correct = excluded.is_correct,
         family_id = coalesce(x.family_id, excluded.family_id),
         skill_id = coalesce(x.skill_id, excluded.skill_id),
         subskill_id = coalesce(x.subskill_id, excluded.subskill_id),
         objective_id = coalesce(x.objective_id, excluded.objective_id),
         difficulty = coalesce(x.difficulty, excluded.difficulty)
   where x.answered_at is null;

  -- Spaced repetition (D9), one update per review key per assessment: the key
  -- counts as correct only if every answer for it was correct. Correct advances
  -- one step (capped at 5; a new key starts at step 0, matching
  -- lib/learningEngine/repetition.ts); incorrect resets to step 0. due_at uses
  -- the NEW step's interval from 1,3,7,14,30,60 days.
  insert into public.user_review_schedule as s
    (user_id, review_key, skill_id, step, due_at, last_correct, updated_at)
  select p_user_id, k.review_key, k.skill_id, 0, now() + interval '1 day', k.correct, now()
    from (select e->>'review_key' as review_key,
                 bool_and((e->>'is_correct')::boolean) as correct,
                 (array_agg((e->>'skill_id')::uuid order by o) filter (where e->>'skill_id' is not null))[1] as skill_id
            from jsonb_array_elements(p_evidence) with ordinality as t(e, o)
           group by e->>'review_key') k
  on conflict (user_id, review_key) do update
     set step = case when excluded.last_correct then least(s.step + 1, 5) else 0 end,
         due_at = now() + make_interval(days => (array[1,3,7,14,30,60])[
                    (case when excluded.last_correct then least(s.step + 1, 5) else 0 end) + 1]),
         last_correct = excluded.last_correct,
         skill_id = coalesce(excluded.skill_id, s.skill_id),
         updated_at = excluded.updated_at;

  -- A committed adaptive session can no longer be advanced.
  update public.assessment_sessions set status = 'completed', updated_at = now()
   where id = p_id and user_id = p_user_id and status = 'active';

  return v_result;
end $$;
revoke all on function public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb) to service_role;
comment on function public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb) is
  'Service role only (D8): takes the learner grading lock, returns a completed ledger replay without new evidence, validates p_evidence against p_grade.review (same ids, is_correct, selected_index), calls the unchanged vf_commit_assessment in the same transaction, then fills question_exposures answers, advances user_review_schedule and completes the matching assessment_sessions row. Returns v1''s result. D17: metadata.mode=''adaptive'' (skill purpose only) restores the legacy user_skill_scores row/absence and user_roadmap progress after v1, reports the unchanged legacy score with legacyScoreUnchanged=true and stores that result in the ledger.';

commit;

-- ---------------------------------------------------------------------------
-- Rollback (documented, NOT executed). Take a backup first. Dropping these
-- objects deletes Learning Engine V2 evidence, schedules and learner reports;
-- the v1 grading function and all pre-existing tables are unaffected. Disable
-- the LEARNING_V2_* flags and deploy an application that no longer calls these
-- objects before running it.
--
-- begin;
-- drop function if exists public.vf_commit_assessment_v2(uuid,uuid,jsonb,jsonb,jsonb);
-- drop function if exists public.vf_advance_assessment_session(uuid,uuid,integer,jsonb);
-- drop trigger if exists vf_question_report_rate_limit on public.question_reports;
-- drop function if exists public.vf_question_report_rate_limit();
-- drop table if exists public.assessment_sessions;
-- drop table if exists public.question_reports;
-- drop table if exists public.user_review_schedule;
-- drop table if exists public.question_exposures;
-- delete from public.vf_schema_releases where path = 'supabase/migrations/20261210120000_learning_engine_v2.sql';
-- commit;
-- ---------------------------------------------------------------------------
