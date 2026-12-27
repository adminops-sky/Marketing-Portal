-- Phase 2: lead data.
-- One lead becomes one row. It holds its team, person, stage and answers itself, and links to a client and a campaign.
-- Phone numbers, sources, owners and tags get their own tables. The old table names stay as views, so existing functions keep working.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. New columns on the lead. Links use the workspace and the record together, so a lead can never point into another workspace.
alter table public.campaigns add constraint campaigns_workspace_key unique(workspace_id,id);
alter table public.crm_lead_records
  add column number bigint generated always as identity unique,
  add column team_id uuid,
  add column person_id uuid,
  add column client_id uuid,
  add column campaign_id uuid,
  add column pipeline text,
  add column stage text,
  add column assigned_at timestamptz,
  add column attempt timestamptz,
  add column connected timestamptz,
  add column review text,
  add column submitted_by uuid,
  add column qualified_at timestamptz,
  add column handoff_at timestamptz,
  add column closed text check(closed in ('won','lost','handoff')),
  add column deal jsonb,
  add column historical boolean not null default false,
  add column whatsapp_pending_at timestamptz,
  add column deadline_checked boolean not null default false,
  add column contact jsonb not null default '{}',
  add column fields jsonb not null default '{}',
  add column rating text check(rating in ('hot','qualified','warm','not_qualified','cold')),
  add column last_contact_at timestamptz,
  add column next_due_at timestamptz,
  add column created_by uuid default auth.uid();

-- Signed-in people could read every column of the leads they see. Keep that to the columns they had, plus number and team.
revoke select on public.crm_lead_records from authenticated;
grant select(workspace_id,id,number,team_id,owner_id,source,interest,received_at,released,pending,deleted_at)
  on public.crm_lead_records to authenticated;

update public.crm_lead_records l set
  team_id=(select t.id from private.teams t where t.workspace_id=l.workspace_id and t.name=l.team),
  person_id=coalesce(j.person_id,d.customer_id),pipeline=j.pipeline,stage=j.stage,assigned_at=j.assigned_at,attempt=j.attempt,
  connected=j.connected,review=j.review,submitted_by=j.submitted_by,qualified_at=j.qualified_at,handoff_at=j.handoff_at,
  closed=j.closed,deal=j.deal,historical=coalesce(j.historical,false),whatsapp_pending_at=j.whatsapp_pending_at,
  deadline_checked=coalesce(j.deadline_checked,false),contact=coalesce(d.contact,'{}'),fields=coalesce(d.fields,'{}'),
  last_contact_at=(select max(a.occurred_at) from private.crm_activity_log a where a.workspace_id=l.workspace_id and a.lead_id=l.id
    and a.kind in ('call','whatsapp','meeting held','attempt','connected') and a.event->>'outcome' is distinct from 'Failed'),
  next_due_at=(select min(t.due) from private.crm_tasks t where t.workspace_id=l.workspace_id and t.lead_id=l.id and t.state='scheduled'),
  created_by=(select nullif(a.author_id,l.workspace_id) from private.crm_activity_log a where a.workspace_id=l.workspace_id and a.lead_id=l.id
    and a.kind in ('create','import','intake') order by a.occurred_at,a.id limit 1)
from public.crm_lead_records x
  left join private.crm_journeys j on j.workspace_id=x.workspace_id and j.lead_id=x.id
  left join private.crm_details d on d.workspace_id=x.workspace_id and d.lead_id=x.id
where x.workspace_id=l.workspace_id and x.id=l.id;

alter table public.crm_lead_records
  alter column team_id set not null,
  add check(pipeline is null or (stage is not null and person_id is not null)),
  add foreign key(workspace_id,team_id) references private.teams(workspace_id,id),
  add foreign key(workspace_id,person_id) references private.crm_people(workspace_id,id),
  add foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete set null (client_id),
  add foreign key(workspace_id,campaign_id) references public.campaigns(workspace_id,id) on delete set null (campaign_id);
create index crm_lead_team on public.crm_lead_records(workspace_id,team_id,received_at);
create index crm_lead_person on public.crm_lead_records(workspace_id,person_id);
create index crm_lead_client on public.crm_lead_records(workspace_id,client_id) where client_id is not null;
create index crm_lead_campaign on public.crm_lead_records(workspace_id,campaign_id) where campaign_id is not null;

-- 2. The name of a team, for the view and the row rule below, and the team behind a typed name.
create function private.team_name(wid uuid,team uuid) returns text language sql stable security definer set search_path='' as $$
  select name from private.teams where workspace_id=wid and id=team
$$;
create function private.team_id(wid uuid,team text) returns uuid language plpgsql stable set search_path='' as $$
declare found_id uuid;
begin
  select id into found_id from private.teams where workspace_id=wid and lower(name)=lower(btrim(team));
  if not found then raise check_violation using message='This team is not on the Teams page'; end if;
  return found_id;
end $$;

-- 3. The old names. Reading and changing go straight to the lead. Adding goes through one trigger.
alter table private.crm_routes drop constraint crm_routes_workspace_id_lead_id_fkey,
  add foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade;
alter table private.crm_automation_runs drop constraint crm_automation_runs_workspace_id_lead_id_fkey,
  add foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade;
drop trigger crm_clear_attempt on private.crm_journeys;
drop trigger crm_stop_connected on private.crm_journeys;
drop trigger inbox_crm_qualification on private.crm_journeys;
-- The old tables keep their data under another name until the last phase. Nothing reads or changes them.
alter table private.crm_journeys rename to crm_journeys_before;
alter table private.crm_details rename to crm_details_before;
alter table private.crm_details_before enable row level security;

create view private.crm_journeys with(security_invoker=true) as
  select workspace_id,id lead_id,person_id,pipeline,stage,assigned_at,attempt,connected,review,submitted_by,qualified_at,handoff_at,
    closed,deal,historical,whatsapp_pending_at,deadline_checked from public.crm_lead_records where pipeline is not null;
alter view private.crm_journeys alter assigned_at set default now();
alter view private.crm_journeys alter historical set default false;
alter view private.crm_journeys alter deadline_checked set default false;
create view private.crm_details with(security_invoker=true) as
  select workspace_id,id lead_id,person_id customer_id,contact,fields from public.crm_lead_records;
alter view private.crm_details alter contact set default '{}';
alter view private.crm_details alter fields set default '{}';

create or replace view public.crm_leads with(security_invoker=true) as
  select workspace_id,id,private.team_name(workspace_id,team_id) team,owner_id,source,interest,received_at,released,pending
  from public.crm_lead_records where deleted_at is null;
alter view public.crm_leads alter id set default gen_random_uuid();
alter view public.crm_leads alter received_at set default now();
alter view public.crm_leads alter released set default false;
alter view public.crm_leads alter pending set default false;
drop policy crm_visible_records on public.crm_lead_records;
create policy crm_visible_records on public.crm_lead_records for select to authenticated using(
  private.crm_visible(private.crm_context(workspace_id),(select auth.uid()),owner_id,private.team_name(workspace_id,team_id)));
alter table public.crm_lead_records drop column team;

create function private.add_to_lead() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_table_name='crm_leads' then
    insert into public.crm_lead_records(workspace_id,id,team_id,owner_id,source,interest,received_at,released,pending)
      values(new.workspace_id,new.id,private.team_id(new.workspace_id,new.team),new.owner_id,new.source,new.interest,new.received_at,new.released,new.pending);
    return new;
  elsif tg_table_name='crm_details' then
    update public.crm_lead_records set person_id=new.customer_id,contact=new.contact,fields=new.fields
      where workspace_id=new.workspace_id and id=new.lead_id;
  else
    update public.crm_lead_records set person_id=new.person_id,pipeline=new.pipeline,stage=new.stage,assigned_at=new.assigned_at,
      attempt=new.attempt,connected=new.connected,review=new.review,submitted_by=new.submitted_by,qualified_at=new.qualified_at,
      handoff_at=new.handoff_at,closed=new.closed,deal=new.deal,historical=new.historical,
      whatsapp_pending_at=new.whatsapp_pending_at,deadline_checked=new.deadline_checked
      where workspace_id=new.workspace_id and id=new.lead_id and pipeline is null;
  end if;
  if not found then raise foreign_key_violation; end if;
  return new;
end $$;
create trigger add_to_lead instead of insert on public.crm_leads for each row execute function private.add_to_lead();
create trigger add_to_lead instead of insert on private.crm_journeys for each row execute function private.add_to_lead();
create trigger add_to_lead instead of insert on private.crm_details for each row execute function private.add_to_lead();

-- The three triggers of the old journey table move to the lead. Adding a journey did not start them, so it still does not.
select pg_temp.patch('private.crm_clear_deadline()','new.lead_id','new.id');
select pg_temp.patch('private.crm_automation_guard()',$q$elsif tg_table_name='crm_lead_records' then$q$,$q$elsif tg_name='crm_stop_owner' then$q$);
select pg_temp.patch('private.crm_automation_guard()','new.lead_id','new.id');
select pg_temp.patch('private.capture_crm_inbox()',$q$tg_table_name='crm_journeys'$q$,$q$tg_table_name='crm_lead_records'$q$);
select pg_temp.patch('private.capture_crm_inbox()','new.lead_id','lead');
select pg_temp.patch('private.capture_crm_inbox()','  occurrence uuid;',
  $q$  occurrence uuid;
  lead uuid:=coalesce(to_jsonb(new)->>'lead_id',to_jsonb(new)->>'id');$q$);
create trigger crm_clear_attempt after update of attempt on public.crm_lead_records for each row
  when(old.pipeline is not null and old.attempt is null and new.attempt is not null) execute function private.crm_clear_deadline();
create trigger crm_stop_connected after update of connected,closed,historical,qualified_at on public.crm_lead_records for each row
  when(old.pipeline is not null and (old.connected,old.closed,old.historical,old.qualified_at)
    is distinct from (new.connected,new.closed,new.historical,new.qualified_at)) execute function private.crm_automation_guard();
create trigger inbox_crm_qualification after update of review on public.crm_lead_records for each row
  when(old.pipeline is not null and old.review is distinct from new.review) execute function private.capture_crm_inbox();

-- 4. A person can be a business with a page, and needs no number. Numbers also get their own table, so phase 3 can protect them there.
alter table private.crm_people
  add column business boolean not null default false,
  add column page text check(page ~ '^https?://[^[:space:]]+$' and length(page)<=500),
  alter column phone set default '';
create table private.crm_phones(
  workspace_id uuid not null,
  person_id uuid not null,
  phone text not null check(phone<>''),
  main boolean not null default false,
  primary key(workspace_id,person_id,phone),
  foreign key(workspace_id,person_id) references private.crm_people(workspace_id,id) on delete cascade
);
create unique index crm_phones_main on private.crm_phones(workspace_id,person_id) where main;
create index crm_phones_number on private.crm_phones(workspace_id,phone);
insert into private.crm_phones(workspace_id,person_id,phone,main) select workspace_id,id,phone,true from private.crm_people where phone<>'';
create function private.keep_main_phone() returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from private.crm_phones where workspace_id=new.workspace_id and person_id=new.id and main and phone<>new.phone;
  if new.phone<>'' then
    insert into private.crm_phones(workspace_id,person_id,phone,main) values(new.workspace_id,new.id,new.phone,true)
      on conflict(workspace_id,person_id,phone) do update set main=true;
  end if;
  return null;
end $$;
create trigger keep_main_phone after insert or update of phone on private.crm_people for each row execute function private.keep_main_phone();

-- 5. Every inquiry, every owner, and tags.
create table private.crm_lead_sources(
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  lead_id uuid not null,
  source text not null,
  campaign text,
  form text,
  page text,
  ad text,
  ad_group text,
  received_at timestamptz not null,
  added_by uuid,
  primary key(workspace_id,id),
  foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade
);
create index crm_lead_sources_lead on private.crm_lead_sources(workspace_id,lead_id,received_at);
create table private.crm_lead_owners(
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  lead_id uuid not null,
  owner_id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  assigned_by uuid,
  reason text,
  foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade
);
create unique index crm_lead_owners_now on private.crm_lead_owners(workspace_id,lead_id) where ended_at is null;
create index crm_lead_owners_lead on private.crm_lead_owners(workspace_id,lead_id,started_at);
create index crm_lead_owners_person on private.crm_lead_owners(workspace_id,owner_id);
create table private.tags(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check(name=btrim(name) and length(name) between 1 and 50 and name !~ '[,[:cntrl:]]'),
  primary key(workspace_id,id)
);
create unique index tags_name on private.tags(workspace_id,lower(name));
create table private.crm_lead_tags(
  workspace_id uuid not null,
  lead_id uuid not null,
  tag_id uuid not null,
  added_by uuid default auth.uid(),
  added_at timestamptz not null default now(),
  primary key(workspace_id,lead_id,tag_id),
  foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade,
  foreign key(workspace_id,tag_id) references private.tags(workspace_id,id) on delete cascade
);
create index crm_lead_tags_tag on private.crm_lead_tags(workspace_id,tag_id);
alter table private.crm_phones enable row level security;
alter table private.crm_lead_sources enable row level security;
alter table private.crm_lead_owners enable row level security;
alter table private.tags enable row level security;
alter table private.crm_lead_tags enable row level security;

-- What is already known: one source for each recorded inquiry, or the lead's own source when none was recorded.
insert into private.crm_lead_sources(workspace_id,lead_id,source,campaign,form,page,ad,received_at,added_by)
  select l.workspace_id,l.id,coalesce(nullif(btrim(a.event->>'source'),''),l.source),coalesce(a.event->>'campaign',r.attribution->>'campaign'),
    coalesce(a.event->>'form',r.attribution->>'form'),a.event->>'landingPage',coalesce(a.event->>'ad',r.attribution->>'ad'),
    coalesce(a.occurred_at,l.received_at),nullif(a.author_id,l.workspace_id)
  from public.crm_lead_records l
  left join private.crm_activity_log a on a.workspace_id=l.workspace_id and a.lead_id=l.id and a.kind in ('create','import','intake','linked inquiry')
  left join private.crm_routes r on r.workspace_id=l.workspace_id and r.lead_id=l.id and a.kind is distinct from 'linked inquiry';
insert into private.crm_lead_owners(workspace_id,lead_id,owner_id,started_at,ended_at,assigned_by,reason)
  select a.workspace_id,a.lead_id,(a.event->>'owner')::uuid,a.occurred_at,
    lead(a.occurred_at) over(partition by a.workspace_id,a.lead_id order by a.occurred_at,a.id),nullif(a.author_id,a.workspace_id),coalesce(a.event->>'reason',a.kind)
  from private.crm_activity_log a
  where a.kind in ('create','assigned','transfer','assignment approved','transfer approved') and a.event->>'owner'<>'';
update private.crm_lead_owners o set ended_at=greatest(now(),o.started_at) from public.crm_lead_records l
  where l.workspace_id=o.workspace_id and l.id=o.lead_id and o.ended_at is null and l.owner_id is distinct from o.owner_id;
insert into private.crm_lead_owners(workspace_id,lead_id,owner_id,started_at)
  select l.workspace_id,l.id,l.owner_id,coalesce(max(o.ended_at),l.assigned_at,l.received_at) from public.crm_lead_records l
  left join private.crm_lead_owners o on o.workspace_id=l.workspace_id and o.lead_id=l.id
  where l.owner_id is not null group by l.workspace_id,l.id having count(*) filter(where o.id is not null and o.ended_at is null)=0;

-- From now on these follow the lead by themselves, whichever function makes the change.
create function private.follow_lead_owner() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update private.crm_lead_owners set ended_at=clock_timestamp() where workspace_id=new.workspace_id and lead_id=new.id and ended_at is null;
  if new.owner_id is not null then
    insert into private.crm_lead_owners(workspace_id,lead_id,owner_id,started_at,assigned_by)
      values(new.workspace_id,new.id,new.owner_id,clock_timestamp(),auth.uid());
  end if;
  return null;
end $$;
create trigger lead_owner_added after insert on public.crm_lead_records for each row
  when(new.owner_id is not null) execute function private.follow_lead_owner();
create trigger lead_owner_changed after update of owner_id on public.crm_lead_records for each row
  when(old.owner_id is distinct from new.owner_id) execute function private.follow_lead_owner();

create function private.follow_lead_activity() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.kind in ('create','import','intake','linked inquiry') then
    insert into private.crm_lead_sources(workspace_id,lead_id,source,campaign,form,page,ad,received_at,added_by)
      select new.workspace_id,new.lead_id,coalesce(nullif(btrim(new.event->>'source'),''),l.source),new.event->>'campaign',new.event->>'form',
        new.event->>'landingPage',new.event->>'ad',new.occurred_at,nullif(new.author_id,new.workspace_id)
      from public.crm_lead_records l where l.workspace_id=new.workspace_id and l.id=new.lead_id;
  elsif tg_op='INSERT' and new.kind in ('call','whatsapp','meeting held','attempt','connected') and new.event->>'outcome' is distinct from 'Failed' then
    update public.crm_lead_records set last_contact_at=greatest(last_contact_at,new.occurred_at) where workspace_id=new.workspace_id and id=new.lead_id;
  end if;
  -- The owner changed a moment ago in this transaction. The entry in the history says why.
  if new.event ? 'owner' then
    update private.crm_lead_owners set reason=coalesce(new.event->>'reason',reason,new.kind)
      where workspace_id=new.workspace_id and lead_id=new.lead_id and ended_at is null and started_at>=now() and owner_id::text=new.event->>'owner';
  end if;
  return null;
end $$;
create trigger follow_lead_activity after insert or update of event on private.crm_activity_log for each row
  when(new.event ? 'owner' or new.kind in ('create','import','intake','linked inquiry','call','whatsapp','meeting held','attempt','connected'))
  execute function private.follow_lead_activity();

create function private.follow_lead_tasks() returns trigger language plpgsql security definer set search_path='' as $$
declare t private.crm_tasks:=coalesce(new,old);
begin
  update public.crm_lead_records set next_due_at=(select min(due) from private.crm_tasks
    where workspace_id=t.workspace_id and lead_id=t.lead_id and state='scheduled') where workspace_id=t.workspace_id and id=t.lead_id;
  return null;
end $$;
create trigger follow_lead_tasks after insert or delete or update of due,state on private.crm_tasks for each row execute function private.follow_lead_tasks();

-- 6. Functions that wrote or compared the typed name of a team now use the team itself.
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',
  $q$update public.crm_leads set owner_id=owner_arg,team=team_arg,released=false
        where workspace_id=wid and id=lid and not pending;$q$,
  $q$update public.crm_lead_records set owner_id=owner_arg,team_id=private.team_id(wid,team_arg),released=false
        where workspace_id=wid and id=lid and not pending and deleted_at is null;$q$);
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$'form',cmd->>'form');$q$,$q$'form',cmd->>'form','ad',cmd->>'ad');$q$);
select pg_temp.patch('private.crm_open_review(uuid,uuid,text,uuid,text,uuid,boolean)',
  $q$update public.crm_leads set owner_id=null,released=false,pending=true,team=destination where workspace_id=wid and id=lead;$q$,
  $q$update public.crm_lead_records set owner_id=null,released=false,pending=true,team_id=private.team_id(wid,destination)
      where workspace_id=wid and id=lead and deleted_at is null;$q$);
select pg_temp.patch('private.crm_route(uuid,uuid,jsonb)',
  $q$update public.crm_leads set owner_id=picked,team=dest,pending=false,released=false where workspace_id=wid and id=lead;$q$,
  $q$update public.crm_lead_records set owner_id=picked,team_id=private.team_id(wid,dest),pending=false,released=false
    where workspace_id=wid and id=lead and deleted_at is null;$q$);
select pg_temp.patch('private.crm_routing_action(uuid,jsonb)',
  $q$update public.crm_leads set owner_id=target,team=dest,pending=false,released=false where workspace_id=wid and id=l.id;$q$,
  $q$update public.crm_lead_records set owner_id=target,team_id=private.team_id(wid,dest),pending=false,released=false
        where workspace_id=wid and id=l.id and deleted_at is null;$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','l.team','t.name');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','l.interest,t.name,l.received_at','l.interest,t.name team,l.received_at');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','from public.crm_lead_records l
',$q$from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','      left join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
','');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','p.name,p.phone,j.closed','p.name,p.phone,l.closed');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','p.id=j.person_id','p.id=l.person_id');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','item.team','private.team_name(wid,item.team_id)');
select pg_temp.patch('private.crm_intake(uuid,jsonb)','private.crm_people,private.crm_journeys,private.crm_details,','private.crm_people,');

-- Assignment rules accepted any typed team. A rule for a team that does not exist would now stop new leads, so it cannot be saved.
select pg_temp.patch('private.crm_save_routing(uuid,jsonb)',$q$  for r in select * from jsonb_array_elements(cfg->'rules') loop$q$,
  $q$  perform private.team_id(wid,team) from (select nullif(cfg->>'fallback','') team
    union select x->>'team' from jsonb_array_elements(cfg->'rules') x) used where team is not null;
  for r in select * from jsonb_array_elements(cfg->'rules') loop$q$);

-- The same two rules as before, written so that PostgreSQL can fold them into a query. They ran once for every lead of the workspace;
-- now a sales person's list can start from the leads they own.
create or replace function private.crm_visible(viewer jsonb,actor uuid,owner_id uuid,team text) returns boolean language sql immutable
  return coalesce(case viewer->>'scope'
    when 'workspace' then true
    when 'team' then viewer->'teams' ? team
    when 'assigned' then actor=owner_id
    else false end,false);
create or replace function private.crm_can_recycle(v jsonb,actor uuid,owner_id uuid,team text) returns boolean language sql immutable
  return coalesce((v->>'recycle')::boolean or (
    v->'permissions' ? 'delete' and private.crm_visible(v,actor,owner_id,team)
    and (actor=owner_id or v->'permissions' ? 'edit_team')),false);

-- The list and the report read every lead of the workspace. They now read the one row directly instead of joining its old parts.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$    select l.id,l.received_at,l.team,l.source,l.interest,l.owner_id,l.pending
    from public.crm_leads l where l.workspace_id=wid and (every or private.crm_visible(v,actor,l.owner_id,l.team))$q$,
  $q$    select l.id,l.received_at,t.name team,l.source,l.interest,l.owner_id,l.pending,case when l.pipeline is not null then l.id end lead_id,
      l.person_id,l.pipeline,l.stage,l.closed,l.review,l.assigned_at,l.attempt,l.connected,l.qualified_at,l.handoff_at,l.whatsapp_pending_at,l.deal,l.historical
    from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
    where l.workspace_id=wid and l.deleted_at is null and (every or private.crm_visible(v,actor,l.owner_id,t.name))$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$    select l.*,j.pipeline,j.stage,$q$,
  $q$    select l.id,l.received_at,l.team,l.source,l.interest,l.owner_id,l.pending,j.pipeline,j.stage,$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$from visible l left join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id$q$,
  $q$from visible l cross join lateral (select l.lead_id,l.person_id,l.pipeline,l.stage,l.closed,l.review,l.assigned_at,l.attempt,l.connected,
      l.qualified_at,l.handoff_at,l.whatsapp_pending_at,l.deal,l.historical) j$q$);
-- Each of these helper lists is used once, so storing it first only costs time. The filtered list was stored twice.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','with todos as materialized (','with todos as (');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','), history as materialized (','), history as (');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','), tasks as materialized (','), tasks as (');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','), shown as materialized (','), shown as not materialized (');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','), visible as materialized (','), visible as not materialized (');
-- Only the rows of one page need an order, so take the page first and number it after.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$    (select id,row_number() over(order by
        case f_sort when 'value' then (deal->>'value')::numeric end,case f_sort when '-value' then (deal->>'value')::numeric end desc nulls last,
        case f_sort when 'expected' then (deal->>'expected')::timestamptz when 'actual' then (deal->>'actual')::timestamptz end,
        case f_sort when '-expected' then (deal->>'expected')::timestamptz when '-actual' then (deal->>'actual')::timestamptz end desc nulls last,
        case f_sort when 'oldest' then received_at when 'assigned_oldest' then assigned_at end,
        case f_sort when 'assigned' then assigned_at end desc nulls last,
        case when section in ('crmToday','crmTeamToday') then not reviews end,
        case when section in ('crmToday','crmTeamToday') then not overdue end,
        case section when 'crmToday' then act_by when 'crmTeamToday' then act_by when 'crmFollowUps' then follow_due
          when 'crmMeetings' then meet_due end nulls last,received_at desc,id) n
      from shown where section not in ('crmCustomers','crmPipeline','crmCalendar')
      order by n limit page_size offset page_index*page_size)$q$,
  $q$    (select id,row_number() over() n from (select id from shown where section not in ('crmCustomers','crmPipeline','crmCalendar') order by
        case f_sort when 'value' then (deal->>'value')::numeric end,case f_sort when '-value' then (deal->>'value')::numeric end desc nulls last,
        case f_sort when 'expected' then (deal->>'expected')::timestamptz when 'actual' then (deal->>'actual')::timestamptz end,
        case f_sort when '-expected' then (deal->>'expected')::timestamptz when '-actual' then (deal->>'actual')::timestamptz end desc nulls last,
        case f_sort when 'oldest' then received_at when 'assigned_oldest' then assigned_at end,
        case f_sort when 'assigned' then assigned_at end desc nulls last,
        case when section in ('crmToday','crmTeamToday') then not reviews end,
        case when section in ('crmToday','crmTeamToday') then not overdue end,
        case section when 'crmToday' then act_by when 'crmTeamToday' then act_by when 'crmFollowUps' then follow_due
          when 'crmMeetings' then meet_due end nulls last,received_at desc,id
      limit page_size offset page_index*page_size) one_page)$q$);
-- The three option lists come from one pass over the leads.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','  ), base as (',
  $q$  ), choices as materialized (
    select team,source,interest,count(*) n from visible group by 1,2,3
  ), base as ($q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','array(select distinct team from visible order by 1)','array(select distinct team from choices order by 1)');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','array(select source from visible group by source order by count(*) desc,source limit 100)',
  'array(select source from choices group by source order by sum(n) desc,source limit 100)');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$select min(btrim(interest)) from visible where$q$,$q$select min(btrim(interest)) from choices where$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','group by lower(btrim(interest)) order by count(*) desc,1 limit 100','group by lower(btrim(interest)) order by sum(n) desc,1 limit 100');
select pg_temp.patch('private.crm_sales_projection(uuid,uuid[],boolean)',$q$    from private.crm_journeys j join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
    where j.workspace_id=wid and (v->>'scope'='none' or private.crm_visible(v,auth.uid(),l.owner_id,l.team));$q$,
  $q$    from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
    where l.workspace_id=wid and l.deleted_at is null and l.pipeline is not null
      and (v->>'scope' in ('none','workspace') or private.crm_visible(v,auth.uid(),l.owner_id,t.name));$q$);
select pg_temp.patch('private.crm_sales_projection(uuid,uuid[],boolean)',$q$        select j.pipeline,j.deal->>'currency' as currency,sum((j.deal->>'value')::numeric) as amount
        from private.crm_journeys j join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
        where j.workspace_id=wid and j.closed='won'
          and (v->>'scope'='none' or private.crm_visible(v,auth.uid(),l.owner_id,l.team))$q$,
  $q$        select l.pipeline,l.deal->>'currency' as currency,sum((l.deal->>'value')::numeric) as amount
        from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
        where l.workspace_id=wid and l.deleted_at is null and l.pipeline is not null and l.closed='won'
          and (v->>'scope' in ('none','workspace') or private.crm_visible(v,auth.uid(),l.owner_id,t.name))$q$);
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)','l.team','t.name');
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)','select l.id,l.source,t.name,j.pipeline','select l.id,l.source,t.name team,j.pipeline');
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)','from public.crm_leads l join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id',
  $q$from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
      cross join lateral (select l.person_id,l.pipeline,l.stage,l.closed,l.assigned_at,l.attempt,l.connected,l.qualified_at,l.handoff_at,l.deal) j$q$);
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$where l.workspace_id=wid and (v->>'scope'$q$,
  $q$where l.workspace_id=wid and l.deleted_at is null and l.pipeline is not null and (v->>'scope'$q$);

-- 7. A team can be renamed. The default team keeps its name, because new leads without a team go there.
select pg_temp.patch('private.crm_update(uuid,uuid,jsonb)',$q$      if exists(select from public.crm_lead_records where workspace_id=wid and team=before_data->>'name')
        or exists($q$,$q$      if exists($q$);
select pg_temp.patch('private.crm_update(uuid,uuid,jsonb)','-- People and teams below are kept by foreign keys. These','-- People, leads and teams below are kept by foreign keys. These');
select pg_temp.patch('private.crm_update(uuid,uuid,jsonb)',$q$      -- shortcut: a team can move but not be renamed, until leads hold the team itself instead of its name (phase 2).
      if role_name is not null or exists($q$,$q$      if not change ? 'parent' then select parent_id into above from private.teams where workspace_id=wid and id=target; end if;
      role_name:=coalesce(role_name,before_data->>'name');
      if (lower(before_data->>'name')='general' and role_name<>before_data->>'name') or exists($q$);
select pg_temp.patch('private.crm_update(uuid,uuid,jsonb)',$q$      update private.teams set parent_id=above where workspace_id=wid and id=target;$q$,
  $q$      update private.teams set parent_id=above,name=role_name where workspace_id=wid and id=target;
      if role_name<>before_data->>'name' then perform private.rename_team(wid,before_data->>'name',role_name); end if;$q$);
-- shortcut: these places still hold the name of a team. Phase 7 moves the rules to the team itself, phase 8 the targets.
create function private.rename_team(wid uuid,old_name text,new_name text) returns void language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  update private.crm_targets set team=new_name where workspace_id=wid and team=old_name;
  update private.crm_rotations set team=new_name where workspace_id=wid and team=old_name;
  update private.crm_assignment_reviews set destination=new_name where workspace_id=wid and destination=old_name;
  update private.crm_saved_filters set filter=filter||jsonb_build_object('team',new_name) where workspace_id=wid and filter->>'team'=old_name;
  -- The new revision refuses a form that was opened before the rename, because saving it would bring the old name back.
  update private.crm_routing_settings set config=config||jsonb_build_object('revision',gen_random_uuid(),
    'fallback',case when config->>'fallback'=old_name then new_name else config->>'fallback' end,
    'rules',(select coalesce(jsonb_agg(case when r->>'team'=old_name then r||jsonb_build_object('team',new_name) else r end order by n),'[]')
      from jsonb_array_elements(config->'rules') with ordinality x(r,n)))
    where workspace_id=wid and (config->>'fallback'=old_name or config->'rules' @> jsonb_build_array(jsonb_build_object('team',old_name)));
  perform private.crm_refresh_reviews(wid);
end $$;

-- An open connection remembers the old shape of a lead inside each function, and would fail on it. Saving the functions again clears that.
do $$
declare fn oid;
begin
  for fn in select oid from pg_proc where pronamespace in ('private'::regnamespace,'public'::regnamespace) and prokind='f'
    and prosrc ~ '\m(crm_journeys|crm_details|crm_leads|crm_lead_records)\M' loop
    execute pg_get_functiondef(fn);
  end loop;
end $$;

revoke all on private.crm_phones,private.crm_lead_sources,private.crm_lead_owners,private.tags,private.crm_lead_tags,
  private.crm_journeys,private.crm_details,private.crm_journeys_before,private.crm_details_before from public,anon,authenticated,service_role;
revoke all on function private.team_name(uuid,uuid),private.team_id(uuid,text),private.add_to_lead(),private.keep_main_phone(),
  private.follow_lead_owner(),private.follow_lead_activity(),private.follow_lead_tasks(),private.rename_team(uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.team_name(uuid,uuid) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
