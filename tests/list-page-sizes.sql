begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); a jsonb; b jsonb; n int; bad text;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@fixture.test',now() from unnest(array[boss,outsider]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,outsider);
  insert into private.platform_administrators(user_id) values(boss);
  insert into public.organizations(id,name) values(w,'Fixture');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Sizes');
  insert into private.teams(workspace_id,name) values(w,'East');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin');
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
    select w,gen_random_uuid(),'East',boss,'Website','Item '||i,now()-i*interval '1 minute' from generate_series(1,105) i;
  insert into private.crm_batches(workspace_id,id,source,account,historical,rows,created_at)
    select w,gen_random_uuid(),'File','A'||i,false,'[]',now()-i*interval '1 minute' from generate_series(1,35) i;
  insert into private.user_events(happened_at,event_group,event_code,actor_id,subject_id)
    select statement_timestamp(),'account','size_test',boss,boss from generate_series(1,110);
  insert into auth.users(id,email,email_confirmed_at) select gen_random_uuid(),'invite'||i||'@sizes.test',now() from generate_series(1,35) i;
  insert into private.workspace_invites(digest,workspace_id,invited_by,email,member_role,expires_at)
    select sha256(i::text::bytea),w,boss,'invite'||i||'@sizes.test','member',now()+interval '1 day' from generate_series(1,35) i;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;

  -- CRM leads: the size is honoured, pages join without gaps, and other sizes are refused.
  foreach n in array array[10,30,50,100] loop
    a:=public.crm_find(w,'crmLeads',jsonb_build_object('size',n::text),0)->'listing';
    b:=public.crm_find(w,'crmLeads',jsonb_build_object('size',n::text),1)->'listing';
    if jsonb_array_length(a->'order')<>n or (a->>'size')::int<>n or a#>>'{total}'<>'105' then raise exception 'Lead size %',n; end if;
    if (a->'order') ?| array(select jsonb_array_elements_text(b->'order')) or jsonb_array_length(b->'order')<>least(n,105-n)
      then raise exception 'Lead page 2 at %',n; end if;
  end loop;
  a:=public.crm_find(w,'crmLeads','{}',0)->'listing';
  if a->>'size'<>'50' or a->'sizes'<>'[10,30,50,100]' then raise exception 'Lead default %',a->>'size'; end if;
  foreach bad in array array['20','5000','-1','x'] loop
    begin perform public.crm_find(w,'crmLeads',jsonb_build_object('size',bad),0); raise exception 'Lead size % accepted',bad;
    exception when check_violation then null; end;
  end loop;

  a:=public.crm_recycle(w,'{"kind":"active","size":100}'); b:=public.crm_recycle(w,'{"kind":"active","size":100,"page":1}');
  if jsonb_array_length(a->'rows')<>100 or a->>'more'<>'true' or jsonb_array_length(b->'rows')<>5 or b->>'more'<>'false' then raise exception 'Recycle size'; end if;
  if a->>'total'<>'105' or b->>'total'<>'105' or a#>'{rows,0}' ? 'total'
    or public.crm_recycle(w,'{"kind":"deleted"}')->>'total'<>'0' then raise exception 'Recycle total'; end if;
  if jsonb_array_length(public.crm_recycle(w,'{"kind":"active"}')->'rows')<>30 then raise exception 'Recycle default'; end if;
  begin perform public.crm_recycle(w,'{"kind":"active","size":5000}'); raise exception 'Recycle size accepted'; exception when check_violation then null; end;

  a:=public.crm_intake(w,'{"kind":"data","page":"crmBatches"}'); b:=public.crm_intake(w,'{"kind":"data","page":"crmBatches","index":1,"size":30}');
  if a->>'total'<>'35' or jsonb_array_length(a->'batches')<>30 or jsonb_array_length(b->'batches')<>5 then raise exception 'Import pages'; end if;
  if jsonb_array_length(public.crm_intake(w,'{"kind":"data","page":"crmImports"}')->'batches')<>1 then raise exception 'Latest import'; end if;
  begin perform public.crm_intake(w,'{"kind":"data","page":"crmBatches","size":5000}'); raise exception 'Import size accepted'; exception when check_violation then null; end;

  -- Platform lists: old calls keep their size, a size is honoured, and nobody can ask for more than 100.
  if jsonb_array_length(public.platform_user_log_page('account','',null,false,null,null)->'items')<>31
    or jsonb_array_length(public.platform_user_log_page('account','',null,false,null,null,10)->'items')<>11
    or jsonb_array_length(public.platform_user_log_page('account','',null,false,null,null,5000)->'items')<>101 then raise exception 'Log size'; end if;
  if (select count(*) from public.pending_account_approvals(0))<>30 or (select count(*) from public.pending_account_approvals(0,10))<>10
    or (select count(*) from public.pending_account_approvals(30,30))<>(select max(total)-30 from public.pending_account_approvals(0)) then raise exception 'Approval size'; end if;
  if (select count(*) from public.platform_pending_invitations(w,'all','',1))<>16
    or (select count(*) from public.platform_pending_invitations(w,'all','',2,30))<>5
    or exists(select from public.platform_pending_invitations(w,'all','',2,30) where total<>35)
    or (select count(*) from public.platform_pending_invitations(w,'all','',1,100))<>35 then raise exception 'Invitation size'; end if;

  -- Helpers that receive one page of rows accept the largest page.
  if (select count(distinct member_id) from public.pending_account_workspace_options(array(select user_id from public.pending_account_approvals(0,100))))<35
    then raise exception 'Approval workspaces'; end if;
  perform public.staff_reporting_lines(w,array(select gen_random_uuid() from generate_series(1,100)));
  perform public.staff_reporting_options(w,array(select gen_random_uuid() from generate_series(1,100)));
  if public.cancel_pending_invitations((select jsonb_agg(jsonb_build_object('wid',workspace_id,'target',invitation_id,'expiry',expires_at))
    from public.platform_pending_invitations(w,'all','',1,30)))<>31 then raise exception 'Bulk cancel'; end if;

  -- The new versions kept the old access rules.
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin perform public.pending_account_approvals(0,10); raise exception 'Outsider approvals'; exception when insufficient_privilege then null; end;
  begin perform public.platform_user_log_page('all','',null,false,null,null,10); raise exception 'Outsider log'; exception when insufficient_privilege then null; end;
  if exists(select from public.platform_pending_invitations(null,'all','',1,100)) then raise exception 'Outsider invitations'; end if;
  reset role;
  if exists(select from pg_proc p where p.proname in ('pending_account_approvals','platform_user_log_page','platform_pending_invitations')
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute')
      or not has_function_privilege('authenticated',p.oid,'execute'))) then raise exception 'Grants changed'; end if;
  if (select count(*) from pg_proc where proname in ('pending_account_approvals','platform_user_log_page','platform_pending_invitations'))<>6
    then raise exception 'An old version is still there'; end if;
end $$;
rollback;
