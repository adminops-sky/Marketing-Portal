begin;
do $$
declare w uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values(reader,'reader@listening-range.test',now());
  update private.account_approvals set approved_at=now() where user_id=reader;
  insert into public.organizations(id,name) values(w,'Listening range');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Listening range');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,reader,'member');
  perform set_config('request.jwt.claim.sub',reader::text,true);
  set local role authenticated;
  if (select count(*) from public.listening_activity_range(w,'2024-02-28','2024-03-01')
    where day=through_day and posts=0 and comments=0 and reactions is null and shares is null)<>3
    then raise exception 'Calendar gaps or missing engagement changed'; end if;
  if not (select min(day)='2012-01-01' and max(through_day)='2025-12-31' and count(*)<=366
    and sum(through_day-day+1)=date '2025-12-31'-date '2012-01-01'+1
    from public.listening_activity_range(w,'2012-01-01','2025-12-31'))
    then raise exception 'Long range truncated'; end if;
  begin
    perform public.listening_activity_range(w,'2024-03-02','2024-03-01');
    raise exception 'Inverted range accepted';
  exception when invalid_parameter_value then null; end;
end $$;
rollback;
