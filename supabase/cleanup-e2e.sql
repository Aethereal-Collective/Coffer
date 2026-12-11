-- Remove Playwright / E2E artifacts that polluted the production database.
-- Safe to run repeatedly. Review the SELECTs before running if you keep demo data
-- with similar names.

begin;

-- Bids attached to E2E tenders or obvious E2E vendor handles.
delete from public.bids
where vendor_handle like 'e2e-%'
   or tender_id in (select id from public.tenders where title like 'E2E %');

-- E2E tenders (bids cascade).
delete from public.tenders
where title like 'E2E %';

-- Legacy demo rows created before on-chain enforcement had no RFP anchor.
delete from public.tenders
where onchain_rfp_id is null
  and title ilike '%Treasury Security Audit%';

-- Test-only profiles created by the Playwright matrix.
delete from public.mandates
where buyer_wallet in (
  select wallet_address from public.profiles
  where vendor_handle like 'e2e-%'
     or organization in ('Alpha Treasury', 'Beta Security Labs', 'Beta Audit Labs', 'Delegate Ops', 'Stranger Org')
)
or delegate_wallet in (
  select wallet_address from public.profiles
  where vendor_handle like 'e2e-%'
     or organization in ('Alpha Treasury', 'Beta Security Labs', 'Beta Audit Labs', 'Delegate Ops', 'Stranger Org')
);

delete from public.activity_logs
where summary ilike '%E2E %'
   or summary ilike '%e2e-vendor-%'
   or actor_wallet in (
     select wallet_address from public.profiles
     where vendor_handle like 'e2e-%'
        or organization in ('Alpha Treasury', 'Beta Security Labs', 'Beta Audit Labs', 'Delegate Ops', 'Stranger Org')
   );

delete from public.profiles
where vendor_handle like 'e2e-%'
   or organization in ('Alpha Treasury', 'Beta Security Labs', 'Beta Audit Labs', 'Delegate Ops', 'Stranger Org');

commit;
