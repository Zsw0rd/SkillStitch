begin;

-- Application-wide switches and inference budgets. A single row; service role only.
create table if not exists public.agent_runtime_config (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  llm_enabled boolean not null default false,
  global_daily_token_limit bigint not null default 2000000 check (global_daily_token_limit between 0 and 1000000000),
  global_daily_cost_limit_micros bigint not null default 2000000 check (global_daily_cost_limit_micros between 0 and 1000000000),
  user_daily_token_limit integer not null default 40000 check (user_daily_token_limit between 0 and 2000000),
  user_daily_call_limit integer not null default 40 check (user_daily_call_limit between 0 and 1000),
  updated_at timestamptz not null default now()
);
insert into public.agent_runtime_config (id) values (true) on conflict (id) do nothing;

create table if not exists public.agent_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','paused','disabled')),
  paused_until timestamptz,
  autonomy text not null default 'assist' check (autonomy in ('suggest','assist','autonomous')),
  allow_auto_reschedule boolean not null default true,
  allow_notifications boolean not null default true,
  allow_llm_tools boolean not null default true,
  allow_weekly_summary boolean not null default true,
  timezone text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  minutes_by_weekday smallint[] not null default '{30,30,30,30,30,60,0}' check (
    array_ndims(minutes_by_weekday) = 1 and cardinality(minutes_by_weekday) = 7
    and array_position(minutes_by_weekday, null) is null
    and 0 <= all(minutes_by_weekday) and 480 >= all(minutes_by_weekday)
  ),
  max_session_minutes smallint not null default 45 check (max_session_minutes between 10 and 180),
  horizon_days smallint not null default 7 check (horizon_days between 1 and 14),
  last_planned_on date,
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.agent_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 120),
  kind text not null check (kind in ('career','skill','assessment','habit')),
  role_id uuid references public.roles(id) on delete set null,
  skill_id uuid references public.skills(id) on delete set null,
  target_score smallint check (target_score between 0 and 100),
  target_date date,
  status text not null default 'active' check (status in ('active','paused','completed','archived')),
  created_by text not null check (created_by in ('user','agent')),
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_goals_user on public.agent_goals(user_id, status);

create table if not exists public.agent_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  version integer not null check (version > 0),
  status text not null check (status in ('active','superseded')),
  start_date date not null,
  horizon_days smallint not null check (horizon_days between 1 and 14),
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 16384),
  reason text not null check (char_length(reason) between 1 and 300),
  created_by text not null check (created_by in ('user','agent','system')),
  source_action_id uuid,
  created_at timestamptz not null default now(),
  unique (user_id, version),
  unique (id, user_id)
);
create unique index if not exists agent_plans_one_active on public.agent_plans(user_id) where status = 'active';

create table if not exists public.agent_plan_tasks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_key text not null check (char_length(task_key) between 1 and 200),
  kind text not null check (kind in ('assess','learn','practice','review')),
  skill_id uuid references public.skills(id) on delete set null,
  skill_name text not null check (char_length(skill_name) between 1 and 120),
  resource_id uuid references public.roadmap_courses(id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  scheduled_date date not null,
  minutes smallint not null check (minutes between 5 and 180),
  priority numeric(12,2) not null default 0,
  reason text not null check (char_length(reason) between 1 and 300),
  status text not null default 'pending' check (status in ('pending','done','skipped','missed','cancelled')),
  reschedule_count smallint not null default 0 check (reschedule_count between 0 and 10),
  carried_from_task_id uuid,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (plan_id, task_key),
  foreign key (plan_id, user_id) references public.agent_plans(id, user_id) on delete cascade
);
create index if not exists agent_plan_tasks_user_date on public.agent_plan_tasks(user_id, scheduled_date);
create index if not exists agent_plan_tasks_plan on public.agent_plan_tasks(plan_id, scheduled_date);

-- Structured memory: preferences and temporary constraints, never free-form transcripts.
create table if not exists public.agent_memory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('preference','constraint','note')),
  key text not null check (key ~ '^[a-z0-9_:.-]{1,64}$'),
  value jsonb not null check (pg_column_size(value) <= 2048),
  starts_on date,
  ends_on date,
  source text not null check (source in ('user','agent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on),
  unique (user_id, kind, key)
);

create table if not exists public.agent_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null check (tool ~ '^[a-z_]{1,48}$'),
  args jsonb not null default '{}'::jsonb check (pg_column_size(args) <= 4096),
  summary text not null check (char_length(summary) between 1 and 300),
  status text not null check (status in ('pending_approval','approved','executed','rejected','failed','undoing','undone','expired')),
  initiated_by text not null check (initiated_by in ('user','agent','system')),
  channel text not null check (channel in ('chat','control_centre','background')),
  requires_approval boolean not null default false,
  result jsonb check (result is null or pg_column_size(result) <= 4096),
  undo jsonb check (undo is null or pg_column_size(undo) <= 16384),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 160),
  expires_at timestamptz,
  decided_at timestamptz,
  executed_at timestamptz,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index if not exists agent_actions_user_recent on public.agent_actions(user_id, created_at desc);
create index if not exists agent_actions_pending on public.agent_actions(user_id) where status = 'pending_approval';

create table if not exists public.agent_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('plan_updated','tasks_missed','weekly_summary','approval_needed','assessment_followup','budget','system')),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 600),
  link text check (link is null or link ~ '^/[A-Za-z0-9/_?=&.%-]{0,200}$'),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 160),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  unique (user_id, dedupe_key)
);
create index if not exists agent_notifications_user_recent on public.agent_notifications(user_id, created_at desc);

-- Durable job queue. Rows inserted by evidence triggers in the same transaction act as the outbox.
create table if not exists public.agent_jobs (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  kind text not null check (kind in ('evidence_changed','resource_completed','practical_completed','daily_check','weekly_summary','replan')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4096),
  dedupe_key text not null unique check (char_length(dedupe_key) between 1 and 200),
  status text not null default 'queued' check (status in ('queued','running','done','dead','cancelled')),
  attempts smallint not null default 0 check (attempts >= 0),
  max_attempts smallint not null default 5 check (max_attempts between 1 and 20),
  run_after timestamptz not null default now(),
  locked_by text,
  locked_until timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists agent_jobs_ready on public.agent_jobs(run_after, id) where status = 'queued';
create index if not exists agent_jobs_running on public.agent_jobs(user_id) where status = 'running';
create index if not exists agent_jobs_user on public.agent_jobs(user_id, created_at desc);

create table if not exists public.agent_usage_global (
  day date primary key,
  calls integer not null default 0,
  budget_tokens bigint not null default 0,
  budget_cost_micros bigint not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  reasoning_tokens bigint not null default 0,
  cached_tokens bigint not null default 0,
  cost_micros bigint not null default 0,
  failures integer not null default 0
);

create table if not exists public.agent_usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  calls integer not null default 0,
  budget_tokens bigint not null default 0,
  budget_cost_micros bigint not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  reasoning_tokens bigint not null default 0,
  cached_tokens bigint not null default 0,
  cost_micros bigint not null default 0,
  failures integer not null default 0,
  primary key (user_id, day)
);

create table if not exists public.agent_model_calls (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  provider text not null check (provider ~ '^[a-z0-9_-]{1,32}$'),
  model text not null check (model ~ '^[a-z0-9][a-z0-9.-]{1,62}$'),
  purpose text not null check (purpose in ('chat','tool','summary','escalation','evaluation','moderation')),
  status text not null check (status in ('ok','error')),
  error_kind text check (error_kind is null or error_kind ~ '^[a-z_]{1,32}$'),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  reasoning_tokens integer not null default 0 check (reasoning_tokens >= 0),
  cached_tokens integer not null default 0 check (cached_tokens >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  latency_ms integer not null default 0 check (latency_ms >= 0),
  retries smallint not null default 0 check (retries between 0 and 5)
);
create index if not exists agent_model_calls_recent on public.agent_model_calls(created_at desc);
create index if not exists agent_model_calls_user on public.agent_model_calls(user_id, created_at desc);

-- Privileges: browsers may read their own rows; every write goes through server code with a verified identity.
alter table public.agent_runtime_config enable row level security;
alter table public.agent_profiles enable row level security;
alter table public.agent_goals enable row level security;
alter table public.agent_plans enable row level security;
alter table public.agent_plan_tasks enable row level security;
alter table public.agent_memory enable row level security;
alter table public.agent_actions enable row level security;
alter table public.agent_notifications enable row level security;
alter table public.agent_jobs enable row level security;
alter table public.agent_usage_global enable row level security;
alter table public.agent_usage_daily enable row level security;
alter table public.agent_model_calls enable row level security;

revoke all on public.agent_runtime_config, public.agent_profiles, public.agent_goals, public.agent_plans,
  public.agent_plan_tasks, public.agent_memory, public.agent_actions, public.agent_notifications,
  public.agent_jobs, public.agent_usage_global, public.agent_usage_daily, public.agent_model_calls
  from public, anon, authenticated;
revoke all on sequence public.agent_jobs_id_seq, public.agent_model_calls_id_seq from public, anon, authenticated;
grant usage on sequence public.agent_jobs_id_seq, public.agent_model_calls_id_seq to service_role;

grant select on public.agent_profiles, public.agent_goals, public.agent_plans, public.agent_plan_tasks,
  public.agent_memory, public.agent_notifications, public.agent_usage_daily to authenticated;
grant select (id, user_id, tool, args, summary, status, initiated_by, channel, requires_approval, result,
  expires_at, decided_at, executed_at, undone_at, created_at, updated_at) on public.agent_actions to authenticated;

grant select, insert, update, delete on public.agent_profiles, public.agent_goals, public.agent_plans,
  public.agent_plan_tasks, public.agent_memory, public.agent_actions, public.agent_notifications, public.agent_jobs
  to service_role;
grant select, update on public.agent_runtime_config to service_role;
grant select, insert, update, delete on public.agent_usage_global, public.agent_usage_daily, public.agent_model_calls to service_role;

do $$
declare v_table text;
begin
  foreach v_table in array array['agent_profiles','agent_goals','agent_plans','agent_plan_tasks','agent_memory','agent_actions','agent_notifications','agent_usage_daily'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = v_table and policyname = v_table || '_owner_select') then
      execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))', v_table || '_owner_select', v_table);
    end if;
  end loop;
end $$;

create or replace function public.vf_agent_touch_row()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'agent_profiles' then
    if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
      raise exception 'Unsupported timezone' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' and tg_table_name in ('agent_profiles','agent_goals') then
    new.revision := old.revision + 1;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

create or replace trigger agent_profiles_touch before insert or update on public.agent_profiles
  for each row execute function public.vf_agent_touch_row();
create or replace trigger agent_goals_touch before update on public.agent_goals
  for each row execute function public.vf_agent_touch_row();
create or replace trigger agent_memory_touch before update on public.agent_memory
  for each row execute function public.vf_agent_touch_row();
create or replace trigger agent_actions_touch before update on public.agent_actions
  for each row execute function public.vf_agent_touch_row();
create or replace trigger agent_plan_tasks_touch before update on public.agent_plan_tasks
  for each row execute function public.vf_agent_touch_row();

-- Outbox capture. Must never break grading or progress writes, so failures are swallowed in a subtransaction.
create or replace function public.vf_agent_capture_evidence()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_kind text := tg_argv[0];
begin
  if new.user_id is null then return null; end if;
  begin
    if exists (select 1 from public.agent_runtime_config c where c.id and c.enabled)
      and exists (select 1 from public.agent_profiles p where p.user_id = new.user_id and p.status = 'active') then
      insert into public.agent_jobs (user_id, kind, dedupe_key, payload, run_after)
        values (new.user_id, v_kind, v_kind || ':' || new.user_id::text || ':' || txid_current()::text,
          jsonb_build_object('source', tg_table_name), clock_timestamp() + interval '5 seconds')
        on conflict (dedupe_key) do nothing;
    end if;
  exception when others then
    raise warning 'agent evidence capture skipped (%)', sqlstate;
  end;
  return null;
end $$;

create or replace trigger agent_evidence_skill_scores after insert or update of score on public.user_skill_scores
  for each row execute function public.vf_agent_capture_evidence('evidence_changed');
create or replace trigger agent_evidence_resources after update of completed on public.roadmap_courses
  for each row when (new.completed and not old.completed) execute function public.vf_agent_capture_evidence('resource_completed');
create or replace trigger agent_evidence_practical after insert on public.practical_run_results
  for each row execute function public.vf_agent_capture_evidence('practical_completed');

create or replace function public.vf_agent_enqueue(p_user_id uuid, p_kind text, p_dedupe_key text, p_payload jsonb default '{}'::jsonb, p_delay_seconds integer default 0)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
begin
  if p_delay_seconds is null or p_delay_seconds not between 0 and 604800 then raise exception 'Invalid job delay' using errcode = '22023'; end if;
  insert into public.agent_jobs (user_id, kind, dedupe_key, payload, run_after)
    values (p_user_id, p_kind, p_dedupe_key, coalesce(p_payload, '{}'::jsonb), clock_timestamp() + make_interval(secs => p_delay_seconds))
    on conflict (dedupe_key) do nothing;
  return found;
end $$;

-- Claims ready jobs with a visibility timeout. At most one running job per learner across all workers.
create or replace function public.vf_agent_claim_jobs(p_worker text, p_limit integer, p_visibility_seconds integer)
returns setof public.agent_jobs language plpgsql set search_path = pg_catalog, public as $$
declare
  v_job public.agent_jobs;
  v_claimed integer := 0;
begin
  if p_worker is null or p_worker !~ '^[A-Za-z0-9_.:-]{1,64}$' or p_limit is null or p_limit not between 1 and 50
    or p_visibility_seconds is null or p_visibility_seconds not between 10 and 900 then
    raise exception 'Invalid job claim' using errcode = '22023';
  end if;

  -- Serialize claims with the operator's switch so no new batch starts after a pause commits.
  perform 1 from public.agent_runtime_config where id and enabled for share;
  if not found then return; end if;

  update public.agent_jobs set
    status = case when attempts >= max_attempts then 'dead' else 'queued' end,
    finished_at = case when attempts >= max_attempts then clock_timestamp() end,
    locked_by = null, locked_until = null,
    last_error = coalesce(last_error, 'Visibility timeout expired'), updated_at = clock_timestamp()
  where status = 'running' and locked_until < clock_timestamp();

  for v_job in
    select * from public.agent_jobs
    where status = 'queued' and run_after <= clock_timestamp()
    order by run_after, id
    limit p_limit * 4
    for update skip locked
  loop
    exit when v_claimed >= p_limit;
    if v_job.user_id is not null then
      continue when not pg_try_advisory_xact_lock(hashtextextended('vf-agent-user:' || v_job.user_id::text, 0));
      continue when exists (select 1 from public.agent_jobs r where r.user_id = v_job.user_id and r.status = 'running');
    end if;
    update public.agent_jobs set status = 'running', attempts = attempts + 1, locked_by = p_worker,
      locked_until = clock_timestamp() + make_interval(secs => p_visibility_seconds), updated_at = clock_timestamp()
    where id = v_job.id
    returning * into v_job;
    v_claimed := v_claimed + 1;
    return next v_job;
  end loop;
end $$;

create or replace function public.vf_agent_finish_job(p_id bigint, p_worker text, p_outcome text, p_error text default null, p_retry_seconds integer default null)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
begin
  if p_outcome is null or p_outcome not in ('done','retry','cancelled','dead') then
    raise exception 'Invalid job outcome' using errcode = '22023';
  end if;
  update public.agent_jobs set
    status = case
      when p_outcome in ('done','cancelled','dead') then p_outcome
      when attempts >= max_attempts then 'dead'
      else 'queued' end,
    run_after = case when p_outcome = 'retry' then
      clock_timestamp() + make_interval(secs => greatest(5, least(3600, coalesce(p_retry_seconds, (15 * power(2, least(attempts, 8)))::integer))))
      else run_after end,
    finished_at = case when p_outcome <> 'retry' or attempts >= max_attempts then clock_timestamp() end,
    locked_by = null, locked_until = null,
    last_error = case when p_error is null then last_error else left(p_error, 500) end,
    updated_at = clock_timestamp()
  where id = p_id and status = 'running' and locked_by = p_worker;
  return found;
end $$;

-- Shared scheduler: one idempotent daily check per active learner (local date), weekly summary on local Mondays.
create or replace function public.vf_agent_schedule_sweep(p_limit integer default 500)
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare v_count integer := 0; v_more integer;
begin
  if p_limit is null or p_limit not between 1 and 5000 then raise exception 'Invalid sweep limit' using errcode = '22023'; end if;
  if not exists (select 1 from public.agent_runtime_config where id and enabled) then return 0; end if;

  update public.agent_profiles set status = 'active', paused_until = null
    where status = 'paused' and paused_until is not null and paused_until <= clock_timestamp();

  with due as (
    select p.user_id, (clock_timestamp() at time zone p.timezone)::date as local_day
    from public.agent_profiles p
    where p.status = 'active'
  ), pending as (
    select d.user_id, d.local_day, 'daily:' || d.user_id::text || ':' || d.local_day::text as dedupe_key
    from due d
    where not exists (select 1 from public.agent_jobs j where j.dedupe_key = 'daily:' || d.user_id::text || ':' || d.local_day::text)
    limit p_limit
  )
  insert into public.agent_jobs (user_id, kind, dedupe_key, payload)
    select user_id, 'daily_check', dedupe_key, jsonb_build_object('local_day', local_day) from pending
    on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;

  with due as (
    select p.user_id, (clock_timestamp() at time zone p.timezone)::date as local_day
    from public.agent_profiles p
    where p.status = 'active' and p.allow_weekly_summary
  ), pending as (
    select d.user_id, d.local_day, 'weekly:' || d.user_id::text || ':' || to_char(d.local_day, 'IYYY-IW') as dedupe_key
    from due d
    where extract(isodow from d.local_day) = 1
      and not exists (select 1 from public.agent_jobs j where j.dedupe_key = 'weekly:' || d.user_id::text || ':' || to_char(d.local_day, 'IYYY-IW'))
    limit p_limit
  )
  insert into public.agent_jobs (user_id, kind, dedupe_key, payload, run_after)
    select user_id, 'weekly_summary', dedupe_key, jsonb_build_object('local_day', local_day), clock_timestamp() + interval '2 minutes' from pending
    on conflict (dedupe_key) do nothing;
  get diagnostics v_more = row_count;
  return v_count + v_more;
end $$;

-- Atomically supersedes the active plan. Optimistic concurrency on the active version.
create or replace function public.vf_agent_replace_plan(
  p_user_id uuid, p_expected_version integer, p_start_date date, p_horizon_days integer, p_summary jsonb,
  p_reason text, p_created_by text, p_tasks jsonb, p_dropped uuid[], p_carried uuid[], p_action_id uuid default null
)
returns jsonb language plpgsql set search_path = pg_catalog, public as $$
declare
  v_current public.agent_plans;
  v_plan public.agent_plans;
  v_version integer;
  v_closed integer := 0;
  v_count integer;
  v_inserted integer;
begin
  if p_tasks is null or jsonb_typeof(p_tasks) <> 'array' or jsonb_array_length(p_tasks) > 60 then
    raise exception 'Invalid plan tasks' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('vf-agent-plan:' || p_user_id::text, 0));

  select * into v_current from public.agent_plans where user_id = p_user_id and status = 'active' for update;
  if coalesce(v_current.version, 0) <> coalesce(p_expected_version, 0) then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', coalesce(v_current.version, 0));
  end if;

  if v_current.id is not null then
    update public.agent_plan_tasks set status = 'missed'
      where plan_id = v_current.id and status = 'pending' and scheduled_date < p_start_date;
    get diagnostics v_closed = row_count;
    update public.agent_plan_tasks set status = 'cancelled'
      where plan_id = v_current.id and status = 'pending' and scheduled_date >= p_start_date;
    get diagnostics v_count = row_count;
    v_closed := v_closed + v_count;
    update public.agent_plans set status = 'superseded' where id = v_current.id;
  end if;

  select coalesce(max(version), 0) + 1 into v_version from public.agent_plans where user_id = p_user_id;
  insert into public.agent_plans (user_id, version, status, start_date, horizon_days, summary, reason, created_by, source_action_id)
    values (p_user_id, v_version, 'active', p_start_date, p_horizon_days, coalesce(p_summary, '{}'::jsonb), p_reason, p_created_by, p_action_id)
    returning * into v_plan;

  insert into public.agent_plan_tasks (plan_id, user_id, task_key, kind, skill_id, skill_name, resource_id, title,
    scheduled_date, minutes, priority, reason, reschedule_count, carried_from_task_id)
  select v_plan.id, p_user_id, t.key, t.kind, t.skill_id, t.skill_name, t.resource_id, t.title,
    t.scheduled_date, t.minutes, coalesce(t.priority, 0), t.reason, coalesce(t.reschedule_count, 0), t.carried_from_task_id
  from jsonb_to_recordset(p_tasks) as t(key text, kind text, skill_id uuid, skill_name text, resource_id uuid, title text,
    scheduled_date date, minutes integer, priority numeric, reason text, reschedule_count integer, carried_from_task_id uuid)
  where t.scheduled_date between p_start_date and p_start_date + (p_horizon_days - 1)
    and (t.resource_id is null or exists (select 1 from public.roadmap_courses c where c.id = t.resource_id and c.user_id = p_user_id))
    and (t.carried_from_task_id is null or exists (select 1 from public.agent_plan_tasks o
      where o.id = t.carried_from_task_id and o.user_id = p_user_id and o.plan_id = v_current.id));
  get diagnostics v_inserted = row_count;
  if v_inserted <> jsonb_array_length(p_tasks) then
    raise exception 'Plan contains tasks outside the learner scope' using errcode = '42501';
  end if;

  update public.agent_profiles set last_planned_on = p_start_date where user_id = p_user_id;
  return jsonb_build_object('ok', true, 'plan_id', v_plan.id, 'version', v_version, 'tasks', v_inserted, 'closed_tasks', v_closed);
end $$;

-- Learner self-reported task status. Never touches grading, completion or XP tables.
create or replace function public.vf_agent_set_task_status(p_user_id uuid, p_task_id uuid, p_status text)
returns jsonb language plpgsql set search_path = pg_catalog, public as $$
declare v_task public.agent_plan_tasks;
begin
  if p_status is null or p_status not in ('pending','done','skipped') then raise exception 'Invalid task status' using errcode = '22023'; end if;
  update public.agent_plan_tasks as task set status = p_status,
    completed_at = case when p_status = 'done' then clock_timestamp() end
  from public.agent_plans as plan
  where task.id = p_task_id and task.user_id = p_user_id and plan.id = task.plan_id and plan.user_id = p_user_id
    and plan.status = 'active' and task.status in ('pending','done','skipped')
  returning task.* into v_task;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'id', v_task.id, 'status', v_task.status);
end $$;

create or replace function public.vf_agent_move_task(p_user_id uuid, p_task_id uuid, p_date date, p_expected_date date)
returns jsonb language plpgsql set search_path = pg_catalog, public as $$
declare v_task public.agent_plan_tasks;
begin
  update public.agent_plan_tasks as task set scheduled_date = p_date
  from public.agent_plans as plan
  where task.id = p_task_id and task.user_id = p_user_id and plan.id = task.plan_id and plan.user_id = p_user_id
    and plan.status = 'active' and task.status = 'pending' and task.scheduled_date = p_expected_date
    and p_date between plan.start_date and plan.start_date + 13
  returning task.* into v_task;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'id', v_task.id, 'scheduled_date', v_task.scheduled_date);
end $$;

-- Inference budget: reserve before a model call (global first, then learner), settle with actual usage afterwards.
create or replace function public.vf_agent_reserve_budget(p_user_id uuid, p_tokens integer, p_cost_micros bigint)
returns jsonb language plpgsql set search_path = pg_catalog, public as $$
declare
  v_config public.agent_runtime_config;
  v_day date := (clock_timestamp() at time zone 'UTC')::date;
begin
  if p_tokens is null or p_tokens not between 1 and 200000 or p_cost_micros is null or p_cost_micros not between 0 and 10000000 then
    raise exception 'Invalid budget reservation' using errcode = '22023';
  end if;
  select * into v_config from public.agent_runtime_config where id;
  if not found or not v_config.enabled or not v_config.llm_enabled then
    return jsonb_build_object('allowed', false, 'reason', 'disabled');
  end if;

  insert into public.agent_usage_global (day) values (v_day) on conflict (day) do nothing;
  update public.agent_usage_global set calls = calls + 1, budget_tokens = budget_tokens + p_tokens,
    budget_cost_micros = budget_cost_micros + p_cost_micros
  where day = v_day and budget_tokens + p_tokens <= v_config.global_daily_token_limit
    and budget_cost_micros + p_cost_micros <= v_config.global_daily_cost_limit_micros;
  if not found then return jsonb_build_object('allowed', false, 'reason', 'global_budget'); end if;

  if p_user_id is not null then
    insert into public.agent_usage_daily (user_id, day) values (p_user_id, v_day) on conflict (user_id, day) do nothing;
    update public.agent_usage_daily set calls = calls + 1, budget_tokens = budget_tokens + p_tokens,
      budget_cost_micros = budget_cost_micros + p_cost_micros
    where user_id = p_user_id and day = v_day and calls < v_config.user_daily_call_limit
      and budget_tokens + p_tokens <= v_config.user_daily_token_limit;
    if not found then
      update public.agent_usage_global set calls = calls - 1, budget_tokens = budget_tokens - p_tokens,
        budget_cost_micros = budget_cost_micros - p_cost_micros where day = v_day;
      return jsonb_build_object('allowed', false, 'reason', 'user_budget');
    end if;
  end if;
  return jsonb_build_object('allowed', true, 'day', v_day);
end $$;

create or replace function public.vf_agent_settle_usage(
  p_user_id uuid, p_day date, p_reserved_tokens integer, p_reserved_cost_micros bigint,
  p_provider text, p_model text, p_purpose text, p_status text, p_error_kind text,
  p_input_tokens integer, p_output_tokens integer, p_reasoning_tokens integer, p_cached_tokens integer,
  p_cost_micros bigint, p_latency_ms integer, p_retries integer
)
returns void language plpgsql set search_path = pg_catalog, public as $$
declare
  v_actual bigint := greatest(0, coalesce(p_input_tokens, 0)) + greatest(0, coalesce(p_output_tokens, 0)) + greatest(0, coalesce(p_reasoning_tokens, 0));
  v_failed integer := case when p_status = 'ok' then 0 else 1 end;
begin
  update public.agent_usage_global set
    budget_tokens = greatest(0, budget_tokens - p_reserved_tokens + v_actual),
    budget_cost_micros = greatest(0, budget_cost_micros - p_reserved_cost_micros + p_cost_micros),
    input_tokens = input_tokens + p_input_tokens, output_tokens = output_tokens + p_output_tokens,
    reasoning_tokens = reasoning_tokens + p_reasoning_tokens, cached_tokens = cached_tokens + p_cached_tokens,
    cost_micros = cost_micros + p_cost_micros, failures = failures + v_failed
  where day = p_day;
  if p_user_id is not null then
    update public.agent_usage_daily set
      budget_tokens = greatest(0, budget_tokens - p_reserved_tokens + v_actual),
      budget_cost_micros = greatest(0, budget_cost_micros - p_reserved_cost_micros + p_cost_micros),
      input_tokens = input_tokens + p_input_tokens, output_tokens = output_tokens + p_output_tokens,
      reasoning_tokens = reasoning_tokens + p_reasoning_tokens, cached_tokens = cached_tokens + p_cached_tokens,
      cost_micros = cost_micros + p_cost_micros, failures = failures + v_failed
    where user_id = p_user_id and day = p_day;
  end if;
  insert into public.agent_model_calls (user_id, provider, model, purpose, status, error_kind, input_tokens, output_tokens,
    reasoning_tokens, cached_tokens, cost_micros, latency_ms, retries)
  values (p_user_id, p_provider, p_model, p_purpose, p_status, p_error_kind, p_input_tokens, p_output_tokens,
    p_reasoning_tokens, p_cached_tokens, p_cost_micros, p_latency_ms, p_retries);
end $$;

create or replace function public.vf_agent_prune()
returns void language plpgsql set search_path = pg_catalog, public as $$
begin
  delete from public.agent_jobs where status in ('done','cancelled') and finished_at < clock_timestamp() - interval '14 days';
  delete from public.agent_jobs where status = 'dead' and finished_at < clock_timestamp() - interval '45 days';
  delete from public.agent_notifications where expires_at < clock_timestamp();
  delete from public.agent_model_calls where created_at < clock_timestamp() - interval '90 days';
  delete from public.agent_usage_daily where day < (clock_timestamp() at time zone 'UTC')::date - 400;
  update public.agent_actions set status = 'expired'
    where status = 'pending_approval' and expires_at < clock_timestamp();
  update public.agent_actions set status = 'failed', result = jsonb_build_object('error', 'Interrupted before completion')
    where status in ('approved','undoing') and updated_at < clock_timestamp() - interval '15 minutes';
end $$;

revoke all on function public.vf_agent_touch_row(), public.vf_agent_capture_evidence() from public, anon, authenticated;
revoke all on function
  public.vf_agent_enqueue(uuid,text,text,jsonb,integer),
  public.vf_agent_claim_jobs(text,integer,integer),
  public.vf_agent_finish_job(bigint,text,text,text,integer),
  public.vf_agent_schedule_sweep(integer),
  public.vf_agent_replace_plan(uuid,integer,date,integer,jsonb,text,text,jsonb,uuid[],uuid[],uuid),
  public.vf_agent_set_task_status(uuid,uuid,text),
  public.vf_agent_move_task(uuid,uuid,date,date),
  public.vf_agent_reserve_budget(uuid,integer,bigint),
  public.vf_agent_settle_usage(uuid,date,integer,bigint,text,text,text,text,text,integer,integer,integer,integer,bigint,integer,integer),
  public.vf_agent_prune()
  from public, anon, authenticated;
grant execute on function
  public.vf_agent_enqueue(uuid,text,text,jsonb,integer),
  public.vf_agent_claim_jobs(text,integer,integer),
  public.vf_agent_finish_job(bigint,text,text,text,integer),
  public.vf_agent_schedule_sweep(integer),
  public.vf_agent_replace_plan(uuid,integer,date,integer,jsonb,text,text,jsonb,uuid[],uuid[],uuid),
  public.vf_agent_set_task_status(uuid,uuid,text),
  public.vf_agent_move_task(uuid,uuid,date,date),
  public.vf_agent_reserve_budget(uuid,integer,bigint),
  public.vf_agent_settle_usage(uuid,date,integer,bigint,text,text,text,text,text,integer,integer,integer,integer,bigint,integer,integer),
  public.vf_agent_prune()
  to service_role;

-- Same function as 20261106140000_operation_limits.sql plus the 'agent' control operation.
create or replace function public.vf_consume_operation_budget(p_user_id uuid, p_operation text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_windows integer[];
  v_limits integer[];
  v_start timestamptz;
  v_now timestamptz := clock_timestamp();
  v_count integer;
  v_retry integer := 0;
  i integer;
begin
  if p_user_id is null then raise exception 'A verified user is required'; end if;
  case p_operation
    when 'assessment' then v_windows := array[900,86400]; v_limits := array[30,240];
    when 'recommendation' then v_windows := array[300,86400]; v_limits := array[15,120];
    when 'insight' then v_windows := array[300,86400]; v_limits := array[10,80];
    when 'resume' then v_windows := array[300,86400]; v_limits := array[3,20];
    when 'chat' then v_windows := array[60,86400]; v_limits := array[12,120];
    when 'practical' then v_windows := array[300,86400]; v_limits := array[20,120];
    when 'agent' then v_windows := array[60,86400]; v_limits := array[30,400];
    else raise exception 'Unsupported operation';
  end case;
  perform pg_advisory_xact_lock(hashtextextended('vf-budget:' || p_user_id::text || ':' || p_operation, 0));
  for i in 1..array_length(v_windows,1) loop
    v_start := to_timestamp(floor(extract(epoch from v_now) / v_windows[i]) * v_windows[i]);
    select request_count into v_count from public.operation_budgets
      where user_id=p_user_id and operation=p_operation and window_seconds=v_windows[i] and window_start=v_start;
    if coalesce(v_count,0) >= v_limits[i] then
      v_retry := greatest(v_retry, ceil(extract(epoch from v_start + make_interval(secs => v_windows[i]) - v_now))::integer);
    end if;
  end loop;
  if v_retry > 0 then return jsonb_build_object('allowed',false,'retry_after',v_retry); end if;
  for i in 1..array_length(v_windows,1) loop
    v_start := to_timestamp(floor(extract(epoch from v_now) / v_windows[i]) * v_windows[i]);
    insert into public.operation_budgets(user_id,operation,window_seconds,window_start,request_count,expires_at)
      values(p_user_id,p_operation,v_windows[i],v_start,1,v_start+make_interval(secs=>v_windows[i])+interval '1 day')
      on conflict(user_id,operation,window_seconds,window_start) do update set request_count=operation_budgets.request_count+1;
  end loop;
  return jsonb_build_object('allowed',true,'retry_after',0);
end $$;
revoke all on function public.vf_consume_operation_budget(uuid,text) from public, anon, authenticated;
grant execute on function public.vf_consume_operation_budget(uuid,text) to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not exists (select 1 from cron.job where jobname = 'vf-agent-schedule-sweep') then
      perform cron.schedule('vf-agent-schedule-sweep', '7 * * * *', 'select public.vf_agent_schedule_sweep(2000)');
    end if;
    if not exists (select 1 from cron.job where jobname = 'vf-agent-prune') then
      perform cron.schedule('vf-agent-prune', '41 3 * * *', 'select public.vf_agent_prune()');
    end if;
  end if;
end $$;

commit;
