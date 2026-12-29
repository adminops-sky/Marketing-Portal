-- Phase 12: tasks.
-- 1. A task needs no project or client any more. It can name a lead or a deal, and it can have a due time.
-- 2. Everyone except Viewers adds tasks for themselves and may finish them. A CRM Manager or Team Leader leads the people of their CRM teams, as a Team lead leads a department.
-- 3. A saved task can be changed.
-- 4. A task has comments and files. Whoever can open the task reads them.
-- 5. A task that is still open two days after its due date tells the manager, once.
-- 6. The list says which tasks are at risk. Time on a project's task counts for the client of the project.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. The links. A task belongs to a project or a client or neither, never to both, so nothing counts it twice. A campaign still brings its project along, and a deal its lead.
alter table private.crm_deals add constraint crm_deals_of_lead unique(workspace_id,lead_id,id);
drop index private.crm_deals_lead;
alter table public.tasks drop constraint tasks_one_destination,
  add column lead_id uuid,add column deal_id uuid,add column due_time time,
  add constraint tasks_one_destination check(num_nonnulls(project_id,client_account_id)<=1 and (project_id is not null or (signal_id is null and campaign_id is null))),
  add constraint tasks_deal_has_lead check(deal_id is null or lead_id is not null),
  add constraint tasks_time_has_day check(due_time is null or due_on is not null),
  -- Postgres knows a day "infinity". One such task would stop the list for everybody, because nobody can count the days to it.
  add constraint tasks_real_day check(due_on between '0001-01-01' and '9999-12-31'),
  add constraint tasks_workspace_fkey foreign key(workspace_id) references public.workspaces(id),
  add constraint tasks_lead_fkey foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id),
  add constraint tasks_deal_fkey foreign key(workspace_id,lead_id,deal_id) references private.crm_deals(workspace_id,lead_id,id);
create index tasks_lead on public.tasks(workspace_id,lead_id) where lead_id is not null;
grant insert(lead_id,deal_id,due_time) on public.tasks to authenticated;
-- An account that ever made a task could not be deleted, because this history demanded its creator for ever.
alter table private.management_task_history alter column creator drop not null;

-- 2. Whom a CRM Manager or Team Leader leads: themselves and the people in their teams and the teams below, also those without a CRM role.
-- Work never goes upwards. Members and Analysts are led by anyone who leads their team, everybody above only by a higher role in the portal. Nobody leads another leader of the CRM, only a Manager leads Team Leaders.
-- A CRM role that the workspace made itself counts when it sees teams and may assign leads.
create function private.crm_team_people(only_workspace uuid default null) returns table(workspace_id uuid,user_id uuid) language sql stable security definer set search_path='' as $$
  select distinct g.workspace_id,p.user_id from public.crm_workspace_access g
  join public.workspace_members a on a.workspace_id=g.workspace_id and a.user_id=g.user_id and a.role<>'viewer'
  cross join lateral (select private.crm_context(g.workspace_id) v offset 0) c
  join private.team_members x on x.workspace_id=g.workspace_id
  join private.teams t on t.workspace_id=x.workspace_id and t.id=x.team_id and v->'teams' ? t.name
  join public.workspace_members p on p.workspace_id=x.workspace_id and p.user_id=x.user_id
  left join public.crm_workspace_access h on h.workspace_id=p.workspace_id and h.user_id=p.user_id
  left join lateral private.crm_catalog(g.workspace_id) r on r.code=coalesce(h.custom_role_id::text,h.role_code)
  where g.user_id=(select auth.uid()) and (only_workspace is null or g.workspace_id=only_workspace)
    and g.role_code in ('sales_manager','team_leader','custom') and v->>'scope'='team' and v->'permissions' ? 'assign'
    and (p.user_id=g.user_id or ((p.role in ('member','analyst','viewer') or private.lower_task_role(a.role,p.role))
      and ((r.scope in ('team','workspace') and 'assign'=any(r.permissions)) is not true or (g.role_code='sales_manager' and h.role_code='team_leader'))))
$$;
do $$ declare fn regprocedure; begin
  -- "exists" and not "in": for a task without a person "in" answers nothing at all, and nothing is not a refusal.
  -- Give, take back, move and review follow this one rule. Deleting stays with Team leads and above, because it asks for unassigned tasks first.
  perform pg_temp.patch('private.can_assign_team_member(uuid,uuid)',$q$candidate.department_code)))
      )))
  ))$q$,$q$candidate.department_code)))
      )))
  ) or exists(select from private.crm_team_people(wid) c where c.user_id=assignee_id))$q$);
  perform pg_temp.patch('public.review_workspace_task(uuid,uuid,uuid,integer,text,boolean)',$q$and private.lower_task_role(caller.role,target.role)
    ))$q$,$q$and private.lower_task_role(caller.role,target.role)
    ) and not exists(select from private.crm_team_people(wid) c where c.user_id=item.assignee))$q$);
  -- The rights over the person who has the task and the one who gets it are checked below.
  perform pg_temp.patch('public.assign_workspace_task(uuid,uuid,uuid)','if not private.can_assign_team_member(wid,null) then',$q$if not private.can_use_workspace_feature(wid,'tasks') then$q$);
  -- They read the tasks of these people too, see their names, find them with the search and in the numbers above the list.
  perform pg_temp.patch('private.report_assignees(uuid)',$q$and private.can_use_workspace_feature(m.workspace_id,'tasks')$q$,$q$and private.can_use_workspace_feature(m.workspace_id,'tasks')
  union select c.workspace_id,c.user_id from private.crm_team_people(only_workspace) c$q$);
  perform pg_temp.patch('public.workspace_people(uuid)','union select (select auth.uid())','union select (select auth.uid()) union select c.user_id from private.crm_team_people(wid) c');
  perform pg_temp.patch('public.portal_search_page(uuid,text,text,integer,integer,text,text,uuid)','or t.assignee=(select auth.uid()))','or t.assignee=(select auth.uid()) or t.assignee in (select c.user_id from private.report_assignees(wid) c))');
  foreach fn in array array(select oid from pg_proc where pronamespace='private'::regnamespace and proname in ('task_progress_details','task_progress_statuses')) loop
    perform pg_temp.patch(fn,'else private.can_see_task(wid,t.assignee,t.created_by) end)','else private.can_see_task(wid,t.assignee,t.created_by) end or t.assignee in (select x.user_id from private.crm_team_people(wid) x))'); end loop;
  perform pg_temp.patch('private.task_assignees(uuid)','and private.can_assign_team_member(wid,m.user_id)','and (m.user_id=(select auth.uid()) or private.can_assign_team_member(wid,m.user_id))');
  -- Who made a task for themselves may also finish, cancel, park or take it back. A task from somebody else goes through a review, and so does one that was sent back for changes.
  perform pg_temp.patch('public.move_task(uuid,uuid,text)',$q$and new_status in ('todo','doing','review'),false)$q$,
    $q$and (new_status in ('todo','doing','review') or (item.created_by=actor and item.reviewed_at is null and item.status<>'approved' and new_status in ('backlog','changes','done','cancelled'))),false)$q$);
  -- A leader can also send it back with the move menu or on the board. That leaves the same mark as the review form.
  perform pg_temp.patch('public.move_task(uuid,uuid,text)',$q$reviewed_at=case when new_status='changes' then null else$q$,$q$reviewed_at=case when new_status='changes' then case when item.assignee is distinct from actor then now() end else$q$);
  -- Give a task away, approve it there and take it back: that was a way around "nobody approves their own task". Whoever takes an approved task gets it back in the review, also through the assistant.
  perform pg_temp.patch('public.assign_workspace_task(uuid,uuid,uuid)','set assignee=assignee_id,',$q$set assignee=assignee_id,status=case when status='approved' and assignee_id=auth.uid() then 'review' else status end,$q$);
  perform pg_temp.patch('private.agent_workspace_operation(text,uuid,text,jsonb)','assignee=assignee_id,review_rating=',$q$assignee=assignee_id,status=case when t.status='approved' and assignee_id=actor and t.assignee is distinct from actor then 'review' else t.status end,review_rating=$q$);
end $$;

-- Who may add a task. Viewers and people with view-only access stay out: check_task_assignee and the access level refuse them.
-- A lead can be linked by who can open it, because its own row rule answers here. A deal has to belong to that lead.
alter policy task_create on public.tasks with check(
  (assignee=(select auth.uid()) or private.can_assign_team_member(workspace_id,assignee)) and created_by=(select auth.uid())
  and (signal_id is null or exists(select from public.signals s where s.id=tasks.signal_id and s.workspace_id=tasks.workspace_id and s.project_id=tasks.project_id))
  and (client_account_id is null or exists(select from public.time_accounts a where a.id=tasks.client_account_id and a.workspace_id=tasks.workspace_id and a.archived_at is null))
  and (lead_id is null or exists(select from public.crm_lead_records l where l.id=tasks.lead_id and l.workspace_id=tasks.workspace_id)));

-- The tasks among these that the signed-in person may open: the row rule workspace_read, for functions that do not ask it.
create function private.open_tasks(wid uuid,ids uuid[]) returns setof public.tasks language sql stable security definer set search_path='' as $$
  select t.* from public.tasks t where t.workspace_id=wid and t.id=any(ids[1:200]) and private.can_use_workspace_feature(wid,'tasks')
    and (private.can_see_task(wid,t.assignee,t.created_by) or t.assignee in (select r.user_id from private.report_assignees(wid) r))
$$;
-- The lead behind each task: null for who may not open the lead, so the page says "Private lead". More people read a task than may read its lead.
-- The name needs the right to contact details and the deal the right to see money, as on the page of the lead.
create function private.task_leads(wid uuid,ids uuid[]) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(t.id,case when l.deleted_at is null and private.crm_visible(v,auth.uid(),l.owner_id,private.team_name(wid,l.team_id)) then
      jsonb_build_object('lead',l.id,'name',coalesce(case when v->'permissions' ? 'contacts' then p.name end,l.interest),'deal',case when v->'permissions' ? 'revenue' or (v->'permissions' ? 'edit' and (l.owner_id=auth.uid() or v->'permissions' ? 'edit_team')) then d.name end) end),'{}')
  from private.open_tasks(wid,ids) t join public.crm_lead_records l on l.workspace_id=wid and l.id=t.lead_id
  left join private.crm_people p on p.workspace_id=wid and p.id=l.person_id left join private.crm_deals d on d.workspace_id=wid and d.id=t.deal_id
  cross join (select private.crm_context(wid) v offset 0) viewer
$$;
create function public.task_leads(wid uuid,ids uuid[]) returns jsonb language sql stable set search_path='' as $$ select private.task_leads(wid,ids) $$;

-- Who stands above the person of a task. Nobody stands above themselves, only Owners and Admins do: or a Team lead could move the date of a task from the Owner, and delete what the Owner wrote on it.
create function private.leads_person(wid uuid,person uuid) returns boolean language sql stable security definer set search_path='' as $$
  select private.can_assign_team_member(wid,person) and (person is distinct from auth.uid() or coalesce(private.workspace_role(wid) in ('owner','admin'),false))
$$;
-- 3. Change a saved task: only the answers that are sent. Whoever leads its person, and who made it for themselves. A finished task stays as it was reviewed.
create function private.change_task(wid uuid,task uuid,change jsonb) returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks; actor uuid:=auth.uid();
begin
  select * into item from private.open_tasks(wid,array[task]);
  if not found or not (private.leads_person(wid,item.assignee) or coalesce(item.assignee=actor and item.created_by=actor and private.can_receive_task(wid,actor),false)) then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  -- Asked again here: somebody can approve the task or give it away in the same moment.
  update public.tasks t set (title,description,priority,due_on,due_time)=(select btrim(n.title),btrim(n.description),n.priority,n.due_on,n.due_time
      from jsonb_to_record(to_jsonb(t)||change) n(title text,description text,priority text,due_on date,due_time time))
    where t.workspace_id=wid and t.id=task and t.status not in ('approved','done','cancelled') and t.assignee is not distinct from item.assignee;
  if not found then raise sqlstate 'PT409'; end if;
end $$;
create function public.change_task(wid uuid,task uuid,change jsonb) returns void language sql set search_path='' as $$ select private.change_task(wid,task,change) $$;
-- The assistant clears a date. A time without a day is refused, so the time goes along.
select pg_temp.patch('private.agent_workspace_operation(text,uuid,text,jsonb)',$q$due_on=case when payload ? 'due_on' then (payload->>'due_on')::date else t.due_on end,$q$,
  $q$due_on=case when payload ? 'due_on' then (payload->>'due_on')::date else t.due_on end,due_time=case when payload->'due_on'='null' then null else t.due_time end,$q$);

-- 4. Comments. The table is closed, because the names of the writers need a function anyway.
create table private.task_comments(
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  task_id uuid not null,
  author_id uuid references auth.users(id) on delete set null,
  body text not null check(body ~ '\S' and length(body)<=1000),
  created_at timestamptz not null default now(),
  primary key(workspace_id,id),
  foreign key(workspace_id,task_id) references public.tasks(workspace_id,id) on delete cascade
);
create index task_comments_task on private.task_comments(workspace_id,task_id,created_at);
create index task_comments_author on private.task_comments(author_id) where author_id is not null;
alter table private.task_comments enable row level security;
revoke all on private.task_comments from public,anon,authenticated,service_role;
select pg_temp.patch('private.account_has_other_workspace_data(uuid,uuid,text)','or exists (select 1 from public.workspace_assets a where a.created_by=member and a.workspace_id<>wid)',
  'or exists (select 1 from public.workspace_assets a where a.created_by=member and a.workspace_id<>wid)
    or exists (select 1 from private.task_comments c where c.author_id=member and c.workspace_id<>wid)');

-- A file of a task follows the task, as a file of a lead follows the lead. The Files page, its functions, its access level and its notices leave it alone.
alter table public.workspace_assets drop constraint workspace_assets_check,add column task_id uuid,
  add constraint workspace_assets_one_owner check(num_nonnulls(lead_id,client_id,task_id)<=1),
  add constraint workspace_assets_task_fkey foreign key(workspace_id,task_id) references public.tasks(workspace_id,id) on delete cascade;
create index workspace_assets_task on public.workspace_assets(workspace_id,task_id) where task_id is not null;
alter policy read_ready_asset on public.workspace_assets using (lead_id is null and task_id is null and state='ready' and workspace_id in (select private.my_workspaces())
  and (client_id is null or (workspace_id,client_id) in (select c.workspace_id,c.client_id from private.my_clients() c)));
do $$ declare fn regprocedure; tg record; begin
  perform pg_temp.patch('public.finish_workspace_asset(uuid,uuid,boolean)','and lead_id is null and','and lead_id is null and task_id is null and');
  foreach fn in array array['private.remove_workspace_asset(uuid,uuid,uuid)','private.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer)']::regprocedure[] loop
    perform pg_temp.patch(fn,'and a.lead_id is null','and a.lead_id is null and a.task_id is null'); end loop;
  for tg in select t.tgname,pg_get_triggerdef(t.oid) definition from pg_trigger t where t.tgrelid='public.workspace_assets'::regclass and pg_get_triggerdef(t.oid) like '%lead_id IS NULL%' loop
    execute format('drop trigger %I on public.workspace_assets',tg.tgname);
    execute regexp_replace(tg.definition,'WHEN \(\((.*)\)\) EXECUTE','WHEN ((\1) AND '||case when tg.tgname like '%\_delete' then 'old' else 'new' end||'.task_id IS NULL) EXECUTE');
  end loop;
end $$;

-- Everyone who can be given a task may write on the tasks they can open.
create function private.writes_on_tasks(wid uuid) returns boolean language sql stable security definer set search_path='' as $$
  select private.is_platform_admin() or private.can_receive_task(wid,auth.uid())
$$;
create function private.writer_name(wid uuid,person uuid) returns text language sql stable set search_path='' as $$
  select coalesce((select coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),'Workspace member') from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=wid and m.user_id=person),case when private.is_platform_admin_actor(person) then 'Super Admin' else 'Former member' end)
$$;
-- What hangs on one task, for who can open it. "writes" is false for Viewers and people with view-only access, "manages" is true for who may remove what others wrote.
create function private.task_thread(wid uuid,task uuid) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('writes',private.writes_on_tasks(wid),'manages',private.leads_person(wid,t.assignee),
    'comments',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'text',c.body,'at',c.created_at,'by',private.writer_name(wid,c.author_id),'mine',c.author_id is not distinct from auth.uid()) order by c.created_at,c.id)
      from private.task_comments c where c.workspace_id=wid and c.task_id=t.id),'[]'),
    'files',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.object_name,'bytes',f.byte_size,'at',f.created_at,'by',private.writer_name(wid,f.created_by),'mine',f.created_by is not distinct from auth.uid()) order by f.created_at desc,f.id)
      from public.workspace_assets f where f.workspace_id=wid and f.task_id=t.id and f.state='ready'),'[]'))
  from private.open_tasks(wid,array[task]) t
$$;
create function public.task_thread(wid uuid,task uuid) returns jsonb language sql stable set search_path='' as $$ select private.task_thread(wid,task) $$;

-- Write a comment, or remove one's own. Whoever leads the person of the task may remove any. Nobody changes a comment.
create function private.task_comment(wid uuid,task uuid,cmd jsonb) returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks; actor uuid:=auth.uid();
begin
  select * into item from private.open_tasks(wid,array[task]);
  if not found or not private.writes_on_tasks(wid) then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  if cmd ? 'remove' then
    delete from private.task_comments c where c.workspace_id=wid and c.task_id=task and c.id=(cmd->>'remove')::uuid and (c.author_id=actor or private.leads_person(wid,item.assignee));
    if not found then raise insufficient_privilege; end if;
    return;
  end if;
  insert into private.task_comments(workspace_id,task_id,author_id,body) values(wid,task,actor,btrim(cmd->>'text'));
  insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id,detail_code) values(wid,'task','updated',actor,item.assignee,task,'comment');
end $$;
create function public.task_comment(wid uuid,task uuid,cmd jsonb) returns void language sql set search_path='' as $$ select private.task_comment(wid,task,cmd) $$;

-- One file of a task: add, done or failed (the upload), open, remove. The same steps as crm_file.
create function private.task_file(wid uuid,cmd jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare op text:=cmd->>'kind'; actor uuid:=auth.uid(); f public.workspace_assets; item public.tasks;
begin
  if op is null or op not in ('add','done','failed','open','remove') then raise check_violation; end if;
  if op<>'add' then
    select * into f from public.workspace_assets where workspace_id=wid and id=(cmd->>'file')::uuid and task_id is not null and state=case when op in ('done','failed') then 'pending' else 'ready' end for update;
    if not found or (op in ('done','failed') and f.created_by is distinct from actor) then raise insufficient_privilege; end if;
  end if;
  select * into item from private.open_tasks(wid,array[case when op='add' then (cmd->>'task')::uuid else f.task_id end]);
  if not found or (op<>'open' and not private.writes_on_tasks(wid)) or (op='remove' and f.created_by is distinct from actor and not private.leads_person(wid,item.assignee))
    then raise insufficient_privilege; end if;
  if op in ('add','open','remove') and not private.consume_budget(actor,wid,case op when 'add' then 'upload' when 'open' then 'download' else 'mutation' end) then raise sqlstate 'PT429'; end if;
  if op='open' then return jsonb_build_object('file',coalesce(f.object_revision,f.id),'format',f.file_format); end if;
  if op='add' then insert into public.workspace_assets(workspace_id,task_id,created_by,object_name,file_format,byte_size)
      values(wid,item.id,actor,cmd->>'name',cmd->>'format',(cmd->>'bytes')::int) returning * into f;
  elsif op='remove' then delete from public.workspace_assets where id=f.id;
  else update public.workspace_assets set state=case op when 'done' then 'ready' else 'failed' end where id=f.id;
  end if;
  return jsonb_build_object('file',f.id);
end $$;
create function public.task_file(wid uuid,cmd jsonb) returns jsonb language sql set search_path='' as $$ select private.task_file(wid,cmd) $$;

-- 5. The late alert, once for each task and due date. It goes to the person in "Reports to" if they may open the task, otherwise to the Owners and Admins. An Owner without a manager alerts nobody.
create function private.late_task_people(wid uuid,person uuid) returns setof uuid language sql stable set search_path='' as $$
  with late as (select a.role,a.department_code,s.reports_to from public.workspace_members a left join private.workspace_staff_settings s on s.workspace_id=wid and s.user_id=person where a.workspace_id=wid and a.user_id=person),
  boss as materialized (
    select m.user_id from late a join public.workspace_members m on m.workspace_id=wid and m.user_id=a.reports_to
    where private.account_is_approved(m.user_id) and private.workspace_feature_for(wid,m.user_id,'tasks') and (m.role in ('owner','admin','md') or private.is_platform_admin_actor(m.user_id)
      or (m.role in ('head','manager','lead') and private.lower_task_role(m.role,a.role) and m.department_code is not distinct from a.department_code)))
  select user_id from boss union select m.user_id from late a join public.workspace_members m on m.workspace_id=wid and m.role in ('owner','admin') and m.user_id<>person
    where a.role<>'owner' and private.account_is_approved(m.user_id) and not exists(select from boss)
$$;
create unique index inbox_late_task on private.portal_notification_events(workspace_id,resource_id,event_day) where detail_code='late';
do $$ begin
  -- It looks back two mornings, so a missed one loses nothing. Older tasks send no alert on the first day.
  perform pg_temp.patch('private.inbox_reminders()',$q$case when t.due_on=today then 'due' else 'overdue' end,t.due_on$q$,$q$case when t.due_on=today then 'due' when t.due_on=today-1 then 'overdue' else 'late' end,t.due_on$q$);
  perform pg_temp.patch('private.inbox_reminders()','t.due_on between today-1 and today','t.due_on between today-3 and today');
  perform pg_temp.patch('private.capture_notification_recipients()',$q$  if new.area='crm' or new.detail_code='summary' then$q$,$q$  if new.area='task' and new.detail_code='late' then
    insert into private.portal_notification_recipients(event_id,user_id) select new.id,p from private.late_task_people(new.workspace_id,new.subject_id) p on conflict do nothing;
    return null;
  end if;
  if new.area='crm' or new.detail_code='summary' then$q$);
  -- An account can be deleted now, so a task or comment can be without its writer. Without this line every change of such a task would fail.
  perform pg_temp.patch('private.capture_notification_recipients()',') eligible where eligible.id is distinct from new.actor_id',') eligible where eligible.id is not null and eligible.id is distinct from new.actor_id');
  -- A comment also reaches everyone who wrote on the task before, as long as they can open it.
  perform pg_temp.patch('private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)','and (t.assignee=viewer or t.created_by=viewer',$q$and (t.assignee=viewer or t.created_by=viewer or event.detail_code='comment'$q$);
  perform pg_temp.patch('private.capture_notification_recipients()',$q$      and t.workspace_id=new.workspace_id and t.id=new.resource_id
    union$q$,$q$      and t.workspace_id=new.workspace_id and t.id=new.resource_id
    union
    select c.author_id from private.task_comments c where new.area='task' and new.detail_code='comment' and c.workspace_id=new.workspace_id and c.task_id=new.resource_id
    union$q$);
  -- Email and push to a manager who is a Team lead, a Marketing manager or a Department head were cancelled, also for "ready for review".
  perform pg_temp.patch('private.notification_delivery_allowed(bigint,uuid)','(actor in (t.assignee,t.created_by) or platform or',$q$(actor in (t.assignee,t.created_by) or platform
          or (event.detail_code in ('review','late') and exists(select from private.workspace_staff_settings s where s.workspace_id=t.workspace_id and s.user_id=t.assignee and s.reports_to=actor))
          or (event.detail_code='comment' and exists(select from private.task_comments c where c.workspace_id=t.workspace_id and c.task_id=t.id and c.author_id=actor)) or$q$);
end $$;

-- 6. The open tasks at risk, with the reason. High: 4 late, 3 due today or tomorrow and not started. Medium: 2 due within three days and not started, 1 a day with five or more open tasks of the same person.
-- Counted for everyone alike, or two people would see a different risk for the same task.
create function private.task_risks(wid uuid) returns table(id uuid,risk integer) language sql stable security definer set search_path='' as $$
  select t.id,r.risk from (select o.id,o.due_on-(statement_timestamp() at time zone 'Africa/Cairo')::date days,o.status in ('backlog','todo') waits,o.assignee is not null and count(*) over(partition by o.assignee,o.due_on)>=5 busy
      from public.tasks o where o.workspace_id=wid and o.due_on is not null and o.status not in ('approved','done','cancelled')) t
    cross join lateral (select case when t.days<0 then 4 when t.waits and t.days<=1 then 3 when t.waits and t.days<=3 then 2 when t.busy then 1 end risk) r
  where r.risk is not null and private.can_use_workspace_feature(wid,'tasks')
$$;
-- The task list gets new columns at the end, so today's website goes on reading it. A cancelled task opens too: the list shows a link to it, and the page said that it does not exist.
do $$ declare fn regprocedure:='public.tasks_with_logged_time(uuid,text,uuid,uuid,text,text,bigint,bigint,boolean)'; body text:=pg_get_functiondef(fn); step text[]; begin
  foreach step slice 1 in array array[['logged_seconds bigint)','logged_seconds bigint, campaign_id uuid, lead_id uuid, created_by uuid, due_time time without time zone, risk integer)'],
    ['t.reviewed_at,duration.seconds','t.reviewed_at,duration.seconds,t.campaign_id,t.lead_id,t.created_by,t.due_time,coalesce(risky.risk,0)'],
    [$q$(t.id=task and t.status<>'cancelled')$q$,'t.id=task'],
    [') duration on true',') duration on true left join private.task_risks(wid) risky on risky.id=t.id']] loop
    if (length(body)-length(replace(body,step[1],'')))/length(step[1])<>1 then raise exception '% changed near: %',fn,step[1]; end if;
    body:=replace(body,step[1],step[2]);
  end loop;
  execute 'drop function '||fn; execute body;
end $$;
revoke all on function public.tasks_with_logged_time(uuid,text,uuid,uuid,text,text,bigint,bigint,boolean) from public,anon,service_role;
grant execute on function public.tasks_with_logged_time(uuid,text,uuid,uuid,text,text,bigint,bigint,boolean) to authenticated;

-- The next tasks on Today and on the personal Overview show their time, in this order, and say "Client" only for a client.
do $$ declare fn regprocedure:='public.mission_control_period(uuid,boolean,boolean,boolean,date,date)'; begin
  perform pg_temp.patch(fn,'select t.status,t.created_at,t.id,t.title,t.project_id,t.due_on,t.priority','select t.status,t.created_at,t.id,t.title,t.project_id,t.client_account_id,t.due_on,t.due_time,t.priority');
  perform pg_temp.patch(fn,$q$-'created_at' order by due_on nulls last,created_at desc,id)
      from (select id,title,project_id,due_on,priority,status,created_at from open_tasks
        order by due_on nulls last,created_at desc,id limit 5) q)$q$,$q$-'created_at' order by due_on nulls last,due_time nulls last,created_at desc,id)
      from (select id,title,project_id,client_account_id,due_on,due_time,priority,status,created_at from open_tasks
        order by due_on nulls last,due_time nulls last,created_at desc,id limit 5) q)$q$);
end $$;

-- The client of a project, for time on its tasks: only for who works for this client. Everyone else logs without a client, as today.
create function private.project_client(wid uuid,project uuid) returns uuid language sql stable set search_path='' as $$
  select a.id from public.projects p join public.time_accounts a on a.workspace_id=wid and a.id=p.client_id and a.archived_at is null
  where p.workspace_id=wid and p.id=project and a.id in (select c.client_id from private.client_people(wid,auth.uid()) c)
$$;
do $$ begin
  perform pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)','select t.title,t.client_account_id into','select t.title,coalesce(t.client_account_id,private.project_client(wid,t.project_id)) into');
  perform pg_temp.patch('public.log_account_cairo_time(uuid,uuid,text,text,date,time,time,uuid,uuid)','select t.client_account_id into','select coalesce(t.client_account_id,private.project_client(wid,t.project_id)) into');
  -- The table of clients on the Overview counts the tasks of their projects too, like the page of the client.
  perform pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',$q$select client_account_id,count(*) as assigned,count(*) filter(where status in ('approved','done')) as finished
      from assigned where has_tasks and has_accounts and client_account_id is not null group by client_account_id$q$,
    $q$select coalesce(t.client_account_id,p.client_id) client_account_id,count(*) as assigned,count(*) filter(where t.status in ('approved','done')) as finished
      from assigned t left join public.projects p on p.workspace_id=wid and p.id=t.project_id where has_tasks and has_accounts group by 1$q$);
end $$;

-- Functions start open to everybody in Postgres, so each new one is closed first.
do $$ declare fn regprocedure; begin
  for fn in select oid from pg_proc where (pronamespace='private'::regnamespace and proname in ('crm_team_people','open_tasks','task_leads','change_task','task_thread','writes_on_tasks','leads_person','writer_name','task_comment','task_file',
      'late_task_people','task_risks','project_client'))
    or (pronamespace='public'::regnamespace and proname in ('task_leads','change_task','task_thread','task_comment','task_file')) loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
  end loop;
end $$;
grant execute on function private.task_leads(uuid,uuid[]),private.change_task(uuid,uuid,jsonb),private.task_thread(uuid,uuid),private.task_comment(uuid,uuid,jsonb),private.task_file(uuid,jsonb),private.task_risks(uuid),
  public.task_leads(uuid,uuid[]),public.change_task(uuid,uuid,jsonb),public.task_thread(uuid,uuid),public.task_comment(uuid,uuid,jsonb),public.task_file(uuid,jsonb) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
