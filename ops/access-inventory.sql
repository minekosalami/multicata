-- Metadata only. Grants describe entry points; row policies and function bodies can narrow them.
select 'relation' as kind,n.nspname||'.'||c.relname as object,
 format('%s; rls=%s; guest/member select=%s/%s; member insert/update/delete=%s/%s/%s',
 c.relkind,c.relrowsecurity,has_table_privilege('anon',c.oid,'select'),has_table_privilege('authenticated',c.oid,'select'),
 has_any_column_privilege('authenticated',c.oid,'insert'),has_any_column_privilege('authenticated',c.oid,'update'),has_table_privilege('authenticated',c.oid,'delete')) as access
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','mc_radio','mc_internal') and c.relkind in ('r','v','m','p')
union all
select 'routine',n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')',
 format('definer=%s; schema usage plus execute guest/member=%s/%s',p.prosecdef,
 has_schema_privilege('anon',n.oid,'usage') and has_function_privilege('anon',p.oid,'execute'),
 has_schema_privilege('authenticated',n.oid,'usage') and has_function_privilege('authenticated',p.oid,'execute'))
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','mc_radio','mc_internal') and not exists(
 select from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
union all
select 'storage policy',schemaname||'.'||tablename||'.'||policyname,cmd||' '||roles::text
from pg_policies where schemaname='storage'
union all
select 'bucket',id,format('public=%s; object limit=%s',public,file_size_limit) from storage.buckets
order by 1,2;
