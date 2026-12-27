-- A task made last month and due yesterday is still overdue today, whatever dates the Overview shows.
begin;
do $$
declare
  w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  late uuid:=gen_random_uuid(); waiting uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid(); theirs uuid:=gen_random_uuid();
  today date:=(statement_timestamp() at time zone 'Africa/Cairo')::date; old timestamptz:=now()-interval '40 days';
  d jsonb; m jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@open.test',now() from unnest(array[boss,rep,other]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,other);
  insert into public.organizations(id,name) values(w,'Open tasks');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Open tasks');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'owner'),(w,rep,'member'),(w,other,'member');
  insert into public.projects(id,workspace_id,name) values(w,w,'Launch');
  insert into public.tasks(id,workspace_id,project_id,title,created_by,assignee,status,due_on,created_at,review_rating) values
    (late,w,w,'Late',boss,rep,'doing',today-1,old,null),
    (waiting,w,w,'Waiting',boss,rep,'review',today+3,old,null),
    (fresh,w,w,'Fresh',boss,rep,'todo',today+1,now(),null),
    (theirs,w,w,'Someone else',boss,other,'doing',today-2,old,null),
    (gen_random_uuid(),w,w,'Finished before',boss,rep,'approved',today-20,old,1),
    (gen_random_uuid(),w,w,'Finished now',boss,rep,'approved',today,now(),5),
    (gen_random_uuid(),w,w,'Cancelled',boss,rep,'cancelled',today-5,old,null);

  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  d:=public.command_center_range_analytics(w,today,today);
  if d->'tasks' @> '{"overdue":2,"review":1,"active":3}' is not true then raise exception 'Open work outside the dates was not counted: %',d->'tasks'; end if;
  if d->'tasks' @> '{"assigned":2,"finished":1,"rated":1,"rating":5}' is not true then raise exception 'Finished work or ratings left the dates: %',d->'tasks'; end if;
  if (select array_agg(t->>'title' order by n) from jsonb_array_elements(d#>'{tasks,queue}') with ordinality q(t,n))
    is distinct from array['Someone else','Late','Fresh','Waiting'] then raise exception 'Due next: %',d#>'{tasks,queue}'; end if;
  if (select sum((s->>'total')::int) from jsonb_array_elements(d#>'{tasks,series}') s)<>2
    or (select sum((s->>'total')::int) from jsonb_array_elements(d#>'{tasks,breakdown}') s)<>2 then raise exception 'The charts left the dates: %',d->'tasks'; end if;
  if (select p from jsonb_array_elements(d->'members') p where p->>'id'=rep::text) @> '{"overdue":1,"review":1,"active":2,"assigned":2,"finished":1}' is not true
    then raise exception 'Per person: %',d->'members'; end if;

  perform set_config('request.jwt.claim.sub',rep::text,true);
  m:=public.mission_control_period(w,true,true,false,today,today);
  if m->'review' @> '{"overdue":1,"open":3,"waiting":1}' is not true then raise exception 'My open work: %',m->'review'; end if;
  if m->'review' @> '{"active":1,"in_review":0,"finished":1,"rated":1,"rating_points":5}' is not true then raise exception 'My chart left the dates: %',m->'review'; end if;
  if (select array_agg(t->>'title' order by n) from jsonb_array_elements(m->'queue') with ordinality q(t,n))
    is distinct from array['Late','Fresh','Waiting'] then raise exception 'My next tasks: %',m->'queue'; end if;
  if public.mission_control_period(w,true,false,false,today,today) @> '{"review":null,"queue":[]}' is not true then raise exception 'Hidden tasks were shown'; end if;
end $$;
rollback;
