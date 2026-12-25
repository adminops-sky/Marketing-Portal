-- Explicitly scoped, repeatable demo fixture. Never run as a schema migration.
do $$
declare
  w uuid:=current_setting('crm.demo_workspace')::uuid; owner_arg uuid; i int; row_arg jsonb; lid uuid;
  outcome jsonb; received timestamptz; history boolean; records jsonb:='[]'; batch_id uuid:=gen_random_uuid();
  names text[]:=array['Nour Amin','Mariam Nader','Omar Adel','Dina Samir','Hassan Farid','Salma Ali',
    'Karim Said','Mona Aziz','Yara Hany','Amr Zaki','Farah Tarek','Adam Sami'];
  interests text[]:=array['Test drive','Financing options','Trade-in quote','Family SUV','Service consultation',
    'Corporate fleet','Purchase quote','Leasing','Email only','Archived inquiry','Interest pending','Weekend appointment'];
begin
  perform pg_advisory_xact_lock(hashtextextended(w::text,42));
  select m.user_id into strict owner_arg from public.workspaces ws join public.workspace_members m on ws.id=m.workspace_id
    where ws.id=w and ws.name='Northstar Demo' and private.is_platform_admin_actor(m.user_id)
      and private.account_is_approved(m.user_id);
  if exists(select from private.crm_batches where workspace_id=w and account='Northstar Phase 04 demo') then return; end if;
  if exists(select from public.crm_leads where workspace_id=w) or private.crm_rules(w)->>'revision'<>'initial'
    or private.crm_routing_config(w)->>'revision'<>'initial' then raise exception 'Expected clean Northstar Demo'; end if;
  for i in 1..12 loop
    received:=case when i=1 then now()-interval '2 minutes' when i in (7,8,10) then now()-interval '30 days'
      when i=12 then now() else now()-interval '4 hours' end;
    history:=i in (7,8,10);
    row_arg:=jsonb_build_object('ref','demo-'||i,'name','Demo · '||names[i],'phone','+120255501'||(50+i),
      'interest',interests[i],'received',received,'note','Fictional training record. No outreach.',
      'campaign',case when i%2=0 then 'Demo spring campaign' else 'Demo website' end,
      'stage',case when i in (3,4,5,8,9) then 'working' when i in (6,7) then 'qualified' else 'new' end,
      'optOut',i=9);
    if i<>12 then row_arg:=row_arg||jsonb_build_object('owner',owner_arg); end if;
    if i in (3,4,5,6,7,8,9) then row_arg:=row_arg||jsonb_build_object('attempt',received+interval '5 minutes'); end if;
    if i in (4,5,6,7,8) then row_arg:=row_arg||jsonb_build_object('connected',received+interval '10 minutes'); end if;
    if i in (6,7) then row_arg:=row_arg||jsonb_build_object('qualified',received+interval '15 minutes'); end if;
    if i in (7,8) then row_arg:=row_arg||jsonb_build_object('closed',case when i=7 then 'won' else 'lost' end,
      'closedAt',received+interval '2 days'); end if;
    if i=7 then row_arg:=row_arg||'{"currency":"EGP","value":"85000"}'; end if;
    if i=10 then row_arg:=row_arg||jsonb_build_object('followup',now()+interval '3 days'); end if;
    outcome:=private.crm_ingest_row(w,case when history then 'Demo CRM' else 'Demo website' end,'Northstar Phase 04 demo',i<>12,row_arg);
    if outcome->>'status' is distinct from 'inserted' then raise exception 'Unexpected demo result %',outcome; end if;
    lid:=(outcome->>'id')::uuid;
    if history then records:=records||jsonb_build_array(outcome); end if;
    if i<>12 and not history then
      update private.crm_journeys set historical=false,assigned_at=received where workspace_id=w and lead_id=lid;
      update private.crm_activity set kind='Demo intake',event=event||'{"historical":false}'
        where workspace_id=w and lead_id=lid and kind='import';
    end if;
    if i in (3,4,5) then
      insert into private.crm_tasks(workspace_id,lead_id,kind,due,note,state)
        values(w,lid,case when i=3 then 'followup' else 'meeting' end,
          case i when 3 then now()+interval '2 hours' when 4 then now()+interval '1 day' else now()-interval '1 hour' end,
          case i when 3 then 'Demo callback' when 4 then 'Demo showroom visit' else 'Demo meeting feedback due' end,
          case when i=5 then 'held' else 'scheduled' end);
    end if;
  end loop;
  insert into private.crm_batches(workspace_id,id,source,account,historical,rows)
    values(w,batch_id,'Demo CRM','Northstar Phase 04 demo',true,records);
  outcome:=private.crm_ingest_row(w,'Demo social','Northstar Phase 04 demo',false,
    '{"ref":"demo-repeat","name":"Demo · Nour Amin","phone":"+12025550151","interest":"Test drive","campaign":"Demo repeat"}');
  if outcome->>'status' is distinct from 'disputed' then raise exception 'Missing duplicate example'; end if;
end $$;
