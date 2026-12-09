begin;

create table if not exists public.legal_terms_acceptances (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default statement_timestamp(),
  primary key (user_id, version)
);

create table if not exists public.legal_ai_consents (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  granted_at timestamptz not null default statement_timestamp(),
  withdrawn_at timestamptz,
  primary key (user_id, version)
);

alter table public.legal_terms_acceptances enable row level security;
alter table public.legal_ai_consents enable row level security;
revoke all on public.legal_terms_acceptances, public.legal_ai_consents from public, anon, authenticated;
grant select on public.legal_terms_acceptances, public.legal_ai_consents to authenticated;

-- Chat thread type immutability is enforced by 20261206120000_chat_conversation_type.sql.

drop policy if exists legal_terms_owner_read on public.legal_terms_acceptances;
create policy legal_terms_owner_read on public.legal_terms_acceptances
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists legal_ai_owner_read on public.legal_ai_consents;
create policy legal_ai_owner_read on public.legal_ai_consents
  for select to authenticated using ((select auth.uid()) = user_id);

-- Only the initial email signup assertion is used. Updates to Auth user metadata
-- cannot write or backdate evidence. Accounts without it complete the signed-in form.
create or replace function public.vf_record_signup_terms()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_app_meta_data ->> 'provider' = 'email'
    and new.raw_user_meta_data -> 'age_18_confirmed' = 'true'::jsonb
    and new.raw_user_meta_data ->> 'terms_version' = '2026-12-06' then
    insert into public.legal_terms_acceptances (user_id, version)
    values (new.id, '2026-12-06') on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.vf_record_signup_terms() from public, anon, authenticated;
drop trigger if exists vf_record_signup_terms on auth.users;
create trigger vf_record_signup_terms after insert on auth.users
  for each row execute function public.vf_record_signup_terms();

create or replace function public.vf_accept_learner_terms(p_version text, p_adult boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_version is distinct from '2026-12-06' or p_adult is distinct from true then
    raise exception 'Current terms and age confirmation required' using errcode = '22023';
  end if;
  insert into public.legal_terms_acceptances (user_id, version)
  values (auth.uid(), p_version) on conflict do nothing;
end;
$$;
revoke all on function public.vf_accept_learner_terms(text, boolean) from public, anon, authenticated;
grant execute on function public.vf_accept_learner_terms(text, boolean) to authenticated;

create or replace function public.vf_set_external_ai_consent(p_version text, p_granted boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_version is distinct from '2026-12-06' or p_granted is null then
    raise exception 'Current AI notice and choice required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('skillstitch/ai-consent/' || auth.uid()::text, 0));
  if p_granted then
    if not exists (select 1 from public.legal_terms_acceptances
      where user_id = auth.uid() and version = '2026-12-06') then
      raise exception 'Current terms and age confirmation required' using errcode = '42501';
    end if;
    insert into public.legal_ai_consents (user_id, version) values (auth.uid(), p_version)
    on conflict (user_id, version) do update set granted_at = statement_timestamp(), withdrawn_at = null
      where legal_ai_consents.withdrawn_at is not null;
  else
    update public.legal_ai_consents set withdrawn_at = statement_timestamp()
    where user_id = auth.uid() and withdrawn_at is null;
  end if;
end;
$$;
revoke all on function public.vf_set_external_ai_consent(text, boolean) from public, anon, authenticated;
grant execute on function public.vf_set_external_ai_consent(text, boolean) to authenticated;

commit;
