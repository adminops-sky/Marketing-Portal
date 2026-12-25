set local lock_timeout='5s';

-- The existing departmental sharing agreement covers lower positions, not peers.
create or replace function private.workspace_reporting_members(wid uuid)
returns setof uuid language sql stable security definer set search_path='' as $$
  select m.user_id from public.workspace_members m
  left join public.workspace_members a on a.workspace_id=m.workspace_id and a.user_id=(select auth.uid())
  where m.workspace_id=wid and (select private.oauth_client()) is null
    and (select private.current_account_is_approved()) and private.account_is_approved(m.user_id)
    and ((select private.is_platform_admin()) or a.user_id=m.user_id or a.role in ('owner','admin','md')
      or (a.role in ('head','manager','lead') and private.lower_task_role(a.role,m.role)
        and (a.department_code=m.department_code or
          (a.department_code is null and m.department_code is null and exists(
            select 1 from private.workspace_staff_settings s where s.workspace_id=wid
            and s.user_id=m.user_id and s.reports_to=a.user_id)))))
$$;

-- Owner configuration for a head is the existing approved exception. It never grants row scope.
create function private.reporting_department_allowed(wid uuid, supervisor uuid, department text, issuer uuid)
returns boolean language sql stable set search_path='' as $$
  select supervisor is null or exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor
      and (m.role in ('owner','admin','md') or private.is_platform_admin_actor(m.user_id)
        or m.department_code is not distinct from department
        or (m.role='head' and (private.is_platform_admin_actor(issuer)
          or exists(select 1 from public.workspace_members a where a.workspace_id=wid and a.user_id=issuer and a.role='owner')))))
$$;

create function private.check_reporting_department()
returns trigger language plpgsql security definer set search_path='' as $$
declare department text; issuer uuid:=auth.uid();
begin
  if new.reports_to is null then return new; end if;
  if tg_table_name='workspace_invites' then
    department:=new.department_code;
  else
    if tg_op='UPDATE' and new.reports_to is not distinct from old.reports_to then return new; end if;
    select m.department_code into department from public.workspace_members m
      where m.workspace_id=new.workspace_id and m.user_id=new.user_id;
    if new.user_id=issuer then
      select i.invited_by into issuer from private.workspace_invites i join auth.users u on lower(u.email)=i.email
        where i.workspace_id=new.workspace_id and u.id=new.user_id and i.reports_to=new.reports_to
          and i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp()
        order by i.expires_at desc limit 1;
    end if;
  end if;
  if not private.reporting_department_allowed(new.workspace_id,new.reports_to,department,issuer)
    then raise foreign_key_violation using message='Choose a supervisor in this department'; end if;
  return new;
end $$;
create trigger check_reporting_department before insert or update of reports_to on private.workspace_staff_settings
  for each row execute function private.check_reporting_department();
create trigger check_reporting_department before insert or update of reports_to,department_code on private.workspace_invites
  for each row execute function private.check_reporting_department();

create function private.workspace_reporting_lines(wid uuid,members uuid[])
returns table(member_id uuid,supervisor_name text,supervisor_role text)
language sql stable security definer set search_path='' as $$
  select m.user_id,
    case when lead.user_id is not null then coalesce(nullif(lead.display_name,''),'Workspace member') end,
    case when private.is_platform_admin_actor(lead.user_id) then 'Super Admin'
      else coalesce(c.name,b.name,r.name) end
  from public.workspace_members m
  left join private.workspace_staff_settings s using(workspace_id,user_id)
  left join public.workspace_members lead on lead.workspace_id=m.workspace_id and lead.user_id=s.reports_to
    and private.eligible_staff_supervisor(wid,lead.user_id,m.role)
  left join private.workspace_custom_roles c on c.workspace_id=wid and c.id=lead.custom_role_id
  left join private.workspace_builtin_role_options b on b.workspace_id=wid and b.role_code=lead.role
  left join private.workspace_builtin_role_names() r on r.role_code=lead.role
  where m.workspace_id=wid and m.user_id=any(members) and cardinality(members)<=200
    and (select private.oauth_client()) is null and (select private.current_account_is_approved())
    and private.account_is_approved(m.user_id)
    and (m.user_id=(select auth.uid())
      or (private.can_use_workspace_feature(wid,'team') and m.user_id in (select private.team_roster_members(wid)))
      or (private.can_use_workspace_feature(wid,'staff') and private.personnel_role(wid) in ('admin','owner'))
      or (private.can_use_workspace_feature(wid,'tasks') and m.user_id in (select private.workspace_reporting_members(wid))))
$$;

create function public.workspace_reporting_lines(wid uuid,members uuid[])
returns table(member_id uuid,supervisor_name text,supervisor_role text)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_reporting_lines(wid,members)
$$;
revoke all on function private.reporting_department_allowed(uuid,uuid,text,uuid),private.check_reporting_department(),
  private.workspace_reporting_lines(uuid,uuid[]),public.workspace_reporting_lines(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function private.workspace_reporting_lines(uuid,uuid[]),public.workspace_reporting_lines(uuid,uuid[]) to authenticated;
CREATE OR REPLACE FUNCTION private.staff_reporting_options(wid uuid, members uuid[])
 RETURNS TABLE(member_id uuid, options jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.current_account_is_approved() or coalesce(private.personnel_role(wid),'') not in ('owner','admin')
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if members is null or cardinality(members)>50 then raise invalid_parameter_value; end if;
  return query
    with directory as materialized (select * from private.staff_manager_choices(wid))
    select m.user_id,coalesce((
      select jsonb_agg(jsonb_build_object('value',d.member_id,'label',d.display_name) order by d.display_name,d.member_id)
      from directory d
      where private.eligible_staff_supervisor(wid,d.member_id,
        case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end)
        and private.reporting_department_allowed(wid,d.member_id,m.department_code,auth.uid())
        and not exists(select 1 from private.reporting_descendants(wid,m.user_id) r where r.id=d.member_id)
    ),'[]'::jsonb)
    from public.workspace_members m
    where m.workspace_id=wid and m.user_id=any(members) and private.can_set_reporting_line(wid,m.user_id);
end $function$;
CREATE OR REPLACE FUNCTION private.time_report_members(wid uuid, scope_code text)
 RETURNS TABLE(user_id uuid, department_code text, role text, display_name text, can_review boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m.user_id,m.department_code,m.role,nullif(m.display_name,''),private.can_review_time(wid,m.user_id)
  from public.workspace_members m
  where m.workspace_id=wid and private.current_account_is_approved() and private.account_is_approved(m.user_id)
    and private.can_use_workspace_feature(wid,'time')
    and ((scope_code='mine' and m.user_id=(select auth.uid()))
      or (scope_code='review' and private.can_review_time(wid,m.user_id))
      or (scope_code='direct' and private.can_view_shared_time(wid,m.user_id)
        and exists(select 1 from private.workspace_staff_settings s where s.workspace_id=wid
          and s.user_id=m.user_id and s.reports_to=(select auth.uid())))
      or (scope_code='visible' and (m.user_id=(select auth.uid())
        or private.can_view_shared_time(wid,m.user_id))))
$function$;
CREATE OR REPLACE FUNCTION private.read_agent_workspace(resource text, wid uuid, section text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; actor uuid := auth.uid(); client text := private.oauth_client();
begin
  if actor is null or client is null or not private.current_account_is_approved() then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429' using message='Connector request limit reached';
  end if;
  if section='workspaces' then
    select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) into result from (
      select w.id,w.name from public.workspaces w
      join private.agent_workspace_grants g on g.workspace_id=w.id
      join public.workspace_members m on m.workspace_id=w.id and m.user_id=actor
      where g.user_id=actor and g.oauth_client_id=client and g.resource_uri=resource and g.expires_at>now()
      order by w.name limit 30
    ) rows;
    return result;
  end if;
  if not exists (
    select 1 from private.agent_workspace_grants g join public.workspace_members m
      on m.workspace_id=g.workspace_id and m.user_id=g.user_id
    where g.workspace_id=wid and g.user_id=actor and g.oauth_client_id=client
      and g.resource_uri=resource and g.expires_at>now()
  ) then raise insufficient_privilege; end if;
  if section='overview' then
    return jsonb_build_object(
      'projects',(select count(*) from public.projects where workspace_id=wid and private.workspace_feature_for(wid,actor,'projects')),
      'open_tasks',(select count(*) from public.tasks t
        where t.workspace_id=wid and private.workspace_feature_for(wid,actor,'tasks') and t.status not in ('approved','done','cancelled')
          and private.can_see_task(wid,t.assignee,t.created_by)),
      'collected_signals',(select count(*) from public.signals where workspace_id=wid and private.workspace_feature_for(wid,actor,'listening') and dismissed_at is null),
      'unreviewed_signals',(select count(*) from public.signals where workspace_id=wid and private.workspace_feature_for(wid,actor,'listening') and dismissed_at is null and review_status='pending')
    );
  elsif section='projects' then
    select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) into result from (
      select id,name,brand from public.projects where workspace_id=wid and private.workspace_feature_for(wid,actor,'projects') order by name,id limit 30
    ) rows;
    return result;
  end if;
  raise check_violation using message='Unsupported connector section';
end $function$;
