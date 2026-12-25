begin;
do $$
declare w uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  first_page jsonb:='{"kind":"save","account":"111","page":"sealed","forms":["10"],"instagram":"333","igForms":["11"],"label":"Main"}';
  phone jsonb:='{"provider":"whatsapp","kind":"save","account":"444","label":"+12025550110","pageId":"111"}';
  state jsonb; rev text;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@fixture.test',now() from unnest(array[u,rep]) id;
  update private.account_approvals set approved_at=now() where user_id in (u,rep);
  insert into public.organizations(id,name) values(w,'Fixture');
  insert into public.workspaces(id,organization_id,name) values(w,w,'A'),(b,w,'B');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,u,'admin'),(b,u,'admin'),(w,rep,'member');
  perform set_config('request.jwt.claim.sub',u::text,true);
  set local role service_role;
  perform public.crm_meta_manage(w,u,first_page);
  perform public.crm_meta_manage(w,u,'{"kind":"save","account":"222","forms":[],"page":"sealed2"}');
  begin perform public.crm_meta_manage(w,rep,phone); raise exception 'Unauthorised'; exception when insufficient_privilege then null; end;
  perform public.crm_meta_manage(w,u,phone);
  if public.crm_meta_manage(b,u,phone-'pageId') or public.crm_meta_manage(b,u,first_page||'{"account":"555"}')
    then raise exception 'Cross-workspace account'; end if;
  if public.crm_meta_manage(w,u,phone) then raise exception 'Stale change'; end if;
  if jsonb_array_length(public.crm_channel_bindings(array['111','222','333','444'],null))<>3 then raise exception 'Missing bindings'; end if;
  reset role;
  set local role authenticated;
  state:=public.crm_meta_status(w);
  if state::text like '%sealed%' or jsonb_array_length(state->'pages')<>2 or state#>>'{pages,0,instagram}' is distinct from '333'
    or state#>>'{accounts,0,pageId}' is distinct from '111' then raise exception 'Check status %',state;end if;
  begin perform public.crm_channel_bindings(array['111'],null); raise exception 'Leaked'; exception when insufficient_privilege then null; end;
  perform public.crm_social(w,'{"kind":"configure","channel":"ig_dm","account":"333","mode":"review"}');
  perform public.crm_wa(w,'{"kind":"settings","mode":"automatic","numbers":[{"id":"444","sent":true,"reply":true}]}');
  reset role;
  perform public.crm_social_receive(w,'ig_dm','333','{"ref":"a","sender":"222"}');
  if not public.crm_meta_manage(w,u,jsonb_build_object('kind','remove','account','111','revision',state#>>'{pages,0,revision}')) then raise exception 'Page disconnect'; end if;
  if not exists(select from private.crm_submissions sub where workspace_id=w and sub.state='review')
     or exists(select from private.crm_channels where workspace_id=w and mode<>'off')
     or jsonb_array_length(public.crm_meta_status(w)->'pages')<>1
     or public.crm_meta_status(w)#>>'{accounts,0,pageId}' is not null then raise exception 'Disconnected incorrectly'; end if;
  perform public.crm_meta_manage(w,u,phone||jsonb_build_object('kind','remove','revision',public.crm_meta_status(w)#>>'{accounts,0,revision}'));
  if exists(select from private.crm_wa_settings where workspace_id=w and (numbers<>'[]' or mode<>'manual')) then raise exception 'Tracking left active'; end if;
  perform public.crm_meta_manage(w,u,jsonb_build_object('kind','save','account','123','provider','google','forms',array['42'],'digest',repeat('a',64)));
  if public.crm_meta_status(w)::text like '%aaaaaa%' or jsonb_array_length(public.crm_channel_bindings('{}',repeat('a',64)))<>1
    then raise exception 'Ad routing'; end if;
end $$;
rollback;
