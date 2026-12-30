-- Isolated fixture. No provider network calls or credentials.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('a7100000-0000-4000-8000-000000000001','owned@fixture.test',now()),
 ('a7100000-0000-4000-8000-000000000002','other@fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'a7100000-%';
insert into public.organizations(id,name) values('a7200000-0000-4000-8000-000000000001','Social test');
insert into public.workspaces(id,organization_id,name) values
 ('a7300000-0000-4000-8000-000000000001','a7200000-0000-4000-8000-000000000001','Company'),
 ('a7300000-0000-4000-8000-000000000002','a7200000-0000-4000-8000-000000000001','Other');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('a7300000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000001','owner'),
 ('a7300000-0000-4000-8000-000000000002','a7100000-0000-4000-8000-000000000002','owner');
do $$
declare
  actor uuid:='a7100000-0000-4000-8000-000000000001';
  other_actor uuid:='a7100000-0000-4000-8000-000000000002';
  wid uuid:='a7300000-0000-4000-8000-000000000001';
  other uuid:='a7300000-0000-4000-8000-000000000002';
  rev uuid; foreign_rev uuid; first_id uuid; claim record; started int:=0;
begin
  perform public.set_meta_graph_token(wid,actor,'fixture-only',now()+interval '1 hour');
  perform public.set_meta_graph_token(other,other_actor,'fixture-only',now()+interval '1 hour');
  select revision into rev from private.workspace_meta_credentials where workspace_id=wid;
  select revision into foreign_rev from private.workspace_meta_credentials where workspace_id=other;
  insert into public.meta_daily_metrics(workspace_id,page_id,origin,day,collected_at,fb_followers,instagram_id,ig_followers,ig_media)
    values(wid,'100','graph',current_date-4,now()-interval '4 days',0,'302',17,5),
          (wid,'100','demo',current_date-5,now()-interval '5 days',77,null,null,null),
          (other,'100','graph',current_date-6,now()-interval '6 days',66,null,null,null);
  first_id:=public.social_connect(wid,actor,'facebook','100','First',rev,'fixture-only');
  perform public.social_connect(wid,actor,'facebook','100','Renewed',rev,'fixture-only');
  if (select count(*) from private.social_snapshots where account_id=first_id)<>1 or not exists (
    select from private.social_snapshots where account_id=first_id and metrics->>'followers'='0'
      and not metrics?'posts' and metrics->>'source'='meta_daily_metrics')
    then raise exception 'Legacy observation backfill was not scoped and idempotent'; end if;
  declare ig_id uuid;
  begin
    ig_id:=public.social_connect(wid,actor,'instagram','302','Linked profile',rev,null);
    if (select count(*) from private.social_snapshots where account_id=ig_id)<>1 or not exists (
      select from private.social_snapshots where account_id=ig_id and metrics->>'followers'='17' and metrics->>'posts'='5')
      then raise exception 'Linked Instagram backfill failed'; end if;
    perform public.social_disconnect(wid,ig_id,actor);
  end;
  perform public.social_connect(wid,actor,'facebook','200','Second',rev,'fixture-only');
  perform public.social_connect(other,other_actor,'instagram','301','Other',foreign_rev,null);
  begin
    perform public.social_connect(other,other_actor,'facebook','100','Shared',foreign_rev,'fixture-only');
    raise exception 'Implicit sharing accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.social_connect(other,actor,'instagram','400','Invalid',foreign_rev,null);
    raise exception 'Wrong workspace actor accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.social_connect(wid,actor,'instagram','400','Expired',gen_random_uuid(),null);
    raise exception 'Stale revision accepted';
  exception when sqlstate 'PT409' then null; end;
  perform public.offer_tiktok_account(wid,actor,'abc','TikTok','{"open_id":"abc","access_token":"fixture","refresh_token":"fixture"}');
  perform public.social_connect(wid,actor,'tiktok','','',(select id from private.tiktok_offers where actor_id=actor),null);
  for claim in select * from public.claim_social_jobs() loop
    started:=started+1;
    if claim.provider='tiktok' and not public.rotate_social_token(claim.account,claim.lease,
      '{"open_id":"abc","access_token":"rotated","refresh_token":"rotated"}') then raise exception 'Rotation failed'; end if;
    if not public.finish_social_job(claim.account,claim.lease,
      case when claim.external_id='200' then 'rate' when claim.provider='tiktok' then 'access' else 'current' end,
      '{"followers":10}','[{"id":"1"}]') then raise exception 'Lease was not accepted'; end if;
    if public.finish_social_job(claim.account,claim.lease,'current','{}','[]') then raise exception 'Duplicate settlement'; end if;
  end loop;
  if started<>4 or exists(select from public.claim_social_jobs()) then raise exception 'Job retry not bounded'; end if;
  if not exists(select from private.social_accounts where external_id='200' and due_at>now() and failures=1)
    or not exists(select from private.social_accounts where provider='tiktok' and due_at is null)
    then raise exception 'Pause or backoff failed'; end if;
  perform set_config('test.social_first',first_id::text,true);
  perform set_config('test.social_foreign',(select id::text from private.social_accounts where workspace_id=other),true);
end $$;
set local role authenticated;
set local request.jwt.claim.sub='a7100000-0000-4000-8000-000000000001';
do $$
declare
  wid uuid:='a7300000-0000-4000-8000-000000000001';
  other uuid:='a7300000-0000-4000-8000-000000000002';
  first_id uuid:=current_setting('test.social_first')::uuid;
  other_id uuid:=current_setting('test.social_foreign')::uuid;
begin
  if exists(select from pg_proc where pronamespace='public'::regnamespace and
    proname in ('social_accounts','social_history','social_control','social_meta_status')
    and (prosecdef or has_function_privilege('anon',oid,'execute'))) then raise exception 'Unsafe social wrapper'; end if;
  if exists(select from public.social_meta_status(other)) or not exists(select from public.social_meta_status(wid))
    then raise exception 'Meta connection status scope failed'; end if;
  if (select count(*) from public.social_accounts(wid))<>3 or exists(select from public.social_accounts(other))
    then raise exception 'Directory scope failed'; end if;
  if exists(select from public.social_history(wid,other_id,current_date-2,current_date+1))
    or exists(select from public.social_history(other,other_id,current_date-2,current_date+1))
    or not exists(select from public.social_history(wid,first_id,current_date-2,current_date+1) where metrics->>'followers'='10')
    then raise exception 'Snapshot scope failed'; end if;
  if public.social_control(wid,other_id,'cancel') then raise exception 'Cancelled wrong workspace'; end if;
  begin
    perform public.social_control(other,other_id,'refresh');
    raise exception 'Wrong workspace refresh';
  exception when insufficient_privilege then null; end;
  begin
    perform public.claim_social_jobs();
    raise exception 'Authenticated reader claimed jobs';
  exception when insufficient_privilege then null; end;
  if not public.social_control(wid,first_id,'refresh') then raise exception 'Refresh failed'; end if;
end $$;
reset role;
do $$
declare
  wid uuid:='a7300000-0000-4000-8000-000000000001';
  actor uuid:='a7100000-0000-4000-8000-000000000001';
  job record;
begin
  select * into strict job from public.claim_social_jobs();
  if not public.social_control(wid,job.account,'cancel')
    or public.finish_social_job(job.account,job.lease,'current','{}','[]') then raise exception 'Cancelled worker committed'; end if;
  perform public.social_disconnect(wid,job.account,actor);
  if exists(select from private.social_snapshots where account_id=job.account) then raise exception 'Disconnect retained snapshots'; end if;
  update private.social_accounts set due_at=now() where workspace_id=wid;
  select * into strict job from public.claim_social_jobs() where external_id='200';
  update private.account_approvals set approved_at=null where user_id=actor;
  perform public.finish_social_job(job.account,job.lease,'current','{"followers":20}','[]');
  if exists(select from private.social_snapshots where account_id=job.account)
    or not exists(select from private.social_accounts where id=job.account and status='sponsor' and due_at is null)
    then raise exception 'Revoked sponsor committed a snapshot'; end if;
  update private.social_accounts set due_at=now() where workspace_id=wid;
  if exists(select from public.claim_social_jobs()) then raise exception 'Revoked sponsor obtained grants'; end if;
end $$;
-- Somebody else continues the account of a person who left with one press, and not one that the provider refused.
do $$
declare wid uuid:='a7300000-0000-4000-8000-000000000001'; heir uuid:='a7100000-0000-4000-8000-000000000003'; account uuid; job record;
begin
  perform set_config('request.jwt.claim.sub','',true);
  insert into auth.users(id,email,email_confirmed_at) values(heir,'heir@social-scope.test',now()); update private.account_approvals set approved_at=now() where user_id=heir;
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,heir,'admin');
  select id into strict account from private.social_accounts where workspace_id=wid and external_id='200' and status='sponsor';
  if not exists(select from private.portal_notification_events e where e.detail_code='social_failed' and e.resource_id=account) then raise exception 'Nobody is told that it stopped'; end if;
  perform set_config('request.jwt.claim.sub',heir::text,true); set local role authenticated;
  if (select status from public.social_accounts(wid) a where a.id=account) is distinct from 'sponsor' then raise exception 'The page does not say that the person is the reason'; end if;
  -- The reason stays, also when the first person gets the right back.
  reset role; update private.account_approvals set approved_at=now() where user_id='a7100000-0000-4000-8000-000000000001'; set local role authenticated;
  if (select status from public.social_accounts(wid) a where a.id=account) is distinct from 'sponsor' then raise exception 'It now asks for a new sign-in'; end if;
  if not public.social_control(wid,account,'refresh') then raise exception 'Somebody else could not continue'; end if;
  if (select status from public.social_accounts(wid) a where a.id=account) is distinct from 'ready' then raise exception 'It did not go on'; end if;
  reset role;
  select * into strict job from public.claim_social_jobs();
  if job.account<>account then raise exception 'Another account ran'; end if;
  perform public.finish_social_job(job.account,job.lease,'access','{}','[]');
  set local role authenticated;
  if (select status from public.social_accounts(wid) a where a.id=account)<>'access' or public.social_control(wid,account,'refresh') then raise exception 'A refused sign-in was used again'; end if;
  reset role;
end $$;
rollback;
