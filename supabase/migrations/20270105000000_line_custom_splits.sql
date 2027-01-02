alter table public.line_pending_transactions
  add column if not exists thee_share numeric(14,2),
  add column if not exists beam_share numeric(14,2);

alter table public.line_pending_transactions
  drop constraint if exists line_pending_transactions_split_mode_check;

alter table public.line_pending_transactions
  add constraint line_pending_transactions_split_mode_check
  check (split_mode in ('personal', 'equal', 'custom'));

alter table public.line_pending_transactions
  drop constraint if exists line_pending_transactions_custom_shares_check;

alter table public.line_pending_transactions
  add constraint line_pending_transactions_custom_shares_check
  check (
    (split_mode <> 'custom')
    or (
      thee_share is not null
      and beam_share is not null
      and thee_share >= 0
      and beam_share >= 0
      and round(thee_share + beam_share, 2) = amount
    )
  );
