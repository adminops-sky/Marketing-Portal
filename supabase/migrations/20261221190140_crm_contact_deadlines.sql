set local lock_timeout='4s';

alter table private.crm_journeys add column deadline_checked boolean not null default false;
alter table private.crm_routing_settings add constraint crm_attempt_policy check (
  coalesce(config->>'missedAttempt','remind') in ('remind','review','automatic')
);
-- Only visible leads receive due times. Keep the exact same calendar as staff reminders.
alter function private.crm_project(uuid,uuid,uuid,text) rename to crm_project_record;
create function private.crm_project(wid uuid,actor uuid,lead uuid,purpose text) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  data jsonb:=private.crm_project_record(wid,actor,lead,purpose);
  stamp timestamptz; cfg jsonb; rules jsonb;
begin
  if data is null or data->>'assigned_at' is null or data->>'historical'='true' or data->>'closed' is not null
    or (data->>'attempt' is not null and data->>'connected' is not null) then return data; end if;
  stamp:=(data->>'assigned_at')::timestamptz;
  cfg:=private.crm_routing_config(wid);
  rules:=private.crm_rules(wid);
  return data||jsonb_strip_nulls(jsonb_build_object(
    'attempt_due',case when data->>'attempt' is null then private.crm_review_due(stamp,cfg||jsonb_build_object('minutes',rules->'attemptMinutes')) end,
    'contact_due',case when data->>'connected' is null then private.crm_review_due(stamp,cfg||jsonb_build_object('minutes',rules->'contactMinutes')) end));
end $$;

-- A late send or call cancels only an attempt-based review, never a rule conflict.
create function private.crm_clear_deadline() returns trigger language plpgsql set search_path='' as $$
begin
  delete from private.crm_assignment_reviews where workspace_id=new.workspace_id and lead_id=new.lead_id
    and reason='First attempt overdue';
  if found then
    update public.crm_leads set pending=false where workspace_id=new.workspace_id and id=new.lead_id;
  end if;
  return new;
end $$;
create trigger crm_clear_attempt after update of attempt on private.crm_journeys
  for each row when (old.attempt is null and new.attempt is not null) execute function private.crm_clear_deadline();

-- Opt-in only. One intervention per inquiry. Never override a pending routing decision.
create function public.process_crm_deadlines() returns integer language plpgsql security definer set search_path='' as $$
declare
  wid uuid; cfg jsonb; item record; target uuid; n integer:=0; stamp timestamptz:=clock_timestamp();
begin
  for wid in select workspace_id from private.crm_routing_settings
    where config->>'missedAttempt' in ('automatic','review') order by workspace_id
  loop
    if not pg_try_advisory_xact_lock(hashtextextended(wid::text,42)) then continue; end if;
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
    cfg:=private.crm_routing_config(wid);
    if coalesce(cfg->>'missedAttempt','remind') not in ('automatic','review') then continue; end if;
    cfg:=cfg||jsonb_build_object('minutes',private.crm_rules(wid)->'attemptMinutes');
    for item in select l.id,l.team,l.owner_id,j.whatsapp_pending_at,r.attribution
      from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
      left join private.crm_routes r on r.workspace_id=l.workspace_id and r.lead_id=l.id
      where l.workspace_id=wid and l.owner_id is not null and not l.pending and not l.released
        and not j.deadline_checked and not j.historical and j.closed is null and j.attempt is null and j.connected is null
        and j.assigned_at is not null and private.crm_review_due(j.assigned_at,cfg)<=stamp
        and not exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=l.id)
      order by j.assigned_at limit 50 for update of l,j skip locked
    loop
      target:=null;
      if cfg->>'missedAttempt'='automatic' and item.whatsapp_pending_at is null then
        select id into target from private.crm_agents(wid)
          where agent and id<>item.owner_id and item.team=any(teams) order by workload,id limit 1;
      end if;
      insert into private.crm_routes(workspace_id,lead_id,matches)
        values(wid,item.id,private.crm_match_rules(wid,item.id,coalesce(item.attribution,'{}')))
        on conflict(workspace_id,lead_id) do update set matches=excluded.matches;
      if target is null then
        perform private.crm_open_review(wid,item.id,'First attempt overdue',item.owner_id,item.team,null,false);
      else
        update public.crm_leads set owner_id=target where workspace_id=wid and id=item.id;
        update private.crm_routes set notified_at=stamp where workspace_id=wid and lead_id=item.id;
        insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
          values(wid,item.id,wid,'transfer',jsonb_build_object('previous',item.owner_id,'owner',target,
            'reason','First attempt overdue','automated',true));
      end if;
      update private.crm_journeys set deadline_checked=true where workspace_id=wid and lead_id=item.id;
      n:=n+1;
    end loop;
  end loop;
  return n;
end $$;

revoke all on function private.crm_project(uuid,uuid,uuid,text),private.crm_clear_deadline(),
  public.process_crm_deadlines() from public,anon,authenticated,service_role;
grant execute on function public.process_crm_deadlines() to service_role;
