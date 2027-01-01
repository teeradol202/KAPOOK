-- KAPOOK: repayment history and shared savings goals
-- Run this migration in Supabase SQL Editor. Existing finance data is untouched.

create table if not exists public.settlement_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  paid_by uuid not null references auth.users(id),
  paid_to uuid not null references auth.users(id),
  amount numeric(14,2) not null check (amount > 0),
  payment_date date not null default current_date,
  note text,
  created_at timestamptz not null default now(),
  constraint settlement_payments_different_people check (paid_by <> paid_to)
);

create index if not exists settlement_payments_household_date_idx
  on public.settlement_payments(household_id, payment_date desc);

alter table public.settlement_payments enable row level security;
grant select, insert, update, delete on public.settlement_payments to authenticated;

drop policy if exists "Household members can manage repayment payments" on public.settlement_payments;
create policy "Household members can manage repayment payments"
on public.settlement_payments for all to authenticated
using (public.is_household_member(household_id))
with check (
  public.is_household_member(household_id)
  and exists (select 1 from public.household_members m where m.household_id = settlement_payments.household_id and m.user_id = settlement_payments.paid_by)
  and exists (select 1 from public.household_members m where m.household_id = settlement_payments.household_id and m.user_id = settlement_payments.paid_to)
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
