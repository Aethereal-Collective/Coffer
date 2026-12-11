-- Security hardening: replace browser-controlled `x-coffer-wallet` header trust
-- with a server-issued JWT wallet claim. The JWT is minted only after the server
-- verifies an EIP-191/SIWE-style signature (see supabase/functions/coffer-auth
-- or web/api/coffer-auth.ts).

create or replace function public.jwt_wallet()
returns text
language sql
stable
as $$
  select lower(
    coalesce(
      nullif(auth.jwt() ->> 'wallet_address', ''),
      nullif(auth.jwt() -> 'app_metadata' ->> 'wallet_address', ''),
      ''
    )
  )
$$;

-- Drop every policy that depended on the old spoofable header helper.
drop policy if exists "profiles_read_all" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;

drop policy if exists "tenders_read_all" on public.tenders;
drop policy if exists "tenders_insert_buyer_or_delegate" on public.tenders;
drop policy if exists "tenders_update_authorized" on public.tenders;

drop policy if exists "bids_read_revealed_or_own" on public.bids;
drop policy if exists "bids_insert_vendor_only" on public.bids;
drop policy if exists "bids_update_own_vendor" on public.bids;

drop policy if exists "mandates_read_involved" on public.mandates;
drop policy if exists "mandates_insert_buyer_only" on public.mandates;
drop policy if exists "mandates_update_buyer_only" on public.mandates;
drop policy if exists "mandates_delete_buyer_only" on public.mandates;

drop policy if exists "activity_read_all" on public.activity_logs;
drop policy if exists "activity_insert_own" on public.activity_logs;

-- Profiles
create policy "profiles_read_all" on public.profiles
  for select using (public.jwt_wallet() <> '');

create policy "profiles_insert_own" on public.profiles
  for insert with check (
    public.jwt_wallet() <> ''
    and wallet_address = public.jwt_wallet()
  );

create policy "profiles_update_own" on public.profiles
  for update using (wallet_address = public.jwt_wallet())
  with check (wallet_address = public.jwt_wallet());

-- Tenders
create policy "tenders_read_all" on public.tenders
  for select using (public.jwt_wallet() <> '');

create policy "tenders_insert_buyer_or_delegate" on public.tenders
  for insert with check (
    public.jwt_wallet() <> ''
    and (
      buyer_wallet = public.jwt_wallet()
      or (
        delegate_wallet = public.jwt_wallet()
        and exists (
          select 1 from public.mandates m
          where m.buyer_wallet = tenders.buyer_wallet
            and m.delegate_wallet = public.jwt_wallet()
            and m.frozen = false
            and tenders.max_budget <= m.max_per_rfp
        )
      )
    )
  );

create policy "tenders_update_authorized" on public.tenders
  for update using (
    buyer_wallet = public.jwt_wallet()
    or (
      delegate_wallet = public.jwt_wallet()
      and exists (
        select 1 from public.mandates m
        where m.buyer_wallet = tenders.buyer_wallet
          and m.delegate_wallet = public.jwt_wallet()
          and m.frozen = false
      )
    )
    or winner_wallet = public.jwt_wallet()
  );

-- Bids (sealed-bid privacy preserved)
create policy "bids_read_revealed_or_own" on public.bids
  for select using (
    revealed = true
    or vendor_wallet = public.jwt_wallet()
  );

create policy "bids_insert_vendor_only" on public.bids
  for insert with check (
    public.jwt_wallet() <> ''
    and vendor_wallet = public.jwt_wallet()
    and exists (
      select 1 from public.profiles p
      where p.wallet_address = public.jwt_wallet()
        and p.vendor_handle is not null
    )
    and exists (
      select 1 from public.tenders t
      where t.id = bids.tender_id
        and t.stage = 'Open'
        and t.buyer_wallet <> public.jwt_wallet()
    )
  );

create policy "bids_update_own_vendor" on public.bids
  for update using (vendor_wallet = public.jwt_wallet())
  with check (vendor_wallet = public.jwt_wallet());

-- Mandates
create policy "mandates_read_involved" on public.mandates
  for select using (
    buyer_wallet = public.jwt_wallet()
    or delegate_wallet = public.jwt_wallet()
  );

create policy "mandates_insert_buyer_only" on public.mandates
  for insert with check (
    public.jwt_wallet() <> ''
    and buyer_wallet = public.jwt_wallet()
    and delegate_wallet <> buyer_wallet
  );

create policy "mandates_update_buyer_only" on public.mandates
  for update using (buyer_wallet = public.jwt_wallet())
  with check (buyer_wallet = public.jwt_wallet());

create policy "mandates_delete_buyer_only" on public.mandates
  for delete using (buyer_wallet = public.jwt_wallet());

-- Activity logs
create policy "activity_read_all" on public.activity_logs
  for select using (public.jwt_wallet() <> '');

create policy "activity_insert_own" on public.activity_logs
  for insert with check (
    public.jwt_wallet() <> ''
    and actor_wallet = public.jwt_wallet()
  );

-- Remove the old spoofable helper entirely.
drop function if exists public.request_wallet() cascade;

comment on function public.jwt_wallet() is
  'Lowercased wallet address from the server-signed JWT. Never trusts client headers.';
