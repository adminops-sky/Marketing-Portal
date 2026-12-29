-- Post-claim outcomes, with real settlement functions and no provider calls.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  wid uuid := gen_random_uuid();
  pid uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  aid uuid := gen_random_uuid();
  first_run uuid := gen_random_uuid();
  duplicate_run uuid := gen_random_uuid();
  restricted_run uuid := gen_random_uuid();
  revoked_run uuid := gen_random_uuid();
  evidence jsonb := '[{"external_id":"fixture-1","content":"Post","search_text":"post"}]';
begin
  insert into auth.users(id,email,email_confirmed_at) values(actor,'owner@collector.fixture.test',now());
  update private.account_approvals set approved_at=now() where user_id=actor;
  insert into public.organizations(id,name) values(wid,'Collection fixture');
  insert into public.workspaces(id,organization_id,name) values(wid,wid,'Collection');
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,actor,'owner');
  insert into public.projects(id,workspace_id,name) values(pid,wid,'Collection project');
  insert into public.time_accounts(id,workspace_id,name,account_group) values(aid,wid,'Client','ext');
  insert into public.sources(id,workspace_id,project_id,name,platform,reference,eligibility,rights_note,time_account_id,
    scheduled_by,next_collection_at)
  values(sid,wid,pid,'Approved source','instagram','fixture','approved','Synthetic data',aid,actor,now());

  insert into public.sync_runs(id,workspace_id,project_id,source_id,requested_by,state,started_at)
  values(first_run,wid,pid,sid,actor,'running',now());
  set local role authenticated;
  begin
    perform public.finish_collection_page(first_run,'complete',1,evidence,null);
    raise exception 'Browser role could settle collection';
  exception when insufficient_privilege then null; end;
  set local role service_role;
  if public.finish_collection_page(first_run,'partial',2,evidence,'next-page') is distinct from 1
    then raise exception 'First settlement did not save one signal'; end if;
  if public.finish_collection_page(first_run,'complete',9,evidence,null) is distinct from 1
    then raise exception 'Repeated commit did not return the original count'; end if;
  reset role;
  if not exists(select 1 from public.sync_runs where id=first_run and state='partial' and credits=2)
    or not exists(select 1 from private.collection_checkpoints where source_id=sid and cursor_value='next-page')
    then raise exception 'Repeated settlement changed the original charge or cursor'; end if;

  insert into public.sync_runs(id,workspace_id,project_id,source_id,requested_by,state,started_at)
  values(duplicate_run,wid,pid,sid,actor,'running',now());
  set local role service_role;
  if public.finish_collection_page(duplicate_run,'complete',3,evidence,null) is distinct from 0
    then raise exception 'Duplicate page saved a second signal'; end if;
  reset role;
  if not exists(select 1 from public.sync_runs where id=duplicate_run and credits=3 and rows_saved=0)
    then raise exception 'Duplicate page lost its supplier charge'; end if;

  insert into public.sync_runs(id,workspace_id,project_id,source_id,requested_by,state,started_at,scheduled)
  values(restricted_run,wid,pid,sid,actor,'running',now(),true);
  set local role service_role;
  perform public.finish_collection_page(restricted_run,'restricted',0,'[]',null);
  reset role;
  if not exists(select 1 from public.sources where id=sid and scheduled_by is null and next_collection_at is null)
    then raise exception 'Restricted source still scheduled'; end if;

  insert into public.sync_runs(id,workspace_id,project_id,source_id,requested_by,state,started_at)
  values(revoked_run,wid,pid,sid,actor,'running',now());
  update public.sources set eligibility='disabled' where id=sid;
  set local role service_role;
  perform public.finish_collection_page(revoked_run,'complete',1,
    '[{"external_id":"fixture-2","content":"Late post","search_text":"late post"}]',null);
  reset role;
  if not exists(select 1 from public.sync_runs where id=revoked_run and state='failed' and rows_saved=0)
    or (select count(*) from public.signals where source_id=sid)<>1
    then raise exception 'Source revocation did not fence in-flight collection'; end if;
  if (select credits_used_current_period from public.workspaces where id=wid) is distinct from 6
    or (select credits_used_current_period from public.time_accounts where id=aid) is distinct from 6
    then raise exception 'The month should count every credit the supplier charged'; end if;
end $$;
rollback;
