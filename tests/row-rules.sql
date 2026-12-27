begin;
-- A new table, view or function cannot be added without its access rules.
do $$
declare open_ones text;
begin
  select string_agg(oid::regclass::text,', ' order by 1) into open_ones from pg_class
    where relkind in ('r','p') and relnamespace in ('public'::regnamespace,'private'::regnamespace) and not relrowsecurity;
  if open_ones is not null then raise exception 'Tables without row security: %',open_ones; end if;

  select string_agg(distinct c.oid::regclass||' for '||r,', ') into open_ones from pg_class c,unnest(array['anon','authenticated']) r
    where c.relkind in ('r','p') and c.relnamespace in ('public'::regnamespace,'private'::regnamespace) and has_any_column_privilege(r,c.oid,'select')
      and not exists(select from pg_policy p where p.polrelid=c.oid and p.polpermissive and p.polcmd in ('r','*')
        and (p.polroles='{0}' or r::regrole=any(p.polroles)));
  if open_ones is not null then raise exception 'Readable tables without a rule: %',open_ones; end if;

  -- A view would otherwise read with the rights of its owner and skip the rules of its tables.
  select string_agg(oid::regclass::text,', ') into open_ones from pg_class where relkind='v'
    and relnamespace in ('public'::regnamespace,'private'::regnamespace) and not coalesce(reloptions @> '{security_invoker=true}',false);
  if open_ones is not null then raise exception 'Views that skip the rules: %',open_ones; end if;

  select string_agg(c.oid::regclass||' '||p||' for '||r,', ') into open_ones from pg_class c,unnest(array['anon','authenticated']) r,
    unnest(array['insert','update','delete','truncate']) p
    where c.relkind in ('r','p','v') and c.relnamespace in ('public'::regnamespace,'private'::regnamespace)
      and (c.relname like 'crm\_%' or c.relname in ('teams','team_members','tags')) and has_table_privilege(r,c.oid,p);
  if open_ones is not null then raise exception 'CRM tables a browser can write: %',open_ones; end if;

  select string_agg(oid::regprocedure::text,', ') into open_ones from pg_proc
    where pronamespace in ('public'::regnamespace,'private'::regnamespace) and prosecdef
      and not coalesce(array_to_string(proconfig,',') ~ 'search_path=("")?(,|$)|search_path=pg_catalog',false);
  if open_ones is not null then raise exception 'Privileged functions without a fixed search path: %',open_ones; end if;

  -- Signed out: one function to ask for an account, and nothing else.
  select string_agg(oid::regprocedure::text,', ') into open_ones from pg_proc
    where pronamespace in ('public'::regnamespace,'private'::regnamespace) and has_function_privilege('anon',oid,'execute')
      and oid<>'public.check_account_approval_request()'::regprocedure;
  if open_ones is not null then raise exception 'Functions open to signed-out visitors: %',open_ones; end if;
  select string_agg(c.oid::regclass::text,', ') into open_ones from pg_class c where c.relkind in ('r','p','v')
    and c.relnamespace in ('public'::regnamespace,'private'::regnamespace) and has_any_column_privilege('anon',c.oid,'select,insert,update');
  if open_ones is not null then raise exception 'Tables open to signed-out visitors: %',open_ones; end if;
end $$;
rollback;
