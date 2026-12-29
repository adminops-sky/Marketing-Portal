-- Presence: the status now, for people of the same workspace, and everyone chooses their own.
begin;
insert into auth.users(id,email,email_confirmed_at)
select ('e5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'presence-'||n||'@fixture.test',now() from generate_series(1,9) n;
update private.account_approvals set approved_at=now() where user_id::text like 'e5000000-%';
insert into private.platform_administrators(user_id) values('e5000000-0000-4000-8000-000000000009');
insert into public.organizations(id,name) values('e6000000-0000-4000-8000-000000000001','Presence test');
insert into public.workspaces(id,organization_id,name) values
  ('e7000000-0000-4000-8000-000000000001','e6000000-0000-4000-8000-000000000001','Presence one'),
  ('e7000000-0000-4000-8000-000000000002','e6000000-0000-4000-8000-000000000001','Presence two');
-- 1 owner, 2 admin, 3 manager, 4 team lead under 3, 5 member under 4, 6 member of nobody, 7 viewer. 8 is only in the other workspace.
insert into public.workspace_members(workspace_id,user_id,role)
select 'e7000000-0000-4000-8000-000000000001',('e5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,r
from unnest(array['owner','admin','manager','lead','member','member','viewer']) with ordinality x(r,n);
insert into public.workspace_members(workspace_id,user_id,role) values
  ('e7000000-0000-4000-8000-000000000002','e5000000-0000-4000-8000-000000000008','owner'),
  ('e7000000-0000-4000-8000-000000000002','e5000000-0000-4000-8000-000000000005','member');
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values
  ('e7000000-0000-4000-8000-000000000001','e5000000-0000-4000-8000-000000000004','e5000000-0000-4000-8000-000000000003'),
  ('e7000000-0000-4000-8000-000000000001','e5000000-0000-4000-8000-000000000005','e5000000-0000-4000-8000-000000000004')
on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;

create function pg_temp.act(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub',case when n>0 then ('e5000000-0000-4000-8000-'||lpad(n::text,12,'0')) else '' end,true)
$$;
create function pg_temp.id(n integer) returns text language sql as $$ select 'e5000000-0000-4000-8000-'||lpad(n::text,12,'0') $$;
-- Lets time pass for everyone: all stored times move back.
create function pg_temp.wait(seconds integer) returns void language sql security definer as $$
  update private.presence set online_at=online_at-seconds*interval '1 second',seen_at=seen_at-seconds*interval '1 second',
    active_at=active_at-seconds*interval '1 second',chosen_until=chosen_until-seconds*interval '1 second'
$$;
create function pg_temp.prune() returns void language sql security definer as $$ select private.prune_presence() $$;
create function pg_temp.last_seen(n integer) returns timestamptz language sql security definer as $$
  select seen_at from private.presence where workspace_id='e7000000-0000-4000-8000-000000000001' and user_id::text='e5000000-0000-4000-8000-'||lpad(n::text,12,'0')
$$;
create function pg_temp.held(wid uuid) returns bigint language sql security definer as $$ select count(*) from private.presence where workspace_id=wid $$;
create function pg_temp.refused(command text) returns boolean language plpgsql as $$
begin execute command; return false; exception when insufficient_privilege or check_violation then return true; end $$;

set local role authenticated;
do $$
declare
  one uuid:='e7000000-0000-4000-8000-000000000001'; two uuid:='e7000000-0000-4000-8000-000000000002'; seen jsonb; since text; who integer;
begin
  -- There from the start, without a switch.
  perform pg_temp.act(5);
  if not (public.portal_shell_context(one)->>'presence')::boolean then raise exception 'The menu does not show the status'; end if;

  -- Everyone sees the status, and nobody shows up in another workspace.
  perform pg_temp.act(5); seen:=public.presence_beat(one,0);
  if seen->'people'<>jsonb_build_object(pg_temp.id(5),'active') then raise exception 'The first beat is wrong: %',seen; end if;
  since:=seen#>>array['since',pg_temp.id(5)];
  perform pg_temp.act(7); seen:=public.presence_beat(one,0);
  if seen#>>array['people',pg_temp.id(5)]<>'active' then raise exception 'A viewer does not see the status: %',seen; end if;
  perform pg_temp.act(8);
  if public.presence_beat(one,0) is not null or pg_temp.held(one)<>2 then raise exception 'A stranger read or changed presence'; end if;
  seen:=public.presence_beat(two,0);
  if seen->'people' ? pg_temp.id(5) then raise exception 'Somebody is online in a workspace that is not open: %',seen; end if;

  -- Since when: yourself, your reports as a manager or team lead, everyone for Owner, Admin and Super Admin.
  for n in 1..7 loop perform pg_temp.act(n); perform public.presence_beat(one,0); end loop;
  for n in 1..9 loop
    continue when n=8;
    perform pg_temp.act(n); seen:=public.presence_beat(one,0);
    if (seen->'since' ? pg_temp.id(5))<>(n in (1,2,3,4,5,9)) then raise exception 'Online since is wrong for person %: %',n,seen; end if;
    if (seen->'since' ? pg_temp.id(6))<>(n in (1,2,6,9)) then raise exception 'Online since of somebody else''s report is wrong for person %: %',n,seen; end if;
    if (seen->'since' ? pg_temp.id(3))<>(n in (1,2,3,9)) then raise exception 'Online since of a manager is wrong for person %: %',n,seen; end if;
  end loop;
  if seen->'people' ? pg_temp.id(9) or seen->>'mine' is not null then raise exception 'A visiting Super Admin left a trace: %',seen; end if;

  -- A second tab or device extends the same visit. A short gap too.
  perform pg_temp.act(5); perform pg_temp.wait(140); seen:=public.presence_beat(one,400);
  if seen#>>array['people',pg_temp.id(5)]<>'active' or (seen#>>array['since',pg_temp.id(5)])::timestamptz>since::timestamptz
    then raise exception 'A quiet second tab changed the visit: %',seen; end if;
  if (select count(*) from jsonb_object_keys(seen->'since'))<>1 or pg_temp.held(one)<>7 then raise exception 'One person has more than one row'; end if;
  -- No input for five minutes on any device is Away, and one input brings Active back.
  perform pg_temp.wait(100); perform public.presence_beat(one,900); perform pg_temp.wait(100); seen:=public.presence_beat(one,900);
  if seen#>>array['people',pg_temp.id(5)]<>'away' then raise exception 'Five quiet minutes are not Away: %',seen; end if;
  seen:=public.presence_beat(one,3);
  if seen#>>array['people',pg_temp.id(5)]<>'active' then raise exception 'Input did not bring Active back: %',seen; end if;
  -- Sleep: offline for the others, and a new visit afterwards.
  perform pg_temp.wait(3600); perform pg_temp.act(1); seen:=public.presence_beat(one,0);
  if seen->'people' ? pg_temp.id(5) or seen->'since' ? pg_temp.id(5) then raise exception 'A sleeping laptop is not offline: %',seen; end if;
  perform pg_temp.act(5); seen:=public.presence_beat(one,0);
  if (seen#>>array['since',pg_temp.id(5)])::timestamptz<clock_timestamp()-interval '1 minute' then raise exception 'The hour of sleep was counted: %',seen; end if;

  -- Busy stays until it is changed and does not hide that somebody closed the portal. A chosen meeting does, for an hour.
  seen:=public.choose_presence(one,'busy');
  if seen#>>array['people',pg_temp.id(5)]<>'busy' or seen#>>'{mine,chosen}'<>'busy' then raise exception 'Busy was not kept: %',seen; end if;
  perform pg_temp.wait(200); perform pg_temp.act(1);
  if public.presence_beat(one,0)->'people' ? pg_temp.id(5) then raise exception 'Busy hides Offline'; end if;
  perform pg_temp.act(5); perform pg_temp.wait(3600); seen:=public.presence_beat(one,0);
  if seen#>>array['people',pg_temp.id(5)]<>'busy' or seen#>>'{mine,chosen}'<>'busy' or seen#>>'{mine,until}' is not null then raise exception 'Busy did not stay: %',seen; end if;
  perform public.choose_presence(one,'meeting'); perform pg_temp.wait(200); perform pg_temp.act(1); seen:=public.presence_beat(one,0);
  if seen#>>array['people',pg_temp.id(5)]<>'meeting' or seen->'since' ? pg_temp.id(5) then raise exception 'A chosen meeting is wrong: %',seen; end if;
  perform pg_temp.act(5); perform public.presence_beat(one,0); seen:=public.choose_presence(one,null);
  if seen#>>array['people',pg_temp.id(5)]<>'active' then raise exception 'Online did not come back: %',seen; end if;
  perform public.choose_presence(one,'meeting'); perform pg_temp.wait(3700); seen:=public.presence_beat(one,0);
  if seen#>>array['people',pg_temp.id(5)]<>'active' or seen#>>'{mine,chosen}' is not null then raise exception 'A chosen meeting did not end after an hour: %',seen; end if;

  -- Offline by choice: offline for the Owner and a Super Admin too, with the portal open, and no time is recorded.
  seen:=public.choose_presence(one,'offline');
  if seen->'people' ? pg_temp.id(5) or seen->'since' ? pg_temp.id(5) or seen#>>'{mine,chosen}'<>'offline' then raise exception 'Offline was not kept: %',seen; end if;
  perform pg_temp.wait(60); seen:=public.presence_beat(one,0);
  if seen->'people' ? pg_temp.id(5) or pg_temp.last_seen(5)>clock_timestamp()-interval '59 seconds' then raise exception 'Something was recorded while somebody is offline: %',seen; end if;
  foreach who in array array[1,9] loop
    perform pg_temp.act(who); seen:=public.presence_beat(one,0);
    if seen->'people' ? pg_temp.id(5) or seen->'since' ? pg_temp.id(5) then raise exception 'Person % sees who chose Offline: %',who,seen; end if;
  end loop;
  -- Two days later it is still so, and Busy of a colleague too. Choosing Online is a new visit that starts now.
  perform pg_temp.act(4); perform public.choose_presence(one,'busy');
  perform pg_temp.act(5); perform pg_temp.wait(172800); perform pg_temp.prune(); seen:=public.presence_beat(one,0);
  if seen->'people' ? pg_temp.id(5) or seen#>>'{mine,chosen}'<>'offline' then raise exception 'Offline ended by itself: %',seen; end if;
  seen:=public.choose_presence(one,null);
  if seen#>>array['people',pg_temp.id(5)]<>'active' or (seen#>>array['since',pg_temp.id(5)])::timestamptz<clock_timestamp()-interval '1 minute'
    then raise exception 'Coming back online is wrong: %',seen; end if;
  perform pg_temp.act(4); seen:=public.presence_beat(one,0);
  if seen#>>array['people',pg_temp.id(4)]<>'busy' then raise exception 'Busy ended by itself: %',seen; end if;
  perform public.choose_presence(one,null);
  -- The deleted rows of the others come back with their next beat.
  for n in 1..7 loop perform pg_temp.act(n); perform public.presence_beat(one,0); end loop;
  perform pg_temp.act(5);

  -- Wrong input, a connected app and a person without a row are refused.
  if not pg_temp.refused(format('select public.choose_presence(%L,''asleep'')',one)) or not pg_temp.refused(format('select public.presence_beat(%L,-1)',one))
    or not pg_temp.refused(format('select public.presence_beat(%L,null)',one)) then raise exception 'Wrong input was accepted'; end if;
  perform pg_temp.act(9); if not pg_temp.refused(format('select public.choose_presence(%L,''busy'')',one)) then raise exception 'A visitor chose a status'; end if;
  perform pg_temp.act(5); perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.id(5),'client_id','app')::text,true);
  if not pg_temp.refused(format('select public.presence_beat(%L,0)',one)) then raise exception 'A connected app sent a beat'; end if;
  perform set_config('request.jwt.claims','',true);
  perform pg_temp.act(0); if not pg_temp.refused(format('select public.presence_beat(%L,0)',one)) then raise exception 'Nobody sent a beat'; end if;
end $$;
reset role;

-- A CRM meeting that is on now shows its organizer in a meeting, even with the portal closed.
insert into private.teams(workspace_id,name) values('e7000000-0000-4000-8000-000000000001','East');
insert into public.crm_leads(workspace_id,id,team,source,interest) values
  ('e7000000-0000-4000-8000-000000000001','e8000000-0000-4000-8000-000000000001','East','Website','Villa');
insert into private.crm_tasks(workspace_id,lead_id,kind,due,ends,state,appointment)
select 'e7000000-0000-4000-8000-000000000001','e8000000-0000-4000-8000-000000000001','meeting',now()+a,now()+b,s,jsonb_build_object('organizer',pg_temp.id(n))
from (values (6,interval '-10 minutes',interval '50 minutes','scheduled'),(2,interval '10 minutes',interval '70 minutes','scheduled'),
  (3,interval '-2 hours',interval '-1 hour','scheduled'),(4,interval '-10 minutes',interval '50 minutes','cancelled'),
  (7,interval '-3 days',interval '30 days','scheduled')) t(n,a,b,s);
do $$
declare one uuid:='e7000000-0000-4000-8000-000000000001'; seen jsonb;
begin
  perform pg_temp.wait(7200); perform pg_temp.act(1); seen:=public.presence_beat(one,0);
  if seen->'people'<>jsonb_build_object(pg_temp.id(1),'active',pg_temp.id(6),'meeting') then raise exception 'Meetings are wrong: %',seen; end if;
  if seen->'since' ? pg_temp.id(6) then raise exception 'A closed portal has an online time: %',seen; end if;
  -- A running task timer says nothing about presence.
  if exists(select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid where p.prosrc like '%private.presence%')
    then raise exception 'Something else changes presence'; end if;
  -- A meeting in the calendar does not show somebody who chose Offline.
  perform pg_temp.act(6); perform public.presence_beat(one,0); seen:=public.choose_presence(one,'offline');
  if seen->'people' ? pg_temp.id(6) then raise exception 'A meeting shows somebody who chose Offline: %',seen; end if;
  perform public.choose_presence(one,null); perform pg_temp.act(1);
  -- Old rows go within a day, and a removed member at once.
  perform pg_temp.wait(90000); perform public.presence_beat(one,0); perform private.prune_presence();
  if pg_temp.held(one)<>1 then raise exception 'Rows of yesterday are still there'; end if;
  perform pg_temp.act(5); perform public.presence_beat(one,0);
  delete from public.workspace_members where workspace_id=one and user_id=pg_temp.id(5)::uuid;
  if pg_temp.held(one)<>1 then raise exception 'A removed member still has a row'; end if;
  if has_function_privilege('anon','public.presence_beat(uuid,integer)','execute') or has_function_privilege('anon','public.choose_presence(uuid,text)','execute')
    or to_regprocedure('public.set_workspace_presence(uuid,boolean)') is not null or has_function_privilege('authenticated','private.workspace_presence(uuid)','execute')
    or has_table_privilege('authenticated','private.presence','select') then raise exception 'Presence is open to somebody it should not be'; end if;
end $$;
rollback;
