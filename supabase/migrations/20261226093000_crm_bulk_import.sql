set local lock_timeout='4s';

create index crm_people_name on private.crm_people(workspace_id,lower(name));

-- A large file arrives as many 100-row batches that share one run.
create function private.crm_batch_counts(rows jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(jsonb_object_agg(status,n),'{}') from (
    select x->>'status' status,count(*) n from jsonb_array_elements(rows) x where x ? 'status' group by 1) s
$$;
revoke all on function private.crm_batch_counts(jsonb) from public,anon,authenticated,service_role;
alter table private.crm_batches add run uuid,
  add counts jsonb generated always as (private.crm_batch_counts(rows)) stored;
create index crm_batch_run on private.crm_batches(workspace_id,run) where run is not null;

create or replace function private.crm_intake(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; run_arg uuid:=(cmd->>'run')::uuid;
begin
  if cmd->>'kind' in ('activate','match') then
    if private.crm_context(wid)->>'administrator' is distinct from 'true' then raise insufficient_privilege;end if;
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    if exists(select from public.crm_lead_records where workspace_id=wid and deleted_at is not null
      and id=nullif(case when cmd->>'kind'='activate' then cmd->>'id' else cmd->>'lead' end,'')::uuid)
      then raise sqlstate 'PT409';end if;
  end if;
  if cmd->>'kind'='data' and cmd->>'page' in ('crmImports','crmBatches') then
    result:=private.crm_intake_current(wid,cmd||'{"page":"crmImports"}');
    return result||jsonb_build_object('batches',coalesce((
      select jsonb_agg(jsonb_build_object('id',r.id,'source',b.source,'account',b.account,'historical',b.historical,
        'created_at',r.started,'counts',c.counts,'rows',coalesce(rows.items,'[]')) order by r.latest desc)
      from (select coalesce(run,id) id,min(created_at) started,max(created_at) latest,bool_or(run is not null) bulk
          from private.crm_batches where workspace_id=wid group by 1
          order by 3 desc limit case when cmd->>'page'='crmImports' then 1 else 30 end) r
      cross join lateral (select source,account,historical from private.crm_batches
        where workspace_id=wid and (id=r.id or run=r.id) limit 1) b
      cross join lateral (select jsonb_object_agg(key,total) counts from (
        select key,sum(value::int) total from private.crm_batches x,jsonb_each_text(x.counts)
          where workspace_id=wid and (id=r.id or run=r.id) group by key) t) c
      cross join lateral (select jsonb_agg(item order by created_at,n) items from (
        select x.created_at,e.n,e.item from private.crm_batches x,jsonb_array_elements(x.rows) with ordinality e(item,n)
          where workspace_id=wid and (id=r.id or run=r.id)
            and (not r.bulk or (x.counts ?| array['invalid','disputed'] and e.item->>'status' in ('invalid','disputed')))
          order by 1,2 limit 200) shown) rows),'[]'));
  end if;
  result:=private.crm_intake_current(wid,cmd);
  if cmd->>'kind'='data' and cmd->>'page'='crmDuplicates' then
    return result||jsonb_build_object('staff',private.crm_routing_data(wid)->'staff');
  end if;
  -- A returning contact can go to another agent in the same step. Transfer rules still apply.
  if cmd->>'kind'='match' and cmd->>'decision'='link' and coalesce(cmd->>'owner','')<>'' then
    perform private.crm_command(wid,gen_random_uuid(),jsonb_build_object('kind','transfer','id',result->>'id',
      'owner',cmd->>'owner','team',cmd->>'team','reason','Returning contact'));
  end if;
  if cmd->>'kind'='import' and run_arg is not null then
    update private.crm_batches set run=run_arg where workspace_id=wid and id=(cmd->>'batch')::uuid and run is null;
    -- Tables can grow a hundredfold during one run. Keep query plans current without waiting for autovacuum.
    if cmd->>'more' is distinct from 'true' or (select count(*) in (2,10) or count(*)%50=0 from private.crm_batches
      where workspace_id=wid and run=run_arg) then
      analyze public.crm_lead_records,private.crm_people,private.crm_journeys,private.crm_details,private.crm_receipts,private.crm_activity_log;
    end if;
  end if;
  return result;
end $$;

-- Without fresh table statistics, one joined lookup could rescan every contact for each imported row.
-- Find the matching people through their own indexes first.
do $patch$
declare body text:=pg_get_functiondef('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)'::regprocedure);
  before_text text:=$q$      from private.crm_people p join private.crm_journeys j on j.workspace_id=p.workspace_id and j.person_id=p.id
        join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
      where p.workspace_id=wid and (p.phone=phone_arg or ((policy->>'names')::boolean and lower(p.name)=lower(name_arg)));$q$;
  after_text text:=$q$      from (select p.id from private.crm_people p where p.workspace_id=wid and p.phone=phone_arg
          union select p.id from private.crm_people p where (policy->>'names')::boolean
            and p.workspace_id=wid and lower(p.name)=lower(name_arg) offset 0) p
        cross join lateral (select x.lead_id,x.closed from private.crm_journeys x
          where x.workspace_id=wid and x.person_id=p.id offset 0) j
        cross join lateral (select x.id,x.received_at,x.interest from public.crm_lead_records x
          where x.workspace_id=wid and x.id=j.lead_id and x.deleted_at is null offset 0) l;$q$;
begin
  if strpos(body,before_text)=0 then raise exception 'Duplicate lookup changed'; end if;
  execute replace(body,before_text,after_text);
end $patch$;
