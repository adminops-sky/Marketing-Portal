set local lock_timeout='5s';

create function public.portal_search_entities(wid uuid,query_text text,search_kind text,result_limit integer,result_offset integer)
returns table(entity_kind text,entity_id uuid,title text)
language plpgsql stable security invoker set search_path='' as $$
declare
  term text := lower(btrim(query_text));
  literal_pattern text;
  identifier uuid;
begin
  if auth.uid() is null or private.oauth_client() is not null or private.current_account_is_approved() is not true
    then raise insufficient_privilege; end if;
  if wid is null or term is null or length(term) not between 2 and 120 or term ~ '[[:cntrl:]]'
    or search_kind is null or search_kind not in ('all','task','client','project')
    or result_limit is null or result_limit not between 1 and 51
    or result_offset is null or result_offset not between 0 and 1000 then raise invalid_parameter_value; end if;

  literal_pattern := replace(replace(replace(term,chr(92),chr(92)||chr(92)),'%',chr(92)||'%'),'_',chr(92)||'_');
  if term ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then identifier:=term::uuid; end if;

  return query
    with matches(kind,id,label) as (
      select 'task'::text,t.id,t.title from public.tasks t
      where search_kind in ('all','task') and t.workspace_id=wid and t.status<>'cancelled'
        and ((select private.workspace_role(wid)) not in ('member','analyst') or t.assignee=(select auth.uid()))
        and (t.id=identifier or lower(t.title) like ('%'||literal_pattern||'%'))
      union all
      select 'client',a.id,a.name from public.time_accounts a
      where search_kind in ('all','client') and a.workspace_id=wid and a.archived_at is null
        and ((select private.workspace_role(wid)) in ('owner','admin','md') or exists(
          select 1 from public.time_account_assignments x where x.workspace_id=wid and x.account_id=a.id and x.user_id=(select auth.uid())
        ))
        and (a.id=identifier or lower(a.name) like ('%'||literal_pattern||'%'))
      union all
      select 'project',p.id,p.name from public.projects p
      where search_kind in ('all','project') and p.workspace_id=wid
        and (p.id=identifier or lower(p.name) like ('%'||literal_pattern||'%'))
    )
    select m.kind,m.id,m.label from matches m
    order by case when m.id=identifier or lower(m.label)=term then 0
      when lower(m.label) like (literal_pattern||'%') then 1 else 2 end,
      lower(m.label),m.kind,m.id
    limit result_limit offset result_offset;
end $$;

revoke all on function public.portal_search_entities(uuid,text,text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.portal_search_entities(uuid,text,text,integer,integer) to authenticated;
