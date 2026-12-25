-- Read-only inspection of a disposable migrated database. No application rows.
select n.nspname as schema_name, c.relname, c.relkind, c.relrowsecurity, c.reloptions
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public','private','storage') and c.relkind in ('r','p','v','m')
order by 1, 2;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname in ('public','private','storage')
order by 1, 2, 3;

-- Include column-specific grants, even where there is no table-wide privilege.
select table_schema, table_name, grantee, privilege_type, array_agg(column_name order by column_name) as columns
from information_schema.column_privileges
where table_schema in ('public','private','storage') and grantee in ('anon','authenticated','service_role')
group by 1, 2, 3, 4 order by 1, 2, 3, 4;

select n.nspname as schema_name, c.relname, role_name, has_schema_privilege(role_name, n.oid, 'USAGE') as schema_usage,
  array(select privilege from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES']) privilege
    where has_table_privilege(role_name, c.oid, privilege)) as table_grants
from pg_class c join pg_namespace n on n.oid = c.relnamespace
cross join unnest(array['anon','authenticated','service_role']) role_name
where n.nspname in ('public','private','storage') and c.relkind in ('r','p','v','m')
order by 1, 2, 3;

select n.nspname as schema_name, p.oid::regprocedure as routine, pg_get_userbyid(p.proowner) as owner,
  p.prosecdef, p.proconfig, pg_get_function_result(p.oid) as result,
  array(select role_name from unnest(array['anon','authenticated','service_role']) role_name
    where has_function_privilege(role_name, p.oid, 'EXECUTE')) as execute_grants
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public','private','storage') and p.prokind = 'f'
order by 1, p.proname, 2;

select n.nspname as schema_name, c.conrelid::regclass as relation, c.conname, c.convalidated,
  pg_get_constraintdef(c.oid) as definition
from pg_constraint c join pg_namespace n on n.oid = c.connamespace
where n.nspname in ('public','private','storage')
order by 1, 2, 3;

select schemaname, tablename, indexname, indexdef
from pg_indexes where schemaname in ('public','private','storage') order by 1, 2, 3;
