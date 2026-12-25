-- Check the effective catalog after replay, including inherited and column grants.
begin;
do $$
declare
  relation record;
  routine record;
begin
  for relation in
    select c.oid, n.nspname, c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public','private') and c.relkind in ('r','p')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass
        and d.objid = c.oid and d.deptype = 'e')
  loop
    if has_any_column_privilege('anon', relation.oid, 'select,insert,update,references')
      or has_table_privilege('anon', relation.oid, 'delete,truncate,trigger') then
      raise exception 'Unexpected anonymous grant on %', relation.oid::regclass;
    end if;
    if has_any_column_privilege('authenticated', relation.oid, 'update,references')
      or has_table_privilege('authenticated', relation.oid, 'delete,truncate,trigger,insert') then
      raise exception 'Unexpected direct write grant on %', relation.oid::regclass;
    end if;
    if relation.nspname = 'private' then
      if has_any_column_privilege('authenticated', relation.oid, 'select,insert') then
        raise exception 'Private table exposed to authenticated role on %', relation.oid::regclass;
      end if;
    elsif not relation.relrowsecurity or not exists (
      select 1 from pg_policies p
      where p.schemaname = 'public' and p.tablename = relation.relname
        and p.policyname = 'require_approved_account' and p.permissive = 'RESTRICTIVE'
        and p.cmd in ('ALL','SELECT') and 'authenticated' = any(p.roles)
        and p.qual like '%current_account_is_approved()%'
    ) then
      raise exception 'Missing restrictive account RLS on %', relation.oid::regclass;
    end if;
  end loop;

  for routine in
    select p.oid, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
        and d.objid = p.oid and d.deptype = 'e')
  loop
    if ('search_path=""' = any(routine.proconfig)) is not true
      or has_function_privilege('anon', routine.oid, 'execute') then
      raise exception 'Unsafe definer search path or anonymous grant on %', routine.oid::regprocedure;
    end if;
  end loop;
end $$;
rollback;
