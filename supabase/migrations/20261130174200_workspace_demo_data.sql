create table private.workspace_demos (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade
);
alter table private.workspace_demos enable row level security;
revoke all on private.workspace_demos from public,anon,authenticated,service_role;

create function private.my_demo_workspace()
returns uuid language sql stable security definer set search_path='' as $$
  select d.workspace_id from private.workspace_demos d
  where d.user_id=(select auth.uid()) and private.oauth_client() is null
$$;

create function private.require_demo_owner_session()
returns uuid language plpgsql stable set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if actor is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  return actor;
end $$;

-- Sample workspaces never send staff invitations or store live provider credentials.
create function private.reject_demo_connections()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from private.workspace_demos d where d.workspace_id=new.workspace_id) then
    raise check_violation using message='Use a regular workspace for invitations and integrations';
  end if;
  return new;
end $$;

create trigger reject_demo_invitations before insert on private.workspace_invites
  for each row execute function private.reject_demo_connections();
create trigger reject_demo_provider_credentials before insert or update on private.workspace_provider_credentials
  for each row execute function private.reject_demo_connections();
create trigger reject_demo_meta_credentials before insert or update on private.workspace_meta_credentials
  for each row execute function private.reject_demo_connections();

create function private.create_demo_workspace()
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.require_demo_owner_session();
  wid uuid;
  launch uuid;
  monitor uuid;
  campaign uuid;
  client uuid;
  own_source uuid;
  watch_source uuid;
  launch_signal uuid;
  competitor_signal uuid;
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
  values(wid,'Market watch','Northstar','Review competitor announcements and recurring concerns.') returning id into monitor;

  insert into public.campaigns(workspace_id,project_id,name,objective,starts_on,ends_on,status,ai_category)
  values(wid,launch,'Spring preview','Publish the preview and collect product feedback.',seed_date-6,seed_date+9,'active',null)
  returning id into campaign;
  insert into public.time_accounts(workspace_id,name,account_group)
  values(wid,'Northstar Studio','ext') returning id into client;
  insert into public.time_account_assignments(workspace_id,account_id,user_id)
  values(wid,client,actor) on conflict do nothing;

  insert into public.sources(workspace_id,project_id,name,platform,reference,provider,eligibility,listening_purpose,brand_name)
  values(wid,launch,'Northstar Community','facebook_page','northstar_sample','fixture','disabled','owned','Northstar')
  returning id into own_source;
  insert into public.sources(workspace_id,project_id,name,platform,reference,provider,eligibility,listening_purpose,brand_name)
  values(wid,monitor,'Aster Mobility','instagram','aster_demo','fixture','disabled','competitor','Aster')
  returning id into watch_source;

  insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,
    observed_at,published_at,metrics_observed_at,reactions,comment_count,review_status,sentiment,topic)
  values(wid,launch,own_source,'demo-launch','Northstar opens reservations for the spring release.',
    'northstar opens reservations for the spring release',now()-interval '3 days',now()-interval '3 days',
    now()-interval '3 days',74,3,'reviewed','neutral','availability')
  returning id into launch_signal;
  insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,
    observed_at,published_at,metrics_observed_at,reactions,comment_count,sentiment,topic)
  values(wid,monitor,watch_source,'demo-competitor','Aster announces weekend test drives for its compact electric model.',
    'aster announces weekend test drives for its compact electric model',now()-interval '2 days',
    now()-interval '2 days',now()-interval '1 day',127,2,'neutral','launch')
  returning id into competitor_signal;
  insert into public.signals(workspace_id,project_id,source_id,external_id,evidence_kind,parent_signal_id,
    content,search_text,observed_at,sentiment,topic,segment,alert_type,classification_method)
  values
    (wid,launch,own_source,'demo-availability','comment',launch_signal,'Can I reserve one this week?',
      'can i reserve one this week',now()-interval '2 days','inquiry','availability','purchase intent',null,'keyword'),
    (wid,launch,own_source,'demo-delivery','comment',launch_signal,'My delivery is late and support has not replied.',
      'my delivery is late and support has not replied',now()-interval '1 day','negative','delivery','customer experience','complaint','keyword'),
    (wid,launch,own_source,'demo-support','comment',launch_signal,'The support team answered my question quickly.',
      'the support team answered my question quickly',now()-interval '5 hours','positive','service','customer experience',null,'keyword'),
    (wid,monitor,watch_source,'demo-price','comment',competitor_signal,'What is the price of the Aster model?',
      'what is the price of the aster model',now()-interval '1 day','inquiry','price','purchase intent',null,'keyword');

  insert into public.tasks(workspace_id,project_id,campaign_id,created_by,assignee,title,status,priority,due_on,review_rating,review_note,reviewed_at)
  values(wid,launch,campaign,actor,actor,'Approve launch brief','done','normal',seed_date-5,5,
    'The brief addresses the audience’s most common questions.',now()-interval '5 days')
  returning id into completed_task;
  insert into public.tasks(workspace_id,project_id,campaign_id,signal_id,created_by,assignee,title,status,priority,due_on,review_rating,reviewed_at)
  values
    (wid,launch,campaign,null,actor,actor,'Check campaign copy','approved','normal',seed_date-2,4,now()-interval '2 days'),
    (wid,launch,campaign,launch_signal,actor,actor,'Answer launch availability questions','doing','high',seed_date+1,null,null),
    (wid,launch,campaign,null,actor,actor,'Review the product FAQ','review','normal',seed_date+2,null,null),
    (wid,monitor,null,competitor_signal,actor,actor,'Summarize competitor announcements','todo','normal',seed_date+3,null,null);

  insert into public.time_entries(workspace_id,user_id,task_id,account_id,note,entry_kind,entry_source,
    started_at,ended_at,elapsed_seconds,state)
  values
    (wid,actor,completed_task,client,'Drafted the launch brief','task','manual',
      now()-interval '5 days 1 hour',now()-interval '5 days',3600,'stopped'),
    (wid,actor,null,client,'Preview campaign planning','meeting','manual',
      now()-interval '2 days 30 minutes',now()-interval '2 days',1800,'stopped');

  insert into public.meta_portfolios(workspace_id,page_id,page_name,origin,status,last_attempt)
  values(wid,'100001','Northstar Studio','demo','current',now());
  insert into public.meta_daily_metrics(workspace_id,page_id,origin,day,collected_at,fb_followers,ig_followers,ig_media)
  select wid,'100001','demo',seed_date-days,now()-make_interval(days=>days),
    1360-days*14,880-days*9,73-days from generate_series(0,6) days;

  perform public.create_report(wid,'Spring preview listening summary',seed_date-6,seed_date);
  return wid;
end $$;

create function private.remove_demo_workspace()
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.require_demo_owner_session();
  demo_workspace public.workspaces%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(actor::text,865));
  select w.* into demo_workspace from private.workspace_demos d join public.workspaces w on w.id=d.workspace_id
    where d.user_id=actor for update of w;
  if not found then return; end if;
  if exists (select 1 from public.workspace_members m
      where m.workspace_id=demo_workspace.id and m.user_id<>actor) then
    raise check_violation using message='Remove additional members before deleting the demo workspace';
  end if;
  perform private.delete_workspace(demo_workspace.id,demo_workspace.name);
  delete from public.organizations o where o.id=demo_workspace.organization_id
    and not exists(select 1 from public.workspaces w where w.organization_id=o.id);
end $$;

create function public.my_demo_workspace() returns uuid
language sql stable security invoker set search_path='' as $$ select private.my_demo_workspace() $$;

create function public.create_demo_workspace() returns uuid
language sql security invoker set search_path='' as $$ select private.create_demo_workspace() $$;

create function public.remove_demo_workspace() returns void
language sql security invoker set search_path='' as $$ select private.remove_demo_workspace() $$;

revoke all on function private.require_demo_owner_session(),private.reject_demo_connections(),
  private.my_demo_workspace(),private.create_demo_workspace(),private.remove_demo_workspace(),
  public.my_demo_workspace(),public.create_demo_workspace(),public.remove_demo_workspace() from public,anon,authenticated,service_role;
grant execute on function private.my_demo_workspace(),private.create_demo_workspace(),private.remove_demo_workspace(),
  public.my_demo_workspace(),public.create_demo_workspace(),public.remove_demo_workspace() to authenticated;
