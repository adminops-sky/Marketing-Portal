begin;
do $$
declare
  w uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  rep uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); lid uuid; sibling uuid;
  result jsonb; remove_cmd jsonb; restore_cmd jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@fixture.test',now() from unnest(array[boss,rep,admin_id]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,admin_id);
  insert into public.organizations(id,name) values(w,'Test');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other,w,'Two');
  insert into private.teams(workspace_id,name) values(w,'West');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (w,boss,'admin'),(other,boss,'admin'),(w,rep,'member'),(w,admin_id,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (w,rep,'sales_agent','{East}'),(w,admin_id,'crm_admin','{}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  lid:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Example',
    'interest','Test drive','phone','+12025550107','team','East','owner',rep))->>'id')::uuid;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','note','id',lid,'note','Private remark'));
  sibling:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Example',
    'person',public.crm_record(w,lid,'read')->>'person','interest','Second','phone','+12025550107','team','East','owner',rep))->>'id')::uuid;
  if public.crm_record(w,sibling,'read')::text not like '%Private remark%' or sibling is null then raise exception 'Expected shared history';end if;
  remove_cmd:=jsonb_build_object('kind','delete','id',lid);
  perform set_config('request.jwt.claim.sub',rep::text,true);
  begin perform public.crm_recycle(w,remove_cmd);raise exception 'Agent deleted';exception when insufficient_privilege then null;end;
  begin perform public.crm_recycle(w,'{"kind":"deleted"}');raise exception 'Agent saw deleted';exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  result:=public.crm_recycle(w,'{"kind":"active","term":"drive"}');
  if result#>>'{rows,0,id}' is distinct from lid::text or result::text like '%12025550107%' or result::text like '%Example%' then raise exception 'Unmasked CRM admin %',result;end if;
  perform public.crm_recycle(w,remove_cmd);
  result:=public.crm_recycle(w,'{"kind":"deleted"}');
  if result#>>'{rows,0,id}' is distinct from lid::text or result::text like '%12025550107%' then raise exception 'CRM admin recycle';end if;
  restore_cmd:=jsonb_build_object('kind','restore','id',lid,'deletedAt',result#>>'{rows,0,deletedAt}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  begin perform public.crm_recycle(w,restore_cmd);raise exception 'Agent restored';exception when insufficient_privilege then null;end;
  if public.crm_record(w,sibling,'read')::text like '%Private remark%' then raise exception 'Archived activity leaked';end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  if public.crm_record(w,lid,'read') is not null or exists(select from public.crm_leads where id=lid) or exists(select from public.crm_lead_records where id=lid)
    or public.crm_reports(w)#>>'{totals,inquiries}' is distinct from '1'
    or jsonb_array_length(public.crm_desk(w)->'leads')<>1 then raise exception 'Deleted lead still visible';end if;
  if public.crm_recycle(w,'{"kind":"deleted","term":"example"}')#>'{rows,0}' @> '{"phone":null,"hidden":"+120••••••07"}' is not true
    or public.crm_recycle(other,'{"kind":"deleted"}')->'rows' is distinct from '[]'::jsonb then raise exception 'Workspace or contact';end if;
  begin perform public.crm_recycle(other,restore_cmd);raise exception 'Foreign restore';exception when insufficient_privilege then null;end;
  perform public.crm_recycle(w,restore_cmd);
  if public.crm_record(w,lid,'read')::text not like '%Private remark%' or public.crm_reports(w)#>>'{totals,inquiries}' is distinct from '2'
    then raise exception 'Restore lost data';end if;
  perform public.crm_recycle(w,remove_cmd);
  begin perform public.crm_recycle(w,restore_cmd);raise exception 'Stale restore';exception when sqlstate 'PT409' then null;end;
  reset role;
  -- Delegation is constrained to the owner's visible rows and can be revoked.
  insert into private.crm_roles(workspace_id,name,scope,permissions)
    values(w,'My recoveries','assigned','{delete}');
  update public.crm_workspace_access set role_code='custom',
    custom_role_id=(select id from private.crm_roles where workspace_id=w and name='My recoveries')
    where workspace_id=w and user_id=rep;
  insert into public.crm_leads(workspace_id,team,owner_id,source,interest) values(w,'West',boss,'Referral','Restricted') returning id into sibling;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  set local role authenticated;
  result:=public.crm_recycle(w,'{"kind":"deleted"}');
  if result#>>'{rows,0,id}' is distinct from lid::text or result::text like '%12025550107%' then raise exception 'Scoped deletion';end if;
  begin perform public.crm_recycle(w,jsonb_build_object('kind','delete','id',sibling));
    raise exception 'Foreign owner';exception when insufficient_privilege then null;end;
  reset role;
  update private.crm_roles set permissions='{}' where workspace_id=w and name='My recoveries';
  set local role authenticated;
  begin perform public.crm_recycle(w,'{"kind":"deleted"}');
    raise exception 'Revocation';exception when insufficient_privilege then null;end;
  reset role;
  if (select count(*) from private.crm_recycle_log where workspace_id=w and lead_id=lid)<>3 then raise exception 'Audit log';end if;
end $$;
rollback;
