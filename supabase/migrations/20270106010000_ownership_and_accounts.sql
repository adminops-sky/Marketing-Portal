-- Owners, old CRM roles, targets, moved people and "Create user".
-- 1. Somebody who becomes an Owner, Admin or Super Admin loses the CRM role they had, so it cannot come back after a demotion.
-- 2. Nobody sets an own target or one for somebody beside or above them. A Team Leader does not set the target of the team either.
-- 3. An Owner makes another member an Owner too, and changes the role of an Owner while another approved one stays.
-- 4. Nobody chooses the password of somebody else. New people get an invitation.
-- 5. Somebody who moves to another workspace works there like any other Member.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. An administrator sees the whole CRM without a role, so the old one was only hidden.
create function private.clear_replaced_crm_role() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.crm_workspace_access g where g.user_id=new.user_id and private.crm_is_admin(g.workspace_id,g.user_id);
  return null;
end $$;
revoke all on function private.clear_replaced_crm_role() from public,anon,authenticated,service_role;
create trigger clear_replaced_crm_role after insert on private.platform_administrators
  for each row execute function private.clear_replaced_crm_role();
create trigger clear_replaced_crm_role after update of role,custom_role_id on public.workspace_members
  for each row execute function private.clear_replaced_crm_role();
delete from public.crm_workspace_access g where private.crm_is_admin(g.workspace_id,g.user_id);
-- Without that role, open leads of a former Super Admin would stay with somebody who no longer sees them. They wait for a new owner instead.
select pg_temp.patch('private.clear_workspace_admin_duties()',$q$      where m.workspace_id=t.workspace_id and m.user_id=t.user_id);
$q$,$q$      where m.workspace_id=t.workspace_id and m.user_id=t.user_id);
    perform private.crm_release_member(l.workspace_id,old.user_id) from (select distinct workspace_id from public.crm_lead_records where owner_id=old.user_id) l;
$q$);
-- An Admin who becomes an Owner, or an Owner who becomes an Admin, keeps getting leads.
select pg_temp.patch('private.clear_workspace_admin_duties()','    delete from private.crm_admin_duties where workspace_id=old.workspace_id and user_id=old.user_id;',
  '    delete from private.crm_admin_duties where workspace_id=old.workspace_id and user_id=old.user_id and not private.crm_is_admin(old.workspace_id,old.user_id);');
select pg_temp.patch('private.clear_workspace_admin_duties()','    delete from private.crm_admin_duties where user_id=old.user_id;',
  '    delete from private.crm_admin_duties where user_id=old.user_id and not private.crm_is_admin(workspace_id,user_id);');

-- 2. `people` and `groups` still name the rows that the viewer reads. The two new lists say which targets the viewer sets.
do $$ declare fn regprocedure:='private.crm_targets(uuid,jsonb)'; begin
  perform pg_temp.patch(fn,'people jsonb; groups jsonb;','people jsonb; groups jsonb; settable jsonb; team_targets jsonb;');
  perform pg_temp.patch(fn,$q$  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',case when name like '%@%' then 'Agent '||left(id::text,6) else name end) order by name),'[]')
    into people from private.crm_staff(wid) where$q$,$q$  select coalesce(jsonb_agg(person order by name),'[]'),
    coalesce(jsonb_agg(person order by name) filter(where manage and (v ? 'administrator' or (id<>actor
      and case when every then not administrator and not exists(select from private.crm_catalog(wid) c where c.code=staff.code and c.scope='workspace' and 'assign'=any(c.permissions))
        else id in (select below.user_id from private.crm_team_people(wid) below) end))),'[]')
    into people,settable from (select s.*,jsonb_build_object('id',s.id,'name',case when s.name like '%@%' then 'Agent '||left(s.id::text,6) else s.name end) person
      from private.crm_staff(wid) s) staff where$q$);
  perform pg_temp.patch(fn,$q$  if op in ('save','delete') and not manage then$q$,$q$  team_targets:=case when manage and (every or v->>'code'='sales_manager') then groups else '[]' end;
  if op in ('save','delete') and not manage then$q$);
  perform pg_temp.patch(fn,$q$      and (every or groups ? team or people @> jsonb_build_array(jsonb_build_object('id',owner)));$q$,
    $q$      and (v ? 'administrator' or team_targets ? team or settable @> jsonb_build_array(jsonb_build_object('id',owner)));$q$);
  perform pg_temp.patch(fn,$q$then people @> jsonb_build_array(jsonb_build_object('id',owner_arg)) else groups ? team_arg end$q$,
    $q$then settable @> jsonb_build_array(jsonb_build_object('id',owner_arg)) else team_targets ? team_arg end$q$);
  perform pg_temp.patch(fn,$q$'canManage',manage,$q$,$q$'canManage',settable<>'[]' or team_targets<>'[]','own',settable @> jsonb_build_array(jsonb_build_object('id',actor)),$q$);
  perform pg_temp.patch(fn,$q$'people',people,'groups',groups,$q$,$q$'people',settable,'groups',team_targets,$q$);
  perform pg_temp.patch(fn,$q$'mine',t.owner=actor,$q$,$q$'mine',t.owner=actor,'manage',manage
        and coalesce(v ? 'administrator' or team_targets ? t.team or settable @> jsonb_build_array(jsonb_build_object('id',t.owner)),false),$q$);
end $$;

-- 3. The locks and the last check on the role of the caller stay as they are, so two Owners cannot remove each other at once.
do $$ declare fn regprocedure:='private.update_staff_access(uuid,uuid,text,text)'; begin
  perform pg_temp.patch(fn,$q$member=actor or requested_role='owner'$q$,$q$member=actor or (requested_role='owner' and caller_role<>'owner')$q$);
  perform pg_temp.patch(fn,$q$requested_role not in ('admin','md',$q$,$q$requested_role not in ('owner','admin','md',$q$);
  perform pg_temp.patch(fn,$q$(requested_role='md' and department is not null)$q$,$q$(requested_role in ('owner','md') and department is not null)$q$);
  perform pg_temp.patch(fn,$q$target.user_id is null or target.role='owner'
$q$,$q$target.user_id is null
$q$);
  perform pg_temp.patch(fn,$q$(requested_role in ('admin','md') or target.role in$q$,$q$(requested_role in ('owner','admin','md') or target.role in$q$);
  perform pg_temp.patch(fn,$q$    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members m set role=requested_role$q$,$q$    raise insufficient_privilege;
  end if;
  -- Somebody who cannot sign in yet could not act as the Owner.
  if requested_role='owner' and (private.account_is_approved(member) is not true or not exists(select from auth.users u where u.id=member
    and u.email_confirmed_at is not null and (u.invited_at is null or coalesce(u.encrypted_password,'')<>''))) then raise sqlstate 'PT403'; end if;
  if target.role='owner' and requested_role<>'owner' and not exists(select from public.workspace_members m where m.workspace_id=wid
    and m.role='owner' and m.user_id<>member and private.account_is_approved(m.user_id)) then raise sqlstate 'PT412'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members m set role=requested_role$q$);
  -- 5. Only a custom role and a move set another level than "full", so a built-in role starts at its own level again.
  perform pg_temp.patch(fn,$q$access_level=case when m.custom_role_id is null then m.access_level when requested_role='viewer' then 'view' else 'full' end
  where m.workspace_id=wid and m.user_id=member;$q$,$q$access_level=case when requested_role<>'viewer' then 'full' when m.custom_role_id is null then m.access_level else 'view' end
  where m.workspace_id=wid and m.user_id=member;
  -- The organization follows, because an account that owns one cannot be deleted. An Owner reports to nobody below.
  if requested_role='owner' then
    insert into public.organization_members(organization_id,user_id,role) select w.organization_id,member,'owner' from public.workspaces w where w.id=wid
      on conflict(organization_id,user_id) do update set role='owner';
    update private.workspace_staff_settings s set reports_to=null where s.workspace_id=wid and s.user_id=member
      and not private.eligible_staff_supervisor(wid,s.reports_to,'owner');
  elsif target.role='owner' then
    -- Whoever created the workspace could otherwise still delete it as an Admin.
    delete from private.workspace_creators c where c.workspace_id=wid and c.user_id=member;
    update public.organization_members o set role='member' from public.workspaces w
      where w.id=wid and o.organization_id=w.organization_id and o.user_id=member and o.role='owner'
        and not exists(select from public.workspace_members m join public.workspaces x on x.id=m.workspace_id
          where x.organization_id=w.organization_id and m.user_id=member and m.role='owner');
  end if;$q$);
end $$;

-- The other ways that give up or hand over ownership follow the same rules.
select pg_temp.patch('private.remove_workspace_access(uuid,uuid,uuid)',$q$set role='owner',custom_role_id=null,access_level='full'
        where m.workspace_id=wid and m.user_id=successor;$q$,$q$set role='owner',custom_role_id=null,access_level='full',department_code=null
        where m.workspace_id=wid and m.user_id=successor;
      update private.workspace_staff_settings s set reports_to=null where s.workspace_id=wid and s.user_id=successor
        and not private.eligible_staff_supervisor(wid,s.reports_to,'owner');$q$);
select pg_temp.patch('private.remove_workspace_staff(uuid,uuid)',$q$
  delete from public.workspace_members where workspace_id=wid and user_id=member;$q$,$q$
  delete from public.workspace_members where workspace_id=wid and user_id=member;
  delete from private.workspace_creators where workspace_id=wid and user_id=member;$q$);
select pg_temp.patch('private.remove_workspace_staff(uuid,uuid)',$q$
      and role<>'owner';$q$,$q$
      and (role<>'owner' or exists(select from public.organization_members o where o.organization_id=organization and o.role='owner'
        and o.user_id<>member and private.account_is_approved(o.user_id)));$q$);
select pg_temp.patch('public.delete_own_account(uuid,text)',$q$other.role='owner' and other.user_id<>member
  )) then raise sqlstate 'PT409'$q$,$q$other.role='owner' and other.user_id<>member and private.account_is_approved(other.user_id)
  )) then raise sqlstate 'PT409'$q$);

-- A Managing director may report to any Super Admin, as `eligible_staff_supervisor` says. These two looked only at the workspace role,
-- so an invitation with such a manager could be sent and never accepted.
select pg_temp.patch('private.check_managing_director_supervisor()',$q$leader.role not in ('owner','admin')$q$,
  $q$leader.role not in ('owner','admin') and not private.is_platform_admin_actor(leader.user_id)$q$);
select pg_temp.patch('private.set_staff_supervisor(uuid,uuid,uuid,uuid)',$q$m.user_id=supervisor and m.role not in ('owner','admin'))$q$,
  $q$m.user_id=supervisor and m.role not in ('owner','admin') and not private.is_platform_admin_actor(m.user_id))$q$);

-- 4.
drop function public.prepare_platform_user_creation(uuid,text,text),public.finish_platform_user_creation(uuid,uuid,uuid,text,text),
  public.finish_workspace_user_creation(uuid,uuid,uuid,text,text,uuid),public.cancel_platform_user_creation(uuid,uuid),
  private.prepare_platform_user_creation(uuid,text,text),private.finish_workspace_user_creation(uuid,uuid,uuid,text,text,uuid),
  private.finish_platform_user_creation(uuid,uuid,uuid,text,text),private.cancel_platform_user_creation(uuid,uuid);

-- 5. An invitation gives a Member the full level too. The role still decides what a Member may do. No page sets a level by hand any more.
drop function public.set_workspace_access_level(uuid,uuid,text);
select pg_temp.patch('public.move_workspace_member(uuid,uuid,uuid)',$q$values(destination,member,'member','view',$q$,$q$values(destination,member,'member','full',$q$);
