-- Link each savings contribution to its expense transaction.
-- Existing contributions remain intact; transaction_id is nullable for legacy rows.
alter table public.savings_contributions
  add column if not exists transaction_id uuid null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'savings_contributions_transaction_id_fkey'
      and conrelid = 'public.savings_contributions'::regclass
  ) then
    alter table public.savings_contributions
      add constraint savings_contributions_transaction_id_fkey
      foreign key (transaction_id) references public.transactions(id) on delete set null;
  end if;
end $$;

create index if not exists savings_contributions_transaction_idx
  on public.savings_contributions(transaction_id);

-- Keep contribution and linked expense in the same household.
drop policy if exists "Household members can manage savings contributions" on public.savings_contributions;
create policy "Household members can manage savings contributions"
on public.savings_contributions for all to authenticated
using (public.is_household_member(household_id))
with check (
  public.is_household_member(household_id)
  and exists (
    select 1 from public.savings_goals g
    where g.id = savings_contributions.goal_id
      and g.household_id = savings_contributions.household_id
  )
  and exists (
    select 1 from public.household_members m
    where m.household_id = savings_contributions.household_id
      and m.user_id = savings_contributions.contributed_by
  )
  and (
    savings_contributions.transaction_id is null
    or exists (
      select 1 from public.transactions t
      where t.id = savings_contributions.transaction_id
        and t.household_id = savings_contributions.household_id
        and t.transaction_type = 'expense'
    )
  )
);
