-- KAPOOK: repayment history and shared savings goals
-- Run this migration in Supabase SQL Editor. Existing finance data is untouched.

-- Use the existing settlements ledger for repayments; do not create a duplicate payment table.
alter table public.settlements enable row level security;
grant select, insert, update, delete on public.settlements to authenticated;

drop policy if exists "Household members can manage settlements" on public.settlements;
create policy "Household members can manage settlements"
on public.settlements for all to authenticated
using (public.is_household_member(household_id))
with check (
  public.is_household_member(household_id)
  and exists (select 1 from public.household_members m where m.household_id = settlements.household_id and m.user_id = settlements.from_user)
  and exists (select 1 from public.household_members m where m.household_id = settlements.household_id and m.user_id = settlements.to_user)
);

create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  target_amount numeric(14,2) not null check (target_amount > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists savings_goals_household_created_idx
  on public.savings_goals(household_id, created_at desc);

alter table public.savings_goals enable row level security;
grant select, insert, update, delete on public.savings_goals to authenticated;

drop policy if exists "Household members can manage savings goals" on public.savings_goals;
create policy "Household members can manage savings goals"
on public.savings_goals for all to authenticated
using (public.is_household_member(household_id))
with check (
  public.is_household_member(household_id)
  and exists (select 1 from public.household_members m where m.household_id = savings_goals.household_id and m.user_id = savings_goals.created_by)
);

create table if not exists public.savings_contributions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  goal_id uuid not null references public.savings_goals(id) on delete cascade,
  contributed_by uuid not null references auth.users(id),
  amount numeric(14,2) not null check (amount > 0),
  contribution_date date not null default current_date,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists savings_contributions_goal_date_idx
  on public.savings_contributions(goal_id, contribution_date desc);

alter table public.savings_contributions enable row level security;
grant select, insert, update, delete on public.savings_contributions to authenticated;

drop policy if exists "Household members can manage savings contributions" on public.savings_contributions;
create policy "Household members can manage savings contributions"
on public.savings_contributions for all to authenticated
using (public.is_household_member(household_id))
with check (
  public.is_household_member(household_id)
  and exists (select 1 from public.savings_goals g where g.id = savings_contributions.goal_id and g.household_id = savings_contributions.household_id)
  and exists (select 1 from public.household_members m where m.household_id = savings_contributions.household_id and m.user_id = savings_contributions.contributed_by)
);
