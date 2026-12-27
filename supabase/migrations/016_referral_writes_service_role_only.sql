begin;

-- The application reads and writes invitation data through its server client.
-- Keep existing read grants and policies while closing direct client writes.
revoke insert, update, delete, truncate, references, trigger
  on table public.referral_codes, public.referrals
  from public, anon, authenticated;

-- PostgreSQL 17 added a separate privilege for table maintenance.
do $$
begin
  if current_setting('server_version_num')::integer >= 170000 then
    execute 'revoke maintain on table public.referral_codes, public.referrals from public, anon, authenticated';
  end if;
end $$;

drop policy if exists "Allow service role write referral_codes" on public.referral_codes;
drop policy if exists "Allow service role update referral_codes" on public.referral_codes;
drop policy if exists "Allow service role write referrals" on public.referrals;
drop policy if exists "Allow service role update referrals" on public.referrals;

grant select, insert, update on table public.referral_codes, public.referrals to service_role;

commit;

-- To reverse, restore the pre-migration grants and policy definitions from the
-- release snapshot in a transaction. The application and signup trigger do not
-- require restoring client write access to roll back the application release.
