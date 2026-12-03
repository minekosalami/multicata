-- pg_dump normally excludes the provider-managed auth/storage schemas. Preserve
-- MultiCata's policies and user triggers on those schemas without dumping their internals.
set search_path=pg_catalog;
select format('drop policy if exists %I on storage.objects; create policy %I on storage.objects as %s for %s to %s%s%s;',
  policyname,policyname,permissive,cmd,
  (select string_agg(quote_ident(r),', ') from unnest(roles) r),
  case when qual is null then '' else ' using ('||qual||')' end,
  case when with_check is null then '' else ' with check ('||with_check||')' end)
from pg_policies where schemaname='storage' and tablename='objects' order by policyname;
select format('drop trigger if exists %I on %s; ',tgname,tgrelid::regclass)||pg_get_triggerdef(oid)||';' from pg_trigger
where (tgrelid='auth.users'::regclass and tgname in ('mc_signup_username','mc_member_joined'))
   or (tgrelid='storage.objects'::regclass and tgname in ('account_multicata_media','reserve_upload_key','member_write_guard','protect_erasure'));

-- This file is for an empty isolated destination and applied after media import.
select format('do $pub$ begin if not exists(select from pg_publication_tables where pubname=%L and schemaname=%L and tablename=%L) then alter publication %I add table %I.%I; end if; end $pub$;',
 pubname,schemaname,tablename,pubname,schemaname,tablename)
from pg_publication_tables where pubname='supabase_realtime' and schemaname='public';
select case when to_jsonb(j) ? 'username' then
    format('select cron.schedule_in_database(%L,%L,%L,%L,%L);',
           jobname,schedule,command,to_jsonb(j)->>'database',to_jsonb(j)->>'username')
  else format('select cron.schedule(%L,%L,%L);',jobname,schedule,command) end
from cron.job j where jobname='mc-radio-clock' and active;
-- Mail dispatch stays disabled on restored databases until the operator explicitly enables it.
