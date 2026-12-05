begin;

create table if not exists public.billing_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider_subscription_id text unique,
  provider_plan_id text,
  mode text not null check (mode in ('test','live')),
  billing_interval text not null check (billing_interval in ('monthly','yearly')),
  status text not null check (status in ('creating','created','authenticated','active','pending','halted','cancelled','completed','expired','paused')),
  claim_id uuid,
  paid_through timestamptz,
  current_period_end timestamptz,
  paid_count integer not null default 0 check (paid_count >= 0),
  cancel_at_period_end boolean not null default false,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.saved_career_roadmaps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null check (label = btrim(label) and char_length(label) between 1 and 80),
  role_id uuid not null references public.roles(id) on delete cascade,
  custom_target_role text,
  career_level text not null check (career_level in ('foundation','intermediate')),
  focus_skill_ids uuid[] not null,
  goal_context text not null,
  saved_at timestamptz not null default now(),
  unique (user_id, label)
);

alter table public.billing_subscriptions enable row level security;
alter table public.saved_career_roadmaps enable row level security;
revoke all on public.billing_subscriptions, public.saved_career_roadmaps from public, anon, authenticated;
grant select (user_id, mode, paid_through) on public.billing_subscriptions to authenticated;
grant select on public.saved_career_roadmaps to authenticated;
grant all on public.billing_subscriptions, public.saved_career_roadmaps to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'billing_subscriptions' and policyname = 'billing_subscriptions_owner_select') then
    create policy billing_subscriptions_owner_select on public.billing_subscriptions
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'saved_career_roadmaps' and policyname = 'saved_career_roadmaps_owner_select') then
    create policy saved_career_roadmaps_owner_select on public.saved_career_roadmaps
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
end $$;

create or replace function public.vf_update_billing_revision()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end $$;

create or replace trigger billing_subscriptions_revision before update on public.billing_subscriptions
  for each row execute function public.vf_update_billing_revision();

-- Account deletion must never detach a live mandate that could still charge.
create or replace function public.vf_guard_billing_delete()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if old.mode = 'live' and old.status not in ('cancelled','completed','expired')
    and (old.provider_subscription_id is not null or old.updated_at > clock_timestamp() - interval '30 minutes') then
    raise exception 'Cancel live recurring billing before deleting the account' using errcode = '23514';
  end if;
  return old;
end $$;

create or replace trigger billing_subscriptions_delete_guard before delete on public.billing_subscriptions
  for each row execute function public.vf_guard_billing_delete();

create or replace function public.vf_reserve_billing_checkout(p_user_id uuid, p_mode text, p_interval text, p_claim_id uuid)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
begin
  insert into public.billing_subscriptions as billing (user_id, mode, billing_interval, status, claim_id)
    values (p_user_id, p_mode, p_interval, 'creating', p_claim_id)
  on conflict (user_id) do update set
    mode = excluded.mode, billing_interval = excluded.billing_interval, status = 'creating',
    claim_id = excluded.claim_id, provider_subscription_id = null, provider_plan_id = null,
    paid_through = null, current_period_end = null, paid_count = 0, cancel_at_period_end = false
  where (billing.mode = 'test' and excluded.mode = 'live')
    or (billing.mode = excluded.mode and (
      (billing.status in ('cancelled','completed','expired') and coalesce(billing.paid_through, '-infinity') <= clock_timestamp())
      or (billing.status = 'creating' and billing.provider_subscription_id is null and billing.updated_at <= clock_timestamp() - interval '30 minutes')
    ));
  return found;
end $$;

create or replace function public.vf_consume_sage_budget(p_user_id uuid, p_limit integer)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
declare v_day timestamptz := date_trunc('day', clock_timestamp(), 'UTC');
begin
  if p_limit is null or p_limit not in (10, 100) then raise exception 'Unsupported Sage budget'; end if;
  insert into public.operation_budgets as budget (user_id, operation, window_seconds, window_start, request_count, expires_at)
    values (p_user_id, 'sage_subscription', 86400, v_day, 1, v_day + interval '48 hours')
  on conflict (user_id, operation, window_seconds, window_start) do update set
    request_count = budget.request_count + 1 where budget.request_count < p_limit;
  return found;
end $$;

create or replace function public.vf_manage_saved_roadmap(p_user_id uuid, p_mode text, p_action text, p_id uuid default null, p_label text default null)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
declare v_profile public.profiles%rowtype;
begin
  if not exists (select 1 from public.billing_subscriptions where user_id = p_user_id and mode = p_mode and paid_through > clock_timestamp()) then
    raise exception 'Pro is required to manage saved roadmaps' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then return false; end if;

  if p_action = 'save' then
    if v_profile.target_role_id is null then return false; end if;
    insert into public.saved_career_roadmaps (user_id, label, role_id, custom_target_role, career_level, focus_skill_ids, goal_context)
      values (p_user_id, btrim(p_label), v_profile.target_role_id, v_profile.custom_target_role,
        coalesce(v_profile.career_level,'foundation'), coalesce(v_profile.career_focus_skill_ids,'{}'), coalesce(v_profile.career_goal_context,''))
    on conflict (user_id, label) do update set role_id = excluded.role_id, custom_target_role = excluded.custom_target_role,
      career_level = excluded.career_level, focus_skill_ids = excluded.focus_skill_ids, goal_context = excluded.goal_context, saved_at = clock_timestamp();
  elsif p_action = 'activate' then
    update public.profiles as profile set target_role_id = roadmap.role_id, custom_target_role = roadmap.custom_target_role,
      career_level = roadmap.career_level, career_focus_skill_ids = roadmap.focus_skill_ids, career_goal_context = roadmap.goal_context
      from public.saved_career_roadmaps as roadmap where profile.id = p_user_id and roadmap.user_id = p_user_id and roadmap.id = p_id;
  elsif p_action = 'delete' then
    delete from public.saved_career_roadmaps where user_id = p_user_id and id = p_id;
  else
    raise exception 'Unsupported saved roadmap action';
  end if;
  return found;
end $$;

revoke all on function public.vf_update_billing_revision(), public.vf_guard_billing_delete() from public, anon, authenticated;
revoke all on function public.vf_reserve_billing_checkout(uuid,text,text,uuid), public.vf_consume_sage_budget(uuid,integer), public.vf_manage_saved_roadmap(uuid,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.vf_reserve_billing_checkout(uuid,text,text,uuid), public.vf_consume_sage_budget(uuid,integer), public.vf_manage_saved_roadmap(uuid,text,text,uuid,text) to service_role;

commit;
