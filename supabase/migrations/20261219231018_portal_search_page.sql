set local lock_timeout='3s';
-- Retain the previous RPC for clients deployed before cursor pagination.
-- New clients pass the final returned sort tuple, not the number of rows read.

create function public.portal_search_page(wid uuid,query_text text,search_kind text,result_limit integer,
  after_rank integer,after_title text,after_kind text,after_id uuid)
returns table(entity_kind text,entity_id uuid,title text,match_rank integer)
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
    or num_nonnulls(after_rank,after_title,after_kind,after_id) not in (0,4)
    or after_rank not between 0 and 2 or length(after_title) not between 1 and 320
    or after_kind not in ('task','client','project') or (search_kind<>'all' and after_kind<>search_kind)
    then raise invalid_parameter_value; end if;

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
    ), ranked as (
      select m.*,case when m.id=identifier or lower(m.label)=term then 0
        when lower(m.label) like (literal_pattern||'%') then 1 else 2 end as priority
      from matches m
    )
    select r.kind,r.id,r.label,r.priority from ranked r
    where after_id is null or (r.priority,lower(r.label),r.kind,r.id)>(after_rank,lower(after_title),after_kind,after_id)
    order by r.priority,lower(r.label),r.kind,r.id
    limit result_limit;
end $$;

revoke all on function public.portal_search_page(uuid,text,text,integer,integer,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_search_page(uuid,text,text,integer,integer,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
