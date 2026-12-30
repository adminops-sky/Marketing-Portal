-- Hours, tasks and people who change role or leave.
-- 1. The Owner approves everybody else's hours, an Admin everybody's except an Owner's, and heads, managers and team leads
--    those of the people who report to them. A head keeps the own department and a Managing director the heads.
-- 2. The hours of somebody who left stay in the reports and client totals, as "Name (former member)".
-- 3. Heads, managers and team leads give and review tasks for the people who report to them, also without a department.
-- 4. A Viewer reads the tasks of the own department instead of everybody's.
-- 5. Somebody who becomes a Viewer or Managing director loses the running timer, and a Viewer the open tasks.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- The people below a head, manager or team lead through "Reports to", directly or through others. The line does not cross
-- departments at any step, so somebody who moved to another one leaves it. Somebody without a department is no border.
-- It also ends at somebody who has risen to the rank of the boss or above, and at somebody who became a Viewer.
create function private.line_reports(wid uuid,boss uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  with recursive line(id,department,rank) as (
    select b.user_id,b.department_code,b.role from public.workspace_members b
      where b.workspace_id=wid and b.user_id=boss and b.role in ('head','manager','lead')
    union
    select t.user_id,coalesce(t.department_code,l.department),l.rank from line l
      join private.workspace_staff_settings s on s.workspace_id=wid and s.reports_to=l.id
      join public.workspace_members t on t.workspace_id=wid and t.user_id=s.user_id
      where private.lower_task_role(l.rank,t.role) and (t.department_code is null or l.department is null or t.department_code=l.department)
  )
  select id from line where id<>boss
$$;

-- 2. A removal is already written down here, for giving the account back.
create function private.former_members(wid uuid) returns table(user_id uuid,display_name text,member_role text)
language sql stable security definer set search_path='' as $$
  select r.user_id,coalesce(nullif(left(u.raw_user_meta_data->>'display_name',80),''),u.email::text)||' (former member)',r.member_role
  from private.workspace_member_removals r join auth.users u on u.id=r.user_id
  where r.workspace_id=wid and not exists(select from public.workspace_members m where m.workspace_id=wid and m.user_id=r.user_id)
$$;

-- 1. Whose hours one person approves, or whether it is about one `person`. The lists, the notices and the emails ask this one rule.
create function private.time_reviewed_by(wid uuid,reviewer uuid,person uuid default null) returns setof uuid
language sql stable security definer set search_path='' as $$
  with me as materialized (select private.is_platform_admin_actor(reviewer) platform,
    (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=reviewer) as role,
    (select m.department_code from public.workspace_members m where m.workspace_id=wid and m.user_id=reviewer) as department)
  select a.user_id from me join public.workspace_members a on a.workspace_id=wid and a.user_id<>reviewer
    and (person is null or a.user_id=person) and (me.platform or private.account_is_approved(a.user_id))
  where (me.platform or me.role='owner' or (me.role='admin' and a.role<>'owner') or (me.role='md' and a.role='head')
    or (me.role='head' and me.department=a.department_code and private.lower_task_role(me.role,a.role))
    or a.user_id in (select private.line_reports(wid,reviewer)))
  union all
  select f.user_id from me cross join lateral private.former_members(wid) f
    where f.user_id<>reviewer and (person is null or f.user_id=person)
      and (me.platform or me.role='owner' or (me.role='admin' and f.member_role<>'owner'))
$$;
create or replace function private.reviewed_time_authors(wid uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  select author from private.time_reviewed_by(wid,(select auth.uid())) author where private.can_use_workspace_feature(wid,'time')
$$;
create or replace function private.can_review_time(wid uuid,author uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select author is not null and private.can_use_workspace_feature(wid,'time') and exists(select from private.time_reviewed_by(wid,(select auth.uid()),author))
$$;
-- Who is told about new hours: the nearest people who can approve them. Without one, the Owners and Admins.
create function private.time_approvers(wid uuid,person uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  with candidates as materialized (
    select m.user_id,m.role in ('owner','admin') as top,
      m.user_id=s.reports_to or (m.role in ('owner','md') and a.role='head') or (m.role='head' and m.department_code=a.department_code) as near
    from public.workspace_members a left join private.workspace_staff_settings s on s.workspace_id=wid and s.user_id=person
    join public.workspace_members m on m.workspace_id=wid and (m.user_id=s.reports_to or m.role in ('owner','admin','md','head'))
    where a.workspace_id=wid and a.user_id=person
  ), approvers as materialized (
    select * from candidates c where private.account_is_approved(c.user_id) and private.workspace_feature_write_for(wid,c.user_id,'time')
      and not private.member_action_blocked(wid,c.user_id,'time_entries.update') and exists(select from private.time_reviewed_by(wid,c.user_id,person))
  )
  select user_id from approvers where near or (top and not exists(select from approvers where near))
$$;
revoke all on function private.line_reports(uuid,uuid),private.former_members(uuid),private.time_reviewed_by(uuid,uuid,uuid),private.time_approvers(uuid,uuid)
  from public,anon,authenticated,service_role;

select pg_temp.patch('private.capture_notification_recipients()',$q$exists(
          select 1 from public.workspace_members author
          where author.workspace_id=m.workspace_id and author.user_id=new.subject_id
            and ((m.role in ('owner','md') and author.role='head')
              or (m.role='head' and m.department_code=author.department_code and author.role in ('member','analyst','lead','manager')))
        )$q$,'m.user_id in (select private.time_approvers(new.workspace_id,new.subject_id))');
select pg_temp.patch('private.notification_delivery_allowed(bigint,uuid)',$q$actor<>event.subject_id and exists(
        select from public.workspace_members m left join public.workspace_members r
          on r.workspace_id=m.workspace_id and r.user_id=actor
        where m.workspace_id=event.workspace_id and m.user_id=event.subject_id and (platform
          or (r.role in ('owner','md') and m.role='head')
          or (r.role='head' and r.department_code=m.department_code and m.role in ('member','analyst','lead','manager'))))$q$,
  'exists(select from private.time_reviewed_by(event.workspace_id,actor,event.subject_id))');
select pg_temp.patch('private.workspace_time_capabilities(uuid)',$q$role in ('owner','md','head')$q$,$q$role in ('owner','admin','md','head','manager','lead')$q$);

-- 2. Whoever reads the hours of the whole workspace also reads those of former members.
create or replace function private.shared_time_authors(wid uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  with me as materialized (select private.is_platform_admin() platform,
    (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid())) as role
    where private.current_account_is_approved() and private.oauth_client() is null and private.can_use_workspace_feature(wid,'time'))
  select author from me cross join lateral private.workspace_reporting_members(wid) author
    where me.platform or me.role in ('owner','admin','md','head','manager','lead')
  union all
  select f.user_id from me cross join lateral private.former_members(wid) f where me.platform or me.role in ('owner','admin','md')
$$;
create or replace function private.time_report_members(wid uuid,scope_code text)
returns table(user_id uuid,department_code text,role text,display_name text,can_review boolean)
language sql stable security definer set search_path='' as $$
  with shared as materialized (select private.shared_time_authors(wid) id),
    reviewed as materialized (select private.reviewed_time_authors(wid) id),
    people as (select m.user_id,m.department_code,m.role,nullif(m.display_name,'') as display_name
        from public.workspace_members m where m.workspace_id=wid and private.account_is_approved(m.user_id)
      union all select f.user_id,null,'former',f.display_name from private.former_members(wid) f)
  select m.user_id,m.department_code,m.role,m.display_name,m.user_id in (select id from reviewed)
  from people m
  where private.current_account_is_approved() and private.can_use_workspace_feature(wid,'time')
    and ((scope_code='mine' and m.user_id=(select auth.uid()))
      or (scope_code='review' and m.user_id in (select id from reviewed))
      or (scope_code='direct' and m.user_id in (select id from shared)
        and exists(select 1 from private.workspace_staff_settings s where s.workspace_id=wid
          and s.user_id=m.user_id and s.reports_to=(select auth.uid())))
      or (scope_code='visible' and (m.user_id=(select auth.uid()) or m.user_id in (select id from shared))))
$$;
-- These lists meant to show the whole workspace to a Managing director too, but workspace_role calls one a viewer.
create or replace function pg_temp.reads_everybody() returns text language sql as $$ select $q$((select private.workspace_role(wid)) in ('owner','admin')
      or (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid()))='md')$q$ $$;
-- They appear only where they have hours, and never count as somebody who could work.
do $$ declare fn regprocedure:='public.time_insights(uuid,text,text,text,text,integer,date,date,uuid,uuid)'; begin
  perform pg_temp.patch(fn,'select * from roster where person_id is null or user_id=person_id',
    $q$select * from roster where (person_id is null or user_id=person_id) and (role<>'former' or user_id in (select user_id from eligible))$q$);
  perform pg_temp.patch(fn,$q$from selected_people where role not in ('viewer','md')$q$,$q$from selected_people where role not in ('viewer','md','former')$q$);
  fn:='public.working_hours(uuid,date,text,boolean)';
  perform pg_temp.patch(fn,$q$(select private.workspace_role(wid)) in ('owner','admin','md')$q$,pg_temp.reads_everybody());
  perform pg_temp.patch(fn,'and t.week_start=start_day
  order by 2,1',$q$and t.week_start=start_day
  where p.role<>'former' or s.actual>0
  order by 2,1$q$);
end $$;
select pg_temp.patch('public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text)',
  $q$(select private.workspace_role(wid)) in ('owner','admin','md')$q$,pg_temp.reads_everybody()||' or can_review');
select pg_temp.patch('public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text)',
  $q$(select private.workspace_role(wid)) in ('owner','admin','md')$q$,pg_temp.reads_everybody()||' or r.can_review');
select pg_temp.patch('private.client_rows(uuid,uuid)','(select private.workspace_reporting_members(wid))',
  '(select private.workspace_reporting_members(wid) union all select f.user_id from private.former_members(wid) f)');
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','join roster r on r.id=e.user_id where has_time',
  $q$join (select id from roster union all select f.user_id from private.former_members(wid) f where actor_role in ('owner','admin','md')) r on r.id=e.user_id where has_time$q$);
-- Whether the person worked elsewhere at that time is not for the reviewer of this workspace.
select pg_temp.patch('public.correct_reviewed_time_entry(uuid,uuid,text,text,date,time,time,text)','where e.user_id=original.user_id and e.id<>eid',
  'where e.workspace_id=wid and e.user_id=original.user_id and e.id<>eid');

-- 3.
select pg_temp.patch('private.can_assign_team_member(uuid,uuid)',$q$(actor.role='md' or (actor.department_code is not null and actor.department_code=candidate.department_code)))$q$,
  $q$(actor.role='md' or (actor.department_code is not null and actor.department_code=candidate.department_code)))
        or candidate.user_id in (select private.line_reports(wid,actor.user_id))$q$);
select pg_temp.patch('private.workspace_reporting_members(uuid)',$q$(a.role in ('head','manager','lead') and private.lower_task_role(a.role,m.role)
        and (a.department_code=m.department_code or
          (a.department_code is null and m.department_code is null and exists(
            select 1 from private.workspace_staff_settings s where s.workspace_id=wid
            and s.user_id=m.user_id and s.reports_to=a.user_id)))))$q$,
  $q$(a.role in ('head','manager','lead') and private.lower_task_role(a.role,m.role) and a.department_code=m.department_code)
      or m.user_id in (select private.line_reports(wid,(select auth.uid()))))$q$);
select pg_temp.patch('private.capture_notification_recipients()',$q$
            and private.lower_task_role(m.role,a.role)
            and (m.role in ('owner','admin','md') or m.department_code=a.department_code))$q$,$q$
            and ((m.role in ('owner','admin','md') and private.lower_task_role(m.role,a.role)) or a.user_id in (select private.line_reports(new.workspace_id,m.user_id))))$q$);
select pg_temp.patch('private.late_task_people(uuid,uuid)',$q$(m.role in ('head','manager','lead') and private.lower_task_role(m.role,a.role) and m.department_code is not distinct from a.department_code)$q$,
  'person in (select private.line_reports(wid,m.user_id))');

-- 4.
select pg_temp.patch('private.can_see_task(uuid,uuid,uuid)',$q$actor.role in ('owner','admin','md','viewer')
      or actor.user_id in (assignee_id,creator_id)$q$,$q$actor.role in ('owner','admin','md')
      or case when actor.role='viewer' then actor.department_code=candidate.department_code else actor.user_id in (assignee_id,creator_id) end$q$);
-- Nor does one get emails about the tasks of another department.
select pg_temp.patch('private.notification_delivery_allowed(bigint,uuid)','(actor in (t.assignee,t.created_by) or platform',
  $q$(role_name<>'viewer' or exists(select from public.workspace_members v join public.workspace_members m on m.workspace_id=v.workspace_id
          and m.department_code=v.department_code where v.workspace_id=t.workspace_id and v.user_id=actor and m.user_id=t.assignee))
        and (actor in (t.assignee,t.created_by) or platform$q$);

-- 5. The timer stops after the change, so that the people are told who may approve these hours now. The Admin needs no right to edit
-- tasks or time for this, as in a removal. The locks follow the order of the timer and of a task change: person, tasks, membership.
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)',$q$revokes_timer:=requested_role in ('viewer','md') and exists (
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member and m.custom_role_id is not null
  );$q$,$q$revokes_timer:=requested_role in ('viewer','md');$q$);
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)',$q$
  if revokes_timer then perform pg_advisory_xact_lock(hashtextextended(member::text,5)); end if;$q$,$q$
  if revokes_timer then perform pg_advisory_xact_lock(hashtextextended(member::text,5)); end if;
  if requested_role='viewer' then
    perform 1 from public.tasks t where t.workspace_id=wid and t.assignee=member and t.status not in ('approved','done','cancelled') order by t.id for update;
  end if;$q$);
-- The platform page locks the membership before it calls update_staff_access, so it takes the same locks first.
select pg_temp.patch('private.edit_platform_user(uuid,uuid,text,text,text,text)',$q$
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member) order by m.user_id for update;$q$,$q$
  if requested_role in ('viewer','md') then perform pg_advisory_xact_lock(hashtextextended(member::text,5)); end if;
  if requested_role='viewer' then
    perform 1 from public.tasks t where t.workspace_id=wid and t.assignee=member and t.status not in ('approved','done','cancelled') order by t.id for update;
  end if;
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member) order by m.user_id for update;$q$);
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)',$q$
  if revokes_timer then perform private.stop_custom_role_timers(wid,array[member]); end if;$q$,'');
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)',$q$
  where m.workspace_id=wid and m.user_id=member;
end$q$,$q$
  where m.workspace_id=wid and m.user_id=member;
  if revokes_timer then
    insert into private.member_lifecycle_transactions values(txid_current(),actor);
    perform private.stop_custom_role_timers(wid,array[member]);
    if requested_role='viewer' then
      update public.tasks t set assignee=null where t.workspace_id=wid and t.assignee=member and t.status not in ('approved','done','cancelled');
    end if;
    delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  end if;
end$q$);
