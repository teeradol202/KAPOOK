-- One-time LINE account linking for KAPOOK.
create table if not exists public.line_link_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists line_link_codes_user_created_idx
  on public.line_link_codes(user_id, created_at desc);

create table if not exists public.line_user_connections (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  line_user_id text not null unique,
  linked_at timestamptz not null default now(),
  unique(user_id)
);

alter table public.line_link_codes enable row level security;
alter table public.line_user_connections enable row level security;

drop policy if exists "Users can read own LINE connection" on public.line_user_connections;
create policy "Users can read own LINE connection"
on public.line_user_connections for select to authenticated
using (user_id = auth.uid());

create or replace function public.create_line_link_code()
returns table(code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_household uuid;
  v_code text;
  v_expiry timestamptz := now() + interval '10 minutes';
begin
  if v_user is null then
    raise exception 'ต้องเข้าสู่ระบบก่อน';
  end if;

  select hm.household_id into v_household
  from public.household_members hm
  where hm.user_id = v_user
  limit 1;

  if v_household is null then
    raise exception 'ไม่พบสมาชิกครัวเรือน';
  end if;

  if exists (select 1 from public.line_user_connections c where c.user_id = v_user) then
    raise exception 'บัญชีนี้เชื่อม LINE อยู่แล้ว';
  end if;

  delete from public.line_link_codes
  where user_id = v_user and (used_at is not null or expires_at <= now());

  v_code := 'KAP-' || upper(encode(gen_random_bytes(5), 'hex'));
  insert into public.line_link_codes(code, user_id, household_id, expires_at)
  values (v_code, v_user, v_household, v_expiry);

  return query select v_code, v_expiry;
end;
$$;

create or replace function public.redeem_line_link_code(p_code text, p_line_user_id text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_link public.line_link_codes%rowtype;
begin
  if p_code is null or p_line_user_id is null or length(p_line_user_id) < 5 then
    return 'invalid';
  end if;

  if exists (select 1 from public.line_user_connections c where c.line_user_id = p_line_user_id) then
    return 'line_already_linked';
  end if;

  update public.line_link_codes
  set used_at = now()
  where code = upper(trim(p_code))
    and used_at is null
    and expires_at > now()
  returning * into v_link;

  if not found then
    return 'expired_or_invalid';
  end if;

  begin
    insert into public.line_user_connections(household_id, user_id, line_user_id)
    values (v_link.household_id, v_link.user_id, p_line_user_id);
  exception when unique_violation then
    return 'account_already_linked';
  end;

  return 'linked';
end;
$$;

revoke all on function public.create_line_link_code() from public, anon;
grant execute on function public.create_line_link_code() to authenticated;

revoke all on function public.redeem_line_link_code(text, text) from public;
grant execute on function public.redeem_line_link_code(text, text) to anon, authenticated;
