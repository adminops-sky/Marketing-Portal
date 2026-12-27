-- "Close as lost" sends a stage and a reason only. The deal itself must survive it, and survive reopening.
begin;
do $$
declare w uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); lead uuid; plain uuid; d jsonb; r jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values(rep,'rep@lost.test',now());
  update private.account_approvals set approved_at=now() where user_id=rep;
  insert into public.organizations(id,name) values(w,'Lost');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Lost');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,rep,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,rep,'sales_agent','{East}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  set local role authenticated;
  lead:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Lost","phone":"+201000000011","interest":"One","team":"East"}')->>'id')::uuid;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','id',lead,'value','250000','currency','EGP','expected','2027-01-15'));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','lost','id',lead,'stage','low-budget','reason','Price'));
  r:=public.crm_record(w,lead,'read'); d:=r->'deal';
  if r->>'closed'<>'lost' or r->>'stage'<>'low-budget' then raise exception 'Not closed %',r; end if;
  if d @> '{"value":250000,"currency":"EGP","expected":"2027-01-15","reason":"Price"}' is not true or d->>'actual' is null then raise exception 'The deal was erased: %',d; end if;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','re-call'));
  d:=public.crm_record(w,lead,'read')->'deal';
  if d is distinct from '{"value":250000,"currency":"EGP","expected":"2027-01-15"}' then raise exception 'Reopened deal: %',d; end if;
  -- A lead without a deal still closes with only its reason, and gets no invented value.
  plain:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Plain","phone":"+201000000012","interest":"One","team":"East"}')->>'id')::uuid;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','lost','id',plain,'reason','Not interested'));
  d:=public.crm_record(w,plain,'read')->'deal';
  if d->>'reason'<>'Not interested' or d->>'value' is not null then raise exception 'Deal without a value: %',d; end if;
end $$;
rollback;
