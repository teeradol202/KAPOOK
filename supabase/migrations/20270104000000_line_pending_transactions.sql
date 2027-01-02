-- Pending transaction drafts created through the verified LINE webhook.
-- Only the Edge Function service role can access this table; RLS remains enabled.
create table if not exists public.line_pending_transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  line_user_id text not null unique,
  transaction_type text not null check (transaction_type in ('income','expense')),
  description text not null check (length(trim(description)) > 0),
  amount numeric(14,2) not null check (amount > 0),
  transaction_date date not null default current_date,
  paid_by uuid not null references auth.users(id),
  split_mode text not null check (split_mode in ('personal','equal')),
  category_id uuid null references public.categories(id) on delete set null,
  note text null,
  expires_at timestamptz not null default now() + interval '15 minutes',
  created_at timestamptz not null default now()
);

create index if not exists line_pending_transactions_expiry_idx
  on public.line_pending_transactions(expires_at);

alter table public.line_pending_transactions enable row level security;
-- Intentionally no client policies or grants. The signed LINE webhook uses the
-- Supabase service role after validating x-line-signature.
