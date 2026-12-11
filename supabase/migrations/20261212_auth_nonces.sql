-- One-time wallet sign-in nonce store (replay protection).
-- Only the service role may read/write this table; no RLS policies are defined
-- so anon/authenticated clients cannot touch it.
create table if not exists public.auth_nonces (
  nonce text primary key,
  wallet_address text not null check (wallet_address = lower(wallet_address)),
  created_at timestamptz not null default now()
);

create index if not exists idx_auth_nonces_created on public.auth_nonces(created_at desc);

alter table public.auth_nonces enable row level security;
