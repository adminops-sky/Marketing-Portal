-- Run explicitly inside a transaction with crm.demo_workspace set. No live intake.
do $$
declare
  w uuid:=current_setting('crm.demo_workspace')::uuid; owner_arg uuid;
  batch constant text:='Geely Phase 07 samples'; records jsonb:='[]';
  ages int[]:=array[13,12,11,11,9,8,7,7,7,6,5,5,5,4,3,3,2,2,2,2,1,1,0,0];
  interests text[]:=array['Test drive','Finance options','Trade-in estimate','Family SUV','Weekend visit','Fleet quote'];
  received timestamptz; item jsonb; result jsonb; policy jsonb; src text;
begin
  perform pg_advisory_xact_lock(hashtextextended(w::text,42));
  select m.user_id into strict owner_arg from public.workspaces ws join public.workspace_members m on ws.id=m.workspace_id
    where ws.id=w and ws.name='Geely group' and private.is_platform_admin_actor(m.user_id)
      and private.account_is_approved(m.user_id);
  if exists(select from private.crm_batches where workspace_id=w and account=batch) then return; end if;
  if private.crm_rules(w)->>'revision'<>'initial' or private.crm_routing_config(w)->>'revision'<>'initial'
    then raise exception 'Review changed workflow before adding samples'; end if;
  perform set_config('request.jwt.claim.sub',owner_arg::text,true);
  policy:=public.crm_ai(w,'{"kind":"read"}');
  if policy->>'revision'='initial' then
    perform public.crm_ai(w,jsonb_build_object('kind','save','revision','initial',
      'policy',policy->'policy'||'{"mode":"local","activity":true}'));
  end if;
  for i in 1..24 loop
    received:=now()-make_interval(days=>ages[i],mins=>i%5);
    src:=case i%3 when 0 then 'Demo · Facebook' when 1 then 'Demo · Website' else 'Demo · WhatsApp' end;
    item:=jsonb_build_object('ref','geely-sample-'||i,'name','Demo · Geely '||lpad(i::text,2,'0'),
      'phone','+120255501'||(10+i),'interest',case when i=23 then 'Interest pending' else interests[1+i%6] end,
      'received',received,'owner',owner_arg,'note','Fictional training inquiry. No outreach.',
      'campaign',case i%3 when 0 then 'Demo · Lead ads' when 1 then 'Demo · Web form' else 'Demo · Chat' end,
      'stage',case when i>20 then 'new' else 'working' end,'optOut',i=21);
    if i<=20 then item:=item||jsonb_build_object('attempt',received+interval '5 minutes'); end if;
    if i<=18 then item:=item||jsonb_build_object('connected',received+interval '15 minutes'); end if;
    if i in (1,2,4,6,7,8,10,11,14,15,17) then
      item:=item||jsonb_build_object('qualified',received+interval '1 hour');
    end if;
    if i in (1,4,7,10,14,17) then item:=item||jsonb_build_object('handoff',received+interval '3 hours'); end if;
    if i in (1,4,7,10) then item:=item||jsonb_build_object('closed','won','closedAt',received+interval '1 day',
      'currency','EGP','value',80000+i*1000);
    elsif i in (3,12) then item:=item||jsonb_build_object('closed','lost','closedAt',received+interval '5 hours'); end if;
    result:=private.crm_ingest_row(w,src,batch,true,item);
    if result->>'status' is distinct from 'inserted' then raise exception 'Sample % failed, stopping batch',i; end if;
    records:=records||jsonb_build_array(result);
    if i in (16,18,19,20) then
      insert into private.crm_tasks(workspace_id,lead_id,kind,due,note,state)
        values(w,(result->>'id')::uuid,case when i=18 then 'meeting' else 'followup' end,
          now()+make_interval(hours=>case i when 16 then -1 when 18 then 24 when 19 then 2 else 4 end),
          'Demo · practice only','scheduled');
    end if;
  end loop;
  insert into private.crm_batches(workspace_id,id,source,account,historical,rows)
    values(w,gen_random_uuid(),'Demo CRM',batch,true,records);
end $$;
