-- Existing demos and their records are left intact.
create or replace function private.create_demo_workspace()
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.require_demo_owner_session();
  wid uuid;
  launch uuid;
  monitor uuid;
  campaign uuid;
  client uuid;
  completed_task uuid;
  seed_date date:=(now() at time zone 'Africa/Cairo')::date;
begin
  perform pg_advisory_xact_lock(hashtextextended(actor::text,865));
  select d.workspace_id into wid from private.workspace_demos d where d.user_id=actor;
  if found then return wid; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;

  wid:=public.create_workspace_for_user('Northstar Demo');
  insert into private.workspace_demos(user_id,workspace_id) values(actor,wid);

  insert into public.projects(workspace_id,name,brand,description)
  values(wid,'Spring launch','Northstar','Prepare launch materials and track audience questions.') returning id into launch;
  insert into public.projects(workspace_id,name,brand,description)
  values(wid,'Brand guidelines','Northstar','Keep brand templates current.') returning id into monitor;

  insert into public.campaigns(workspace_id,project_id,name,objective,starts_on,ends_on,status,ai_category)
  values(wid,launch,'Spring preview','Publish the preview and collect product feedback.',seed_date-6,seed_date+9,'active',null)
  returning id into campaign;
  insert into public.time_accounts(workspace_id,name,account_group)
  values(wid,'Northstar Studio','ext') returning id into client;
  insert into public.time_account_assignments(workspace_id,account_id,user_id)
  values(wid,client,actor) on conflict do nothing;

  insert into public.tasks(workspace_id,project_id,campaign_id,created_by,assignee,title,status,priority,due_on,review_rating,review_note,reviewed_at)
  values(wid,launch,campaign,actor,actor,'Approve launch brief','done','normal',seed_date-5,5,
    'The brief addresses the audience’s most common questions.',now()-interval '5 days')
  returning id into completed_task;
  insert into public.tasks(workspace_id,project_id,campaign_id,signal_id,created_by,assignee,title,status,priority,due_on,review_rating,reviewed_at)
  values
    (wid,launch,campaign,null,actor,actor,'Check campaign copy','approved','normal',seed_date-2,4,now()-interval '2 days'),
    (wid,launch,campaign,null,actor,actor,'Answer launch availability questions','doing','high',seed_date+1,null,null),
    (wid,launch,campaign,null,actor,actor,'Review the product FAQ','review','normal',seed_date+2,null,null),
    (wid,monitor,null,null,actor,actor,'Update presentation templates','todo','normal',seed_date+3,null,null);

  insert into public.time_entries(workspace_id,user_id,task_id,account_id,note,entry_kind,entry_source,
    started_at,ended_at,elapsed_seconds,state)
  values
    (wid,actor,completed_task,client,'Drafted the launch brief','task','manual',
      now()-interval '5 days 1 hour',now()-interval '5 days',3600,'stopped'),
    (wid,actor,null,client,'Preview campaign planning','meeting','manual',
      now()-interval '2 days 30 minutes',now()-interval '2 days',1800,'stopped');

  return wid;
end $$;
