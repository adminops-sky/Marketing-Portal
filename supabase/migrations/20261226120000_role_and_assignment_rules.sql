-- Leads follow their owner's access, nobody approves their own task, tasks go to people who can work on them,
-- and a manager outranks their report. Owners and Admins can also report to a peer.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- Open leads of a person without CRM access wait for a new owner under "Needs approval".
create function private.crm_release_leads() returns trigger
language plpgsql security definer set search_path='' as $$
declare lead record;
begin
  if not exists(select from public.workspaces where id=old.workspace_id)
    or coalesce(private.crm_for_member(old.workspace_id,old.user_id)->>'scope','none')<>'none' then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(old.workspace_id::text,42));
  update public.crm_lead_records l set owner_id=null where l.workspace_id=old.workspace_id and l.owner_id=old.user_id
    and (l.deleted_at is not null or exists(select from private.crm_journeys j
      where j.workspace_id=l.workspace_id and j.lead_id=l.id and j.closed is null and j.historical));
  for lead in select l.id,l.team from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
    where l.workspace_id=old.workspace_id and l.owner_id=old.user_id and j.closed is null loop
    insert into private.crm_routes(workspace_id,lead_id) values(old.workspace_id,lead.id) on conflict do nothing;
    delete from private.crm_assignment_reviews where workspace_id=old.workspace_id and lead_id=lead.id;
    perform private.crm_open_review(old.workspace_id,lead.id,'Owner left',null,lead.team,null,false);
  end loop;
  return null;
end $$;
revoke all on function private.crm_release_leads() from public,anon,authenticated;
create trigger crm_release_leads after delete or update of role_code,custom_role_id on public.crm_workspace_access
  for each row execute function private.crm_release_leads();
create trigger crm_release_leads after delete or update of role,custom_role_id on public.workspace_members
  for each row execute function private.crm_release_leads();

select pg_temp.patch('public.move_task(uuid,uuid,text)',$q$  if item.status=new_status then return; end if;$q$,
  $q$  if item.assignee=actor and new_status='approved' then raise insufficient_privilege; end if;
  if item.status=new_status then return; end if;$q$);

create function private.can_receive_task(wid uuid,member uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((select d.allowed and d.access_level<>'view' from public.workspace_members m
    cross join lateral private.section_decision(wid,member,'tasks') d
    where m.workspace_id=wid and m.user_id=member and m.role<>'viewer'),false)
$$;
revoke all on function private.can_receive_task(uuid,uuid) from public,anon,authenticated;
create function private.check_task_assignee() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.assignee is not null and (tg_op='INSERT' or new.assignee is distinct from old.assignee)
    and not private.can_receive_task(new.workspace_id,new.assignee)
    then raise check_violation using message='This person cannot work on tasks'; end if;
  return new;
end $$;
revoke all on function private.check_task_assignee() from public,anon,authenticated;
create trigger check_task_assignee before insert or update of assignee on public.tasks
  for each row execute function private.check_task_assignee();

create function private.task_assignees(wid uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  select m.user_id from public.workspace_members m where m.workspace_id=wid
    and private.can_assign_team_member(wid,m.user_id) and private.can_receive_task(wid,m.user_id)
$$;
create function public.task_assignees(wid uuid) returns setof uuid
language sql stable security invoker set search_path='' as $$ select private.task_assignees(wid) $$;
revoke all on function private.task_assignees(uuid),public.task_assignees(uuid) from public,anon,authenticated;
grant execute on function private.task_assignees(uuid),public.task_assignees(uuid) to authenticated;

-- A built-in role starts with that role's own access, not what a previous custom role left behind.
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)',$q$access_level=case when revokes_timer then 'view' else m.access_level end$q$,
  $q$access_level=case when m.custom_role_id is null then m.access_level when requested_role='viewer' then 'view' else 'full' end$q$);
select pg_temp.patch('private.save_workspace_builtin_role(uuid,text,text,boolean)',$q$(builtin_role='admin' and$q$,$q$(builtin_role in ('admin','md') and$q$);
select pg_temp.patch('private.may_configure_builtin(uuid,text)',$q$('owner','admin')$q$,$q$('owner','admin','md')$q$);

create or replace function private.eligible_staff_supervisor(wid uuid,supervisor uuid,report_role text) returns boolean
language sql stable set search_path='' as $$
  select supervisor is null or exists(
    select 1 from public.workspace_members m
      cross join (select array['owner','admin','md','head','manager','lead','member','analyst','viewer'] roles) ladder
    where m.workspace_id=wid and m.user_id=supervisor and private.account_is_approved(m.user_id)
      and (private.is_platform_admin_actor(m.user_id) or (report_role<>'super_admin' and m.role in ('owner','admin','md','head','manager','lead')
        and (array_position(ladder.roles,m.role)<array_position(ladder.roles,report_role)
          or (report_role in ('owner','admin') and m.role=report_role))))
  )
$$;

drop function pg_temp.patch(regprocedure,text,text);
