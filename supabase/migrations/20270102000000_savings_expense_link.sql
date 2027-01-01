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

-- Backfill existing savings history as expenses exactly once.
do $$
declare
  c record;
  v_thee uuid;
  v_beam uuid;
  v_transaction_id uuid;
begin
  for c in
    select sc.id, sc.household_id, sc.goal_id, sc.contributed_by,
           sc.amount, sc.contribution_date, sg.name as goal_name
    from public.savings_contributions sc
    join public.savings_goals sg on sg.id = sc.goal_id
    where sc.transaction_id is null
  loop
    select user_id into v_thee
    from public.household_members
    where household_id = c.household_id and role = 'owner'
    limit 1;
    select user_id into v_beam
    from public.household_members
    where household_id = c.household_id and role = 'member'
    limit 1;

    insert into public.transactions (
      household_id, category_id, transaction_type, description, amount,
      transaction_date, paid_by, split_mode, thee_share, beam_share, note
    ) values (
      c.household_id, null, 'expense', 'เติมเงินเป้าหมาย: ' || c.goal_name,
      c.amount, c.contribution_date, c.contributed_by, 'personal',
      case when c.contributed_by = v_thee then c.amount else 0 end,
      case when c.contributed_by = v_beam then c.amount else 0 end,
      'เติมเงินเข้าเป้าหมายเงินเก็บ'
    ) returning id into v_transaction_id;

    update public.savings_contributions
    set transaction_id = v_transaction_id
    where id = c.id;
  end loop;
end $$;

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
