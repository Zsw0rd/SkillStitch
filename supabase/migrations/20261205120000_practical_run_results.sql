begin;

create table if not exists public.practical_run_results (
  user_id uuid not null references public.profiles(id) on delete cascade,
  id uuid not null,
  challenge_version text not null check (challenge_version ~ '^[a-z0-9-]{1,80}$'),
  checks boolean[] not null check (
    array_ndims(checks) = 1 and cardinality(checks) between 1 and 30
    and array_position(checks, null) is null
  ),
  checked_at timestamptz not null,
  saved_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists practical_run_results_recent
  on public.practical_run_results(user_id, saved_at desc, id desc);

alter table public.practical_run_results enable row level security;
revoke all on public.practical_run_results from public, anon, authenticated, service_role;
grant select on public.practical_run_results to authenticated;
grant select, insert on public.practical_run_results to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'practical_run_results'
      and policyname = 'practical_run_results_owner_select'
  ) then
    create policy practical_run_results_owner_select on public.practical_run_results
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
end $$;

commit;
