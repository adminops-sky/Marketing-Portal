set local lock_timeout='4s';

-- Keep foreign keys, triggers and ownership on the same physical rows. The public
-- relation retains the original columns and writes from trusted CRM functions.
alter table public.crm_leads rename to crm_lead_records;
alter table public.crm_lead_records add column deleted_at timestamptz, add column deleted_by uuid,
  add constraint crm_delete_pair check ((deleted_at is null)=(deleted_by is null));
create index crm_deleted_recent on public.crm_lead_records(workspace_id,deleted_at desc,id) where deleted_at is not null;
create policy crm_exclude_deleted on public.crm_lead_records as restrictive for select to authenticated
  using (deleted_at is null);
create view public.crm_leads with (security_invoker=true) as
  select workspace_id,id,team,owner_id,source,interest,received_at,released,pending
  from public.crm_lead_records where deleted_at is null with local check option;
revoke all on public.crm_leads from public,anon,authenticated,service_role;
grant select on public.crm_leads to authenticated;

-- Preserve the owner-change trigger after renaming its source table.
create or replace function private.crm_automation_guard() returns trigger language plpgsql set search_path='' as $$
declare lid uuid;
begin
  if tg_table_name='crm_people' then
    for lid in select lead_id from private.crm_journeys where workspace_id=new.workspace_id and person_id=new.id loop
      perform private.crm_stop_automation(new.workspace_id,lid);
    end loop;
  elsif tg_table_name='crm_lead_records' then
    if exists(select from private.crm_automation_runs where workspace_id=new.workspace_id and lead_id=new.id
      and owner_id is distinct from new.owner_id) then
      perform private.crm_stop_automation(new.workspace_id,new.id);
    end if;
  elsif new.connected is not null or new.closed is not null or new.historical or
    (new.qualified_at is not null and exists(select from private.crm_automation_rules
      where workspace_id=new.workspace_id and config->'stopQualified'='true')) then
    perform private.crm_stop_automation(new.workspace_id,new.lead_id);
  end if;
  return new;
end $$;
-- A sibling inquiry can share the same customer. Hide deleted timeline entries
-- and historical credit even in projections that read activity directly.
alter table private.crm_activity rename to crm_activity_log;
create view private.crm_activity with (security_invoker=true) as
  select a.* from private.crm_activity_log a where exists
    (select from public.crm_leads l where l.workspace_id=a.workspace_id and l.id=a.lead_id);
revoke all on private.crm_activity from public,anon,authenticated,service_role;

create table private.crm_recycle_log (
  workspace_id uuid, lead_id uuid, actor uuid not null, action text not null check(action in ('delete','restore')),
  changed_at timestamptz not null, primary key(workspace_id,lead_id,changed_at),
  foreign key(workspace_id,lead_id) references public.crm_lead_records on delete cascade
);
alter table private.crm_recycle_log enable row level security;
revoke all on private.crm_recycle_log from public,anon,authenticated,service_role;

-- Admins may manage every inquiry. An explicitly delegated delete grant keeps
-- the same visibility and owner restrictions as the existing delete projection.
create function private.crm_can_recycle(v jsonb,actor uuid,owner_id uuid,team text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(v->>'code'='crm_admin' or (
    v->'permissions' ? 'delete' and private.crm_visible(v,actor,owner_id,team)
    and (actor=owner_id or v->'permissions' ? 'edit_team')),false)
$$;
revoke all on function private.crm_can_recycle(jsonb,uuid,uuid,text) from public,anon,authenticated,service_role;

create function private.crm_recycle(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid:=auth.uid(); op text:=cmd->>'kind'; v jsonb; item public.crm_lead_records;
  lid uuid; stamp timestamptz; rows_arg jsonb; query text; skip_rows int; contacts boolean;
begin
  if actor_id is null or op is null or op not in ('active','deleted','delete','restore')
    or octet_length(cmd::text)>4096 then raise insufficient_privilege;end if;
  if op in ('delete','restore') then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  end if;
  v:=private.crm_context(wid);
  if (v->>'code'='crm_admin' or v->'permissions' ? 'delete') is not true then raise insufficient_privilege;end if;
  if op in ('active','deleted') then
    contacts:=v->'permissions' ? 'contacts';
    query:=lower(trim(left(coalesce(cmd->>'term',''),120)));
    skip_rows:=least(999999,greatest(0,(cmd->>'page')::int))*25;
    select coalesce(jsonb_agg(to_jsonb(r)),'[]') into rows_arg from (
      select l.id,l.source,l.interest,l.team,l.received_at as "receivedAt",l.deleted_at as "deletedAt",
        nullif(m.display_name,'') as "deletedBy",nullif(o.display_name,'') as owner,
        p.name,p.phone,j.closed
      from public.crm_lead_records l
      left join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
      left join private.crm_people p on contacts and p.workspace_id=wid and p.id=j.person_id
      left join public.workspace_members m on m.workspace_id=wid and m.user_id=l.deleted_by
      left join public.workspace_members o on o.workspace_id=wid and o.user_id=l.owner_id
      where l.workspace_id=wid and (l.deleted_at is not null)=(op='deleted')
        and private.crm_can_recycle(v,actor_id,l.owner_id,l.team)
        and (query='' or strpos(lower(concat_ws(' ',l.id,l.source,l.interest,l.team,p.name,p.phone)),query)>0)
      order by coalesce(l.deleted_at,l.received_at) desc,l.id limit 26 offset skip_rows
    ) r;
    return jsonb_build_object('rows',rows_arg-25,'more',jsonb_array_length(rows_arg)>25);
  end if;
  lid:=(cmd->>'id')::uuid;
  select * into item from public.crm_lead_records where workspace_id=wid and id=lid for update;
  if not found or not private.crm_can_recycle(v,actor_id,item.owner_id,item.team) then raise insufficient_privilege;end if;
  if (op='delete' and item.deleted_at is not null) or (op='restore' and
    (item.deleted_at is null or item.deleted_at is distinct from (cmd->>'deletedAt')::timestamptz))
    then raise sqlstate 'PT409';end if;
  stamp:=clock_timestamp();
  update public.crm_lead_records set deleted_at=case when op='delete' then stamp end,
    deleted_by=case when op='delete' then actor_id end where workspace_id=wid and id=lid;
  insert into private.crm_recycle_log values(wid,lid,actor_id,op,stamp);
  return jsonb_build_object('id',lid);
end $$;
create function public.crm_recycle(wid uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.crm_recycle(wid,cmd)$$;
revoke all on function public.crm_recycle(uuid,jsonb),private.crm_recycle(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.crm_recycle(uuid,jsonb),private.crm_recycle(uuid,jsonb) to authenticated;

-- Reject stale import actions while the referenced lead is in Deleted leads.
alter function private.crm_intake(uuid,jsonb) rename to crm_intake_current;
revoke all on function private.crm_intake_current(uuid,jsonb) from public,anon,authenticated,service_role;
create function private.crm_intake(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if cmd->>'kind' in ('activate','match') then
    if private.crm_context(wid)->>'administrator' is distinct from 'true' then raise insufficient_privilege;end if;
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    if exists(select from public.crm_lead_records where workspace_id=wid and deleted_at is not null
      and id=nullif(case when cmd->>'kind'='activate' then cmd->>'id' else cmd->>'lead' end,'')::uuid)
      then raise sqlstate 'PT409';end if;
  end if;
  return private.crm_intake_current(wid,cmd);
end $$;
revoke all on function private.crm_intake(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.crm_intake(uuid,jsonb) to authenticated;

-- Leave pending conversion jobs intact but do not lease them for deleted leads.
create or replace function public.claim_crm_conversion() returns jsonb language plpgsql security definer set search_path='' as $$
declare candidate record; ticket uuid:=gen_random_uuid();
begin
  select c.*,p.dataset,p.secret into candidate from private.crm_conversions c
    join private.crm_meta_pages p using(workspace_id,account)
    join private.crm_channels ch using(workspace_id,account)
    join private.crm_journeys j using(workspace_id,lead_id)
    join private.crm_people u on u.workspace_id=c.workspace_id and u.id=j.person_id
    where exists(select from public.crm_leads l where l.workspace_id=c.workspace_id and l.id=c.lead_id) and c.state='pending' and c.ready<=clock_timestamp() and c.happened>clock_timestamp()-interval '7 days'
      and c.happened<=clock_timestamp() and p.dataset is not null and c.form=any(p.forms)
      and ch.channel='fb_form' and ch.mode<>'off' and not j.historical and not u.opt_out
      and not exists(select from private.workspace_demos d where d.workspace_id=c.workspace_id)
    order by c.ready,c.id limit 1 for update of c skip locked;
  if not found then return null; end if;
  update private.crm_conversions set attempts=attempts+1,lease=ticket,ready=clock_timestamp()+interval '2 minutes'
    where id=candidate.id;
  return jsonb_build_object('id',candidate.id,'lease',ticket,'wid',candidate.workspace_id,'account',candidate.account,
    'dataset',candidate.dataset,'secret',candidate.secret,'ref',candidate.ref,'event',candidate.event,
    'time',floor(extract(epoch from candidate.happened)));
end $$;
