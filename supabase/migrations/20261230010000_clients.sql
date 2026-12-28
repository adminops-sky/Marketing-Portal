-- Phase 10: clients.
-- 1. A client gets its details, contact people, monthly fee, account manager and teams. It stays the record that time, tasks and Google reports use.
-- 2. Whoever is in a team of a client works for that client, next to the people assigned one by one. Nobody loses a client.
-- 3. A project, a file, a social page and an ad account can belong to a client. Old projects keep their brand text and have no client yet.
-- 4. A new lead belongs to the client of its page or campaign, and goes to that client's team. The same request for another client is another lead.
-- 5. Client health comes from rules. Each workspace can change the limits.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. The client. An ended client is an archived one, so "ended" has no column of its own.
alter table public.time_accounts
  add column paused boolean not null default false,
  add column manager_id uuid,
  add column contract_start date,
  add column contract_end date,
  add column notes text not null default '' check(length(notes)<=3000),
  add column deal_id uuid,
  add column version integer not null default 1,
  add check(contract_end>=contract_start),
  add foreign key(workspace_id,manager_id) references public.workspace_members(workspace_id,user_id) on delete set null (manager_id),
  add foreign key(workspace_id,deal_id) references private.crm_deals(workspace_id,id) on delete set null (deal_id);
-- One won deal makes one client.
create unique index time_accounts_deal on public.time_accounts(workspace_id,deal_id) where deal_id is not null;

-- The collection worker counts credits on the same row. That is no change to the client.
create function private.count_client_version() returns trigger language plpgsql set search_path='' as $$
declare quiet text[]:='{version,credits_used_current_period,quota_period_start}';
begin
  new.version:=old.version+(new.version<>old.version or to_jsonb(new)-quiet is distinct from to_jsonb(old)-quiet)::int;
  return new;
end $$;
create trigger count_client_version before update on public.time_accounts for each row execute function private.count_client_version();

create table private.client_contacts(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid not null,
  n smallint not null check(n between 1 and 20),
  name text not null check(name=btrim(name) and length(name) between 1 and 150),
  job text not null default '' check(length(job)<=100),
  email text not null default '' check(email='' or (length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  phone text not null default '' check(phone ~ '^([+]?[0-9]{6,15})?$'),
  primary key(workspace_id,client_id,n),
  foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete cascade
);
-- The fee has its own table, so no question about a client can bring it along by mistake.
create table private.client_fees(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid not null,
  amount numeric not null check(amount between 0 and 99999999999999.99),
  currency text not null check(currency ~ '^[A-Z]{3}$'),
  primary key(workspace_id,client_id),
  foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete cascade
);
-- A team that works for a client cannot be deleted, like a team with people or leads.
create table private.client_teams(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid not null,
  team_id uuid not null,
  leads boolean not null default false,
  primary key(workspace_id,client_id,team_id),
  foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete cascade,
  foreign key(workspace_id,team_id) references private.teams(workspace_id,id)
);
create index client_teams_team on private.client_teams(workspace_id,team_id);
create unique index client_teams_leads on private.client_teams(workspace_id,client_id) where leads;
create table private.client_settings(
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  health jsonb not null
);
revoke all on private.client_contacts,private.client_fees,private.client_teams,private.client_settings from public,anon,authenticated,service_role;

-- 2. Who works for a client: people assigned by hand, people in one of its teams, and whoever leads a team above.
create function private.client_people(wid uuid,person uuid default null) returns table(client_id uuid,user_id uuid)
language sql stable set search_path='' as $$
  with recursive reach(client_id,team_id,direct) as (
    select c.client_id,c.team_id,true from private.client_teams c where c.workspace_id=wid
    union select r.client_id,t.parent_id,false from reach r join private.teams t on t.workspace_id=wid and t.id=r.team_id and t.parent_id is not null
  )
  select a.account_id,a.user_id from public.time_account_assignments a where a.workspace_id=wid and (person is null or a.user_id=person)
  union select r.client_id,m.user_id from reach r
    join private.team_members x on x.workspace_id=wid and x.team_id=r.team_id and (person is null or x.user_id=person)
    join public.workspace_members m on m.workspace_id=wid and m.user_id=x.user_id
      and m.role not in ('md','viewer') and (r.direct or m.role in ('head','manager','lead'))
$$;
-- The clients the signed-in person may open. A query asks this once. A viewer opens none, as today.
create function private.my_clients() returns table(workspace_id uuid,client_id uuid)
language sql stable security definer set search_path='' as $$
  select w,a.id from private.my_workspaces('accounts') w join public.time_accounts a on a.workspace_id=w where private.can_manage_time_accounts(w)
  union select w,p.client_id from private.my_workspaces('accounts') w cross join lateral private.client_people(w,(select auth.uid())) p
    where private.workspace_role(w)<>'viewer'
$$;

create function private.opens_client(wid uuid,client uuid) returns boolean language sql stable set search_path='' as $$
  select exists(select from private.my_clients() c where c.workspace_id=wid and c.client_id=client)
$$;

alter policy time_account_read on public.time_accounts using (
  (workspace_id,id) in (select c.workspace_id,c.client_id from private.my_clients() c)
  or exists(select 1 from public.time_account_assignments m where m.workspace_id=time_accounts.workspace_id and m.account_id=time_accounts.id and m.user_id=(select auth.uid()))
  or exists(select 1 from public.time_entries e where e.workspace_id=time_accounts.workspace_id and e.account_id=time_accounts.id));
-- Google reports follow the client: who cannot open it does not read them, also not after logging time on it.
alter policy google_report_mappings_read on public.google_report_mappings using (
  private.oauth_client() is null and private.workspace_role(workspace_id) is not null
  and ((private.workspace_role(workspace_id) in ('owner','admin') and private.can_manage_workspace_feature(workspace_id,'integrations'))
    or (exists(select from public.google_report_settings s where s.workspace_id=google_report_mappings.workspace_id and s.enabled)
      and (workspace_id,client_id) in (select c.workspace_id,c.client_id from private.my_clients() c)))
  and exists(select from public.time_accounts a where a.workspace_id=google_report_mappings.workspace_id and a.id=google_report_mappings.client_id and a.archived_at is null));
-- No browser role can read these tables. The rules are the second lock.
alter table private.client_contacts enable row level security;
alter table private.client_fees enable row level security;
alter table private.client_teams enable row level security;
alter table private.client_settings enable row level security;
create policy follows_the_client on private.client_contacts for select to authenticated
  using ((workspace_id,client_id) in (select c.workspace_id,c.client_id from private.my_clients() c));
create policy follows_the_client on private.client_teams for select to authenticated
  using ((workspace_id,client_id) in (select c.workspace_id,c.client_id from private.my_clients() c));
create policy money_roles on private.client_fees for select to authenticated
  using (workspace_id in (select w from private.my_workspaces('accounts') w where private.can_manage_time_accounts(w)));
create policy client_admins on private.client_settings for select to authenticated
  using (workspace_id in (select w from private.my_workspaces('accounts') w where private.can_manage_time_accounts(w)));

-- Everything that asked for an assignment now asks who works for the client.
do $$ begin
  perform pg_temp.patch('public.time_account_options(uuid)',$q$from public.time_accounts a join public.time_account_assignments m
      on m.workspace_id=a.workspace_id and m.account_id=a.id$q$,$q$from public.time_accounts a join private.client_people(wid,auth.uid()) m on m.client_id=a.id$q$);
  perform pg_temp.patch('private.require_time_account(uuid,uuid,uuid)',$q$from public.time_accounts a join public.time_account_assignments m
      on m.workspace_id=a.workspace_id and m.account_id=a.id
      where a.workspace_id=wid and a.id=account and a.archived_at is null and m.user_id=auth.uid() for share of a,m;$q$,
    $q$from public.time_accounts a where a.workspace_id=wid and a.id=account and a.archived_at is null
      and a.id in (select client_id from private.client_people(wid,auth.uid())) for share of a;$q$);
  perform pg_temp.patch(fn,$q$or exists(
          select 1 from public.time_account_assignments x$q$,$q$or (wid,a.id) in (select c.workspace_id,c.client_id from private.my_clients() c) or exists(
          select 1 from public.time_account_assignments x$q$)
    from unnest(array['public.portal_search_entities(uuid,text,text,integer,integer)',
      'public.portal_search_page(uuid,text,text,integer,integer,text,text,uuid)']::regprocedure[]) fn;
  perform pg_temp.patch('public.owner_staff_workload(uuid,uuid[])','join public.time_account_assignments a on a.workspace_id=wid and a.user_id=r.user_id
    join public.time_accounts c on c.workspace_id=wid and c.id=a.account_id','join private.client_people(wid) a on a.user_id=r.user_id
    join public.time_accounts c on c.workspace_id=wid and c.id=a.client_id');
  perform pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','select a.account_id,a.user_id from public.time_account_assignments a join roster r on r.id=a.user_id
      where a.workspace_id=wid','select a.client_id account_id,a.user_id from private.client_people(wid) a join roster r on r.id=a.user_id');
  perform pg_temp.patch('private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)',$q$exists(
      select 1 from public.time_account_assignments a where a.workspace_id=event.workspace_id
        and a.account_id=event.resource_id and a.user_id=viewer)$q$,$q$exists(
      select 1 from private.client_people(event.workspace_id,viewer) p where p.client_id=event.resource_id)$q$);
  perform pg_temp.patch('private.notification_delivery_allowed(bigint,uuid)',$q$exists(select from public.time_account_assignments a
      where a.workspace_id=event.workspace_id and a.account_id=event.resource_id and a.user_id=actor)$q$,
    $q$exists(select from private.client_people(event.workspace_id,actor) p where p.client_id=event.resource_id)$q$);
  -- The account manager is always one of the people of the client.
  perform pg_temp.patch('public.set_time_account_assignment(uuid,uuid,uuid,boolean)',$q$  else
    delete$q$,$q$  else
    if exists(select from public.time_accounts where workspace_id=wid and id=account and manager_id=member) then
      raise check_violation using message='Choose another account manager first'; end if;
    delete$q$);
  -- The list of people says through which team someone works for the client.
  perform pg_temp.patch('public.time_account_members(uuid,uuid)',$q$'assigned',x.user_id is not null)$q$,$q$'assigned',x.user_id is not null,'team',(
      with recursive reach(id,parent_id,name,direct) as (
        select t.id,t.parent_id,t.name,true from private.client_teams c join private.teams t on t.workspace_id=wid and t.id=c.team_id where c.workspace_id=wid and c.client_id=account
        union select t.id,t.parent_id,t.name,false from reach r join private.teams t on t.workspace_id=wid and t.id=r.parent_id
      ) select min(r.name) from reach r join private.team_members b on b.workspace_id=wid and b.team_id=r.id and b.user_id=m.user_id
        where r.direct or m.role in ('head','manager','lead')))$q$);
  -- The word on the screens is "Client".
  perform pg_temp.patch('private.workspace_action_catalog()',$q$'Client accounts'$q$,$q$'Clients'$q$);
  perform pg_temp.patch('private.workspace_action_catalog()',$q$'Account groups'$q$,$q$'Client groups'$q$);
  perform pg_temp.patch('private.workspace_action_catalog()',$q$'Account assignments'$q$,$q$'Client assignments'$q$);
  perform pg_temp.patch('private.portal_notification_topic_catalog()',$q$'Client account'$q$,$q$'Client'$q$);
end $$;

-- 3. What belongs to a client. A client with projects or files is ended, not deleted, like one with tasks or time.
alter table public.projects add column client_id uuid,
  add foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id);
-- The work of a client is found through its projects.
create index tasks_project on public.tasks(workspace_id,project_id) where project_id is not null;
grant insert(client_id) on public.projects to authenticated;
alter policy project_create on public.projects with check (
  private.workspace_role(workspace_id)=any(array['owner','admin','manager'])
  and (client_id is null or exists(select 1 from public.time_accounts a where a.workspace_id=projects.workspace_id and a.id=projects.client_id and a.archived_at is null)));

-- Pages and ad accounts share one table.
alter table private.social_accounts add column client_id uuid,
  add foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete set null (client_id);

-- A file of a client follows the client, as a file of a lead follows the lead. It sends no notice, because a notice shows its name to everybody.
alter table public.workspace_assets add column client_id uuid,
  add check(num_nonnulls(lead_id,client_id)<=1),
  add foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id);
create index workspace_assets_client on public.workspace_assets(workspace_id,client_id) where client_id is not null;
alter policy read_ready_asset on public.workspace_assets using (lead_id is null and state='ready' and workspace_id in (select private.my_workspaces())
  and (client_id is null or (workspace_id,client_id) in (select c.workspace_id,c.client_id from private.my_clients() c)));
drop trigger notify_workspace_file on public.workspace_assets;
drop trigger notify_workspace_file_delete on public.workspace_assets;
create trigger notify_workspace_file after insert or update of object_name,object_revision on public.workspace_assets for each row
  when (new.lead_id is null and new.client_id is null) execute function private.capture_portal_notification('file');
create trigger notify_workspace_file_delete after delete on public.workspace_assets for each row
  when (old.lead_id is null and old.client_id is null) execute function private.capture_portal_notification('file');
do $$ declare fn regprocedure; begin
  foreach fn in array array['private.remove_workspace_asset(uuid,uuid,uuid)','private.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer)',
      'private.finish_workspace_asset_replacement(uuid,uuid,uuid,uuid,boolean)']::regprocedure[] loop
    perform pg_temp.patch(fn,$q$a.state='ready'$q$,$q$a.state='ready' and (a.client_id is null or private.opens_client(wid,a.client_id))$q$);
  end loop;
  -- An upload that never finished shows nowhere, so it must not keep a client from being deleted.
  perform pg_temp.patch('private.delete_time_account(uuid,uuid,text)','  delete from public.time_accounts',
    $q$  delete from public.workspace_assets where workspace_id=wid and client_id=account and state<>'ready';
  delete from public.time_accounts$q$);
end $$;
create function private.reserve_client_file(wid uuid,client uuid,asset_name text,asset_format text,asset_bytes integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare reserved uuid;
begin
  if private.can_edit_workspace_feature(wid,'assets') is not true
    or coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead')
    or not private.opens_client(wid,client) then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'upload') then raise sqlstate 'PT429'; end if;
  insert into public.workspace_assets(workspace_id,client_id,created_by,object_name,file_format,byte_size)
    values(wid,client,auth.uid(),asset_name,asset_format,asset_bytes) returning id into reserved;
  return reserved;
end $$;
create function public.reserve_client_file(wid uuid,client uuid,asset_name text,asset_format text,asset_bytes integer) returns uuid
language sql set search_path='' as $$ select private.reserve_client_file(wid,client,asset_name,asset_format,asset_bytes) $$;

create function private.link_client(wid uuid,kind text,record uuid,client uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if kind='project' then perform private.require_project_report_write(wid,'projects',false);
  elsif kind is distinct from 'social' then raise check_violation;
  elsif not private.social_operator(wid,auth.uid()) then raise insufficient_privilege;
  elsif not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  if client is not null then
    perform 1 from public.time_accounts where workspace_id=wid and id=client and archived_at is null for share;
    if not found then raise no_data_found; end if;
  end if;
  if kind='project' then update public.projects set client_id=client where workspace_id=wid and id=record;
  else update private.social_accounts set client_id=client where workspace_id=wid and id=record; end if;
  if not found then raise no_data_found; end if;
end $$;
create function public.link_client(wid uuid,kind text,record uuid,client uuid) returns void
language sql set search_path='' as $$ select private.link_client(wid,kind,record,client) $$;

-- The list of pages and ad accounts also says whose they are.
drop function public.social_accounts(uuid);
drop function private.social_accounts(uuid);
create function private.social_accounts(wid uuid)
returns table(id uuid,provider text,display_name text,status text,last_success_at timestamptz,capabilities text[],demo boolean,client_id uuid)
language sql stable security definer set search_path='' as $$
  select a.id,a.provider,a.display_name,a.status,a.last_success_at,a.capabilities,a.demo,a.client_id
  from private.social_accounts a where a.workspace_id=wid and private.current_account_is_approved()
    and private.oauth_client() is null and private.can_use_workspace_feature(wid,'portfolio')
  union all
  select t.id,'tiktok',t.display_name,'confirm',null,'{}'::text[],false,null
  from private.tiktok_offers t where t.workspace_id=wid and t.actor_id=auth.uid()
    and t.expires_at>now() and private.social_operator(wid,auth.uid())
  order by provider,display_name,id
$$;
create function public.social_accounts(wid uuid)
returns table(id uuid,provider text,display_name text,status text,last_success_at timestamptz,capabilities text[],demo boolean,client_id uuid)
language sql stable set search_path='' as $$ select * from private.social_accounts(wid) $$;

-- 4. Leads. Whose lead it is, the surest sign first: the client a person picked, the Meta campaign, the page, the name of a campaign.
-- Only the first sign there is counts. A name is typed by people, so it never beats a page. Two possible clients, or an ended one, is no answer.
create function private.find_lead_client(wid uuid,details jsonb,account text) returns uuid
language sql stable set search_path='' as $$
  with hit(n,client_id) as (
    select 0,nullif(details->>'client','')::uuid
    union all select case when c.meta_campaign_id=details->>'campaign' then 1 else 3 end,p.client_id
      from public.campaigns c join public.projects p on p.workspace_id=wid and p.id=c.project_id
      where c.workspace_id=wid and (c.meta_campaign_id=details->>'campaign' or lower(btrim(c.name))=lower(btrim(details->>'campaign')))
    union all select 2,s.client_id from private.social_accounts s where s.workspace_id=wid and s.external_id=account and s.provider<>'meta_ads')
  select min(a.id::text)::uuid from hit join public.time_accounts a on a.workspace_id=wid and a.id=hit.client_id and a.archived_at is null
    where hit.n=(select min(n) from hit where client_id is not null) having count(distinct a.id)=1
$$;
-- A lead keeps the client it has. The next request fills an empty one.
create function private.give_lead_client(wid uuid,lead uuid,details jsonb,account text) returns void
language sql set search_path='' as $$
  update public.crm_lead_records l set client_id=c.id from (select private.find_lead_client(wid,details,account) id) c
    where l.workspace_id=wid and l.id=lead and l.client_id is null and c.id is not null
$$;
-- The same for a lead that a person adds by hand. Only a client they may open counts, so nobody can ask for which clients a phone number has a lead.
create function private.hand_lead_client(wid uuid,cmd jsonb) returns uuid
language plpgsql stable set search_path='' as $$
declare client uuid:=private.find_lead_client(wid,cmd,null);
begin
  if private.opens_client(wid,client) then return client; end if;
  if coalesce(cmd->>'client','')<>'' then raise insufficient_privilege; end if;
  return null;
end $$;
create function private.client_lead_team(wid uuid,lead uuid) returns text
language sql stable set search_path='' as $$
  select t.name from public.crm_lead_records l join public.time_accounts a on a.workspace_id=wid and a.id=l.client_id and a.archived_at is null
    join private.client_teams c on c.workspace_id=wid and c.client_id=a.id and c.leads
    join private.teams t on t.workspace_id=wid and t.id=c.team_id where l.workspace_id=wid and l.id=lead
$$;
-- The leads of the same contact whose history comes with this lead. A lead for another client is one of them only for who can open it.
create function private.crm_history_leads(wid uuid,lead uuid,viewer jsonb,actor uuid) returns setof uuid
language sql stable set search_path='' as $$
  select o.id from public.crm_lead_records l join public.crm_lead_records o on o.workspace_id=wid and o.person_id=l.person_id
    where l.workspace_id=wid and l.id=lead and (o.client_id is null or o.client_id=l.client_id
      or private.crm_visible(viewer,actor,o.owner_id,private.team_name(wid,o.team_id)))
$$;
do $$ declare fn regprocedure; body text; begin
  -- An assignment rule comes first, then the client's team, then the default team.
  fn:='private.crm_route(uuid,uuid,jsonb)';
  perform pg_temp.patch(fn,$q$  dest:=coalesce(matches#>>'{0,team}',nullif(cfg->>'fallback',''));$q$,
    $q$  perform private.give_lead_client(wid,lead,details,details->>'account');
  dest:=coalesce(matches#>>'{0,team}',private.client_lead_team(wid,lead),nullif(cfg->>'fallback',''));$q$);
  -- An agent in several teams adds it in the client's team. The agent a contact had before gets it only from inside the team that gets it now.
  perform pg_temp.patch(fn,$q$coalesce(nullif(details->>'team',''),teams[1])$q$,
    $q$coalesce(nullif(details->>'team',''),(select t from unnest(teams) t where t=private.client_lead_team(wid,lead)),teams[1])$q$);
  perform pg_temp.patch(fn,$q$where id=preferred and agent;$q$,$q$where id=preferred and agent and (dest=any(teams) or private.client_lead_team(wid,lead) is null);$q$);
  -- Without saved assignment settings a lead added by hand stays with who adds it, unless its client has a team for new leads.
  fn:='private.crm_routed_command(uuid,uuid,jsonb)';
  perform pg_temp.patch(fn,$q$  if op='configure' then$q$,$q$  if op='create' then perform private.give_lead_client(wid,lid,cmd,null); end if;
  if op='configure' then$q$);
  perform pg_temp.patch(fn,$q$op='create' and configured then$q$,
    $q$op='create' and (configured or (concat(cmd->>'owner',cmd->>'team')='' and private.client_lead_team(wid,lid) is not null)) then$q$);
  perform pg_temp.patch('private.crm_refresh_reviews(uuid,uuid)',$q$destination=coalesce(hit#>>'{0,team}',
          nullif($q$,$q$destination=coalesce(hit#>>'{0,team}',private.client_lead_team(wid,pending.lead_id),
          nullif($q$);
  fn:='private.crm_capture_submission(private.crm_submissions,jsonb,uuid)';
  perform pg_temp.patch(fn,'jsonb_build_object(''forceReview'',','jsonb_build_object(''account'',e.account,''forceReview'',');
  perform pg_temp.patch(fn,$q$        result:='updated';$q$,$q$        perform private.give_lead_client(e.workspace_id,lid,item,e.account);
        result:='updated';$q$);

  -- An open lead of another client is another request, whatever the interest says.
  fn:='private.crm_find_match(uuid,text,text,text,timestamptz,uuid)'; body:=pg_get_functiondef(fn);
  drop function private.crm_find_match(uuid,text,text,text,timestamptz,uuid);
  execute replace(body,'known uuid DEFAULT NULL::uuid, OUT','known uuid DEFAULT NULL::uuid, client uuid DEFAULT NULL::uuid, OUT');
  perform pg_temp.patch('private.crm_find_match(uuid,text,text,text,timestamptz,uuid,uuid)','l.closed is null and not l.historical active',
    'l.closed is null and not l.historical and (client is null or l.client_id is null or l.client_id=client) active');
  fn:='private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)';
  perform pg_temp.patch(fn,'name_arg,interest_arg,received);','name_arg,interest_arg,received,null,private.find_lead_client(wid,item,acct));');
  perform pg_temp.patch(fn,'lid:=target;','lid:=target; perform private.give_lead_client(wid,lid,item,acct);');
  perform pg_temp.patch(fn,$q$jsonb_build_object('owner',owner_arg,$q$,$q$jsonb_build_object('client',item->>'client','owner',owner_arg,$q$);
  -- The client is checked before the contact is looked up, and it goes along when the lead waits for a decision.
  fn:='private.crm_intake_command(uuid,uuid,jsonb)';
  perform pg_temp.patch(fn,'seen boolean;','seen boolean; client_arg uuid;');
  perform pg_temp.patch(fn,$q$  person_arg:=nullif(cmd->>'person','')::uuid;$q$,$q$  client_arg:=private.hand_lead_client(wid,cmd);
  person_arg:=nullif(cmd->>'person','')::uuid;$q$);
  perform pg_temp.patch(fn,'now(),person_arg);','now(),person_arg,client_arg);');
  perform pg_temp.patch(fn,$q$jsonb_build_object('ref',token,$q$,$q$jsonb_build_object('ref',token,'client',client_arg,$q$);
  perform pg_temp.patch('private.crm_waiting_matches(uuid,jsonb)',$q$-'number'||jsonb_build_object($q$,
    $q$-'number'||jsonb_build_object('client',(select a.name from public.time_accounts a where a.workspace_id=wid and a.id=private.find_lead_client(wid,r.input,r.account)),$q$);

  -- A person can set the client of a lead, on New lead and under Details: from one client they may open to another.
  perform pg_temp.patch('private.crm_save_profile(private.crm_change,jsonb)',$q$  w.filled:=coalesce(cmd->'values','{}');$q$,$q$  w.filled:=coalesce(cmd->'values','{}');
  if cmd ? 'client' and nullif(cmd->>'client','')::uuid is distinct from (w.lead).client_id then
    if (w.lead).client_id is not null and not private.opens_client(w.wid,(w.lead).client_id) then raise insufficient_privilege; end if;
    update public.crm_lead_records set client_id=private.hand_lead_client(w.wid,jsonb_build_object('client',cmd->>'client')) where workspace_id=w.wid and id=(w.lead).id;
    w.event:=w.event||jsonb_build_object('client',coalesce((select name from public.time_accounts where workspace_id=w.wid and id=nullif(cmd->>'client','')::uuid),''));
  end if;$q$);
  perform pg_temp.patch('private.crm_record_more(uuid,uuid)',$q$jsonb_build_object('version',l.version,$q$,
    $q$jsonb_build_object('version',l.version,'client',(select jsonb_build_object('id',a.id,'name',a.name) from public.time_accounts a where a.workspace_id=wid and a.id=l.client_id),$q$);
  fn:='private.crm_project_record(uuid,uuid,uuid,text,jsonb,jsonb)';
  perform pg_temp.patch(fn,'h.person_id=person.id and','a.lead_id in (select private.crm_history_leads(wid,lead,v,actor)) and');
  perform pg_temp.patch('private.crm_base_projection(uuid,uuid,uuid,text,jsonb,jsonb)','select d.lead_id from private.crm_details d where d.workspace_id=wid and d.customer_id=details.customer_id',
    'select private.crm_history_leads(wid,lead,viewer,actor)');
  perform pg_temp.patch(fn,$q$'closed_by',d.closed_by)$q$,
    $q$'closed_by',d.closed_by,'client',(select a.id from public.time_accounts a where a.workspace_id=wid and a.deal_id=d.id))$q$);

  -- The numbers on the client page open the leads list with the same count.
  perform pg_temp.patch('private.crm_filter_valid(jsonb)',$q$'as','deal']$q$,$q$'as','deal','client']$q$);
  fn:='private.crm_find(uuid,text,jsonb,integer)';
  perform pg_temp.patch(fn,$q$f_deal text:=filter->>'deal';$q$,$q$f_deal text:=filter->>'deal'; f_client text:=nullif(btrim(filter->>'client'),'');$q$);
  perform pg_temp.patch(fn,$q$or f_previous !~$q$,$q$or f_client !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or f_previous !~$q$);
  perform pg_temp.patch(fn,$q$    where l.workspace_id=wid and ((not gone$q$,$q$    where l.workspace_id=wid and (f_client is null or l.client_id=f_client::uuid) and ((not gone$q$);
end $$;

-- 5. Client health. The limits a workspace has not changed keep their starting value.
create function private.client_limits(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select '{"lateDays":3,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14}'::jsonb
    ||coalesce((select health from private.client_settings where workspace_id=wid),'{}')
$$;
-- The rules that match, the serious ones first: overdue, contract and leads mean "at risk", late and quiet mean "watch". None means "good".
-- A client that is paused, ended or internal has no health, so it has no row.
create function private.client_health(wid uuid,only_client uuid default null) returns table(client_id uuid,rules jsonb)
language sql stable set search_path='' as $$
  select a.id,to_jsonb(array_remove(array[
    case when work.due<day-(lim->>'lateDays')::int then jsonb_build_object('rule','overdue','at',work.due) end,
    case when a.contract_end<=day+(lim->>'contractDays')::int then jsonb_build_object('rule','contract','at',a.contract_end) end,
    case when leads.earlier>=(lim->>'leadsMin')::int and leads.recent*100<=leads.earlier*(100-(lim->>'leadsDrop')::int) then '{"rule":"leads"}'::jsonb end,
    case when work.due<day and work.due>=day-(lim->>'lateDays')::int then jsonb_build_object('rule','late','at',work.due) end,
    case when greatest(work.finished,a.created_at)<now()-(lim->>'quietDays')::int*interval '1 day'
      then jsonb_build_object('rule','quiet','at',greatest(work.finished,a.created_at)) end],null))
  from public.time_accounts a
    cross join (select private.client_limits(wid) lim,(now() at time zone 'Africa/Cairo')::date as day offset 0) x
    cross join lateral (
      select min(t.due_on) filter(where t.status not in ('approved','done','cancelled')) due,max(f.completed_at) finished from (
        select id,status,due_on from public.tasks where workspace_id=wid and client_account_id=a.id
        union all select t.id,t.status,t.due_on from public.projects p join public.tasks t on t.workspace_id=wid and t.project_id=p.id
          where p.workspace_id=wid and p.client_id=a.id) t
      left join private.task_first_completions f on f.task_id=t.id) work
    cross join lateral (
      select count(*) filter(where received_at>now()-interval '30 days') recent,count(*) filter(where received_at<=now()-interval '30 days') earlier
      from public.crm_lead_records where workspace_id=wid and client_id=a.id and deleted_at is null and not historical and received_at>now()-interval '60 days') leads
  where a.workspace_id=wid and (only_client is null or a.id=only_client) and a.archived_at is null and not a.paused and a.account_group<>'int'
$$;

-- One row for each client the person may open. People and hours are for who manages all clients, as today.
create function private.client_rows(wid uuid,only_client uuid default null) returns setof jsonb
language sql stable security definer set search_path='' as $$
  with me as materialized (select private.can_manage_time_accounts(wid) every,private.can_edit_workspace_feature(wid,'accounts') edits
  ), crew as materialized (
    select p.client_id,count(*) n from private.client_people(wid) p join public.workspace_members m on m.workspace_id=wid and m.user_id=p.user_id
      and m.role not in ('md','viewer') where (select every from me) group by 1)
  select jsonb_build_object('id',a.id,'name',a.name,'group',a.account_group,'groupName',g.name,
      'status',case when a.archived_at is not null then 'ended' when a.paused then 'paused' else 'active' end,
      'manager',(select jsonb_build_object('id',m.user_id,'name',m.display_name) from public.workspace_members m where m.workspace_id=wid and m.user_id=a.manager_id),
      'teams',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'leads',c.leads) order by lower(t.name)),'[]')
        from private.client_teams c join private.teams t on t.workspace_id=wid and t.id=c.team_id where c.workspace_id=wid and c.client_id=a.id),
      'contractEnd',a.contract_end,'health',h.rules,
      'canEdit',me.edits and (me.every or a.manager_id is not distinct from auth.uid()),'canManage',me.edits and me.every)
    ||case when me.every then jsonb_build_object('people',coalesce(crew.n,0),
      'seconds',(select coalesce(sum(e.elapsed_seconds),0) from public.time_entries e where e.workspace_id=wid and e.account_id=a.id
        and e.user_id in (select private.workspace_reporting_members(wid))
        and e.state='stopped' and e.started_at>=((now() at time zone 'Africa/Cairo')::date-29)::timestamp at time zone 'Africa/Cairo')) else '{}' end
  from me join public.time_accounts a on a.workspace_id=wid and (only_client is null or a.id=only_client)
      and a.id in (select c.client_id from private.my_clients() c where c.workspace_id=wid)
    join public.time_account_groups g on g.workspace_id=wid and g.code=a.account_group
    left join private.client_health(wid,only_client) h on h.client_id=a.id left join crew on crew.client_id=a.id
$$;

create function private.client_list(wid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if private.can_use_workspace_feature(wid,'accounts') is not true then raise insufficient_privilege; end if;
  return jsonb_build_object('clients',(select coalesce(jsonb_agg(r order by lower(r->>'name')),'[]') from private.client_rows(wid) r))
    ||case when private.can_manage_time_accounts(wid) then jsonb_build_object('limits',private.client_limits(wid)) else '{}' end;
end $$;
create function public.client_list(wid uuid) returns jsonb language sql stable set search_path='' as $$ select private.client_list(wid) $$;

-- The client itself. Only here the fee leaves its table.
create function private.client_record(wid uuid,client uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select r||jsonb_build_object('version',a.version,'notes',a.notes,'contractStart',a.contract_start,
      'contacts',(select coalesce(jsonb_agg(jsonb_build_object('name',c.name,'job',c.job,'email',c.email,'phone',c.phone) order by c.n),'[]')
        from private.client_contacts c where c.workspace_id=wid and c.client_id=a.id),
      'accounts',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'provider',s.provider,'name',s.display_name) order by s.provider,s.display_name),'[]')
        from private.social_accounts s where s.workspace_id=wid and s.client_id=a.id and private.can_use_workspace_feature(wid,'portfolio')),
      -- Only leads this person can open. Nothing instead of zero for someone who sees no leads at all.
      'leads',case when v->>'scope' in ('workspace','team','assigned') then (select jsonb_build_object('all',count(*),
          'open',count(*) filter(where l.closed is null),'won',count(*) filter(where l.closed='won'))
        from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
        where l.workspace_id=wid and l.client_id=a.id and l.deleted_at is null and private.crm_visible(v,auth.uid(),l.owner_id,t.name)) end)
    ||case when private.can_manage_time_accounts(wid) then jsonb_build_object(
      'fee',(select jsonb_build_object('amount',f.amount,'currency',f.currency) from private.client_fees f where f.workspace_id=wid and f.client_id=a.id),
      'allTeams',(select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) order by lower(t.name)) from private.teams t where t.workspace_id=wid)) else '{}' end
  from private.client_rows(wid,client) r join public.time_accounts a on a.workspace_id=wid and a.id=client
    cross join (select private.crm_context(wid) v offset 0) viewer
$$;
-- The page in one call. The counts run as the person who asks, so the row rules of each list decide what is counted.
create function public.client_page(wid uuid,client uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare page jsonb:=private.client_record(wid,client); day date:=(now() at time zone 'Africa/Cairo')::date;
begin
  if page is null then raise insufficient_privilege; end if;
  return page||(with owned as materialized (
    select p.id,p.name from public.projects p where p.workspace_id=wid and p.client_id=client
  ), work as materialized (
    select null::uuid project_id,t.status,t.due_on from public.tasks t where t.workspace_id=wid and t.client_account_id=client
    union all select o.id,t.status,t.due_on from owned o join public.tasks t on t.workspace_id=wid and t.project_id=o.id
  ) select jsonb_build_object(
    'projects',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,
        'campaigns',(select count(*) from public.campaigns c where c.workspace_id=wid and c.project_id=o.id),
        'open',(select count(*) from work w where w.project_id=o.id and w.status not in ('approved','done','cancelled'))) order by lower(o.name),o.id),'[]') from owned o),
    'tasks',(select jsonb_build_object('open',count(*) filter(where status not in ('approved','done','cancelled')),
        'late',count(*) filter(where status not in ('approved','done','cancelled') and due_on<day)) from work),
    'logged',(select coalesce(sum(e.elapsed_seconds),0) from public.time_entries e where e.workspace_id=wid and e.account_id=client
        and e.state='stopped' and e.started_at>=(day-29)::timestamp at time zone 'Africa/Cairo'),
    'files',(select count(*) from public.workspace_assets f where f.workspace_id=wid and f.client_id=client),
    'google',exists(select from public.google_report_mappings g where g.workspace_id=wid and g.client_id=client)));
end $$;

-- Saves only what it names. The account manager changes the details; people, teams and money stay with Owner, Admin, MD and Super Admin.
create function private.save_client(wid uuid,client uuid,seen integer,change jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare every boolean:=private.can_manage_time_accounts(wid); cid uuid:=client; old public.time_accounts; viewer jsonb;
  boss uuid:=nullif(change->>'manager','')::uuid; won_deal uuid:=nullif(change->>'deal','')::uuid; goal text:=change->>'status';
begin
  if private.can_edit_workspace_feature(wid,'accounts') is not true then raise insufficient_privilege; end if;
  if (jsonb_typeof(change)='object' and octet_length(change::text)<=65536
    and change-array['name','group','status','manager','contractStart','contractEnd','notes','contacts','teams','fee']
      -case when client is null then 'deal' else '' end='{}'
    and (goal is null or goal in ('active','paused','ended'))
    and (not change ? 'contacts' or (jsonb_typeof(change->'contacts')='array' and jsonb_array_length(change->'contacts')<=20))
    and (not change ? 'teams' or jsonb_typeof(change->'teams')='array')
    and (not change ? 'fee' or change->'fee'='null' or (change#>>'{fee,amount}' ~ '^[0-9]{1,14}([.][0-9]{1,2})?$' and change#>>'{fee,currency}' ~ '^[A-Z]{3}$')))
    is not true then raise check_violation using message='Check the client details'; end if;

  if client is null then
    if not every then raise insufficient_privilege; end if;
    if won_deal is not null then
      viewer:=private.crm_context(wid);
      if (viewer->'permissions' ? 'contacts') is not true or not exists(select from private.crm_deals d join public.crm_lead_records l on l.workspace_id=wid and l.id=d.lead_id
        where d.workspace_id=wid and d.id=won_deal and d.stage='won' and l.deleted_at is null
          and private.crm_visible(viewer,auth.uid(),l.owner_id,private.team_name(wid,l.team_id))) then raise insufficient_privilege; end if;
      if exists(select from public.time_accounts where workspace_id=wid and deal_id=won_deal) then
        raise sqlstate 'PT409' using message='This deal already has a client'; end if;
    end if;
    cid:=public.save_time_account(wid,null,change->>'name',change->>'group',false);
  elsif not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429';
  end if;
  select * into old from public.time_accounts where workspace_id=wid and id=cid for update;
  if not found or (every or (old.manager_id=auth.uid() and private.workspace_role(wid)<>'viewer')) is not true
    or (not every and change ?| array['name','group','manager','teams','fee']) then raise insufficient_privilege; end if;
  if client is not null and old.version is distinct from seen then
    raise sqlstate 'PT409' using message='This client was changed by someone else'; end if;

  if boss is distinct from old.manager_id and boss is not null then
    if not exists(select from public.workspace_members where workspace_id=wid and user_id=boss and role not in ('md','viewer'))
      then raise check_violation using message='Choose an account manager who can work on clients'; end if;
    insert into public.time_account_assignments(workspace_id,account_id,user_id) values(wid,cid,boss) on conflict do nothing;
  end if;
  if change ? 'contacts' then
    delete from private.client_contacts where workspace_id=wid and client_id=cid;
    insert into private.client_contacts(workspace_id,client_id,n,name,job,email,phone)
      select wid,cid,n,coalesce(btrim(c->>'name'),''),coalesce(btrim(c->>'job'),''),coalesce(btrim(c->>'email'),''),coalesce(private.phone_e164(c->>'phone'),'')
      from jsonb_array_elements(change->'contacts') with ordinality x(c,n);
  end if;
  if change ? 'teams' then
    -- A team brings all its people, so who may not assign people may not choose teams either.
    if private.member_action_blocked(wid,auth.uid(),'time_account_assignments.insert') or private.member_action_blocked(wid,auth.uid(),'time_account_assignments.delete')
      then raise insufficient_privilege using message='This action is blocked for this member'; end if;
    if (select count(*) from jsonb_array_elements(change->'teams') t where t->>'leads'='true')>1
      then raise check_violation using message='Only one team can get the new leads'; end if;
    delete from private.client_teams where workspace_id=wid and client_id=cid;
    insert into private.client_teams(workspace_id,client_id,team_id,leads)
      select wid,cid,(t->>'id')::uuid,t->>'leads'='true' from jsonb_array_elements(change->'teams') t;
  end if;
  if change->'fee'='null' then delete from private.client_fees where workspace_id=wid and client_id=cid;
  elsif change ? 'fee' then
    insert into private.client_fees values(wid,cid,(change#>>'{fee,amount}')::numeric,change#>>'{fee,currency}')
      on conflict(workspace_id,client_id) do update set amount=excluded.amount,currency=excluded.currency;
  end if;

  update public.time_accounts a set version=a.version+1,deal_id=coalesce(won_deal,a.deal_id),
    paused=case when goal is null then a.paused else goal='paused' end,
    manager_id=case when change ? 'manager' then boss else a.manager_id end,
    contract_start=case when change ? 'contractStart' then nullif(change->>'contractStart','')::date else a.contract_start end,
    contract_end=case when change ? 'contractEnd' then nullif(change->>'contractEnd','')::date else a.contract_end end,
    notes=case when change ? 'notes' then coalesce(btrim(change->>'notes'),'') else a.notes end
    where a.workspace_id=wid and a.id=cid;
  -- On its own, because naming these columns tells the client's people that the client changed.
  if (goal='ended')<>(old.archived_at is not null) or change->>'name'<>old.name or change->>'group'<>old.account_group then
    update public.time_accounts a set name=btrim(coalesce(change->>'name',a.name)),account_group=coalesce(change->>'group',a.account_group),
      archived_at=case when goal is null then a.archived_at when goal='ended' then coalesce(a.archived_at,clock_timestamp()) end where a.workspace_id=wid and a.id=cid;
  end if;
  return cid;
end $$;
create function public.save_client(wid uuid,client uuid,seen integer,change jsonb) returns uuid
language sql set search_path='' as $$ select private.save_client(wid,client,seen,change) $$;

create function private.save_client_limits(wid uuid,limits jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  if (private.can_manage_time_accounts(wid) and private.can_edit_workspace_feature(wid,'accounts')
    and not private.member_action_blocked(wid,auth.uid(),'time_accounts.update')) is not true then raise insufficient_privilege; end if;
  if (jsonb_typeof(limits)='object' and limits-array['lateDays','contractDays','leadsDrop','leadsMin','quietDays']='{}'
    and (limits->>'lateDays')::int between 0 and 90 and (limits->>'contractDays')::int between 1 and 365 and (limits->>'leadsDrop')::int between 1 and 100
    and (limits->>'leadsMin')::int between 1 and 10000 and (limits->>'quietDays')::int between 1 and 365) is not true
    then raise check_violation using message='Check the client health limits'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.client_settings values(wid,limits) on conflict(workspace_id) do update set health=excluded.health;
end $$;
create function public.save_client_limits(wid uuid,limits jsonb) returns void
language sql set search_path='' as $$ select private.save_client_limits(wid,limits) $$;

-- Functions start open to everybody in Postgres, so each new one is closed first.
do $$ declare fn regprocedure; begin
  for fn in select oid from pg_proc where (pronamespace='private'::regnamespace and proname in ('count_client_version','client_people','my_clients','opens_client','reserve_client_file',
      'link_client','social_accounts','find_lead_client','give_lead_client','hand_lead_client','client_lead_team','crm_history_leads','crm_find_match','client_limits','client_health','client_rows','client_list','client_record','save_client','save_client_limits'))
    or (pronamespace='public'::regnamespace and proname in ('reserve_client_file','link_client','social_accounts','client_list','client_page','save_client','save_client_limits')) loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
  end loop;
end $$;
grant execute on function private.my_clients(),private.reserve_client_file(uuid,uuid,text,text,integer),private.link_client(uuid,text,uuid,uuid),private.social_accounts(uuid),
  private.client_list(uuid),private.client_record(uuid,uuid),private.save_client(uuid,uuid,integer,jsonb),private.save_client_limits(uuid,jsonb),
  public.reserve_client_file(uuid,uuid,text,text,integer),public.link_client(uuid,text,uuid,uuid),public.social_accounts(uuid),
  public.client_list(uuid),public.client_page(uuid,uuid),public.save_client(uuid,uuid,integer,jsonb),public.save_client_limits(uuid,jsonb) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
