begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('be100000-0000-4000-8000-000000000001','long-platform-admin-for-scoped-log-regression@fixture.test',now()),
 ('be100000-0000-4000-8000-000000000002','other-platform-log-user@fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'be100000-%';
insert into private.platform_administrators(user_id) values ('be100000-0000-4000-8000-000000000001');

insert into private.user_events(happened_at,event_group,event_code,actor_id,subject_id)
select statement_timestamp(),'account','test_log_page',
  'be100000-0000-4000-8000-000000000001','be100000-0000-4000-8000-000000000001'
from generate_series(1,110);

set local role authenticated;
set local request.jwt.claim.sub='be100000-0000-4000-8000-000000000001';
do $$
declare result jsonb; second_page jsonb; boundary bigint; day date:=(statement_timestamp() at time zone 'Africa/Cairo')::date;
begin
  result:=public.platform_user_log_page('account','long-platform-admin-for-scoped',null,false,day,day);
  if (result->>'total')::integer<110 or jsonb_array_length(result->'items')<>31
    then raise exception 'Date/search total or page limit mismatch'; end if;
  if result->'days'<>jsonb_build_array(jsonb_build_object('day',day,'kind','account','events',(result->>'total')::integer))
    or result->'items'->0 ? 'event_group' then raise exception 'Daily counts differ from the filtered total'; end if;
  boundary:=(result->'items'->29->>'event_id')::bigint;
  second_page:=public.platform_user_log_page('account','long-platform-admin-for-scoped',boundary,false,day,day);
  if not exists(select 1 from jsonb_array_elements(second_page->'items') item where (item->>'event_id')::bigint<boundary)
    then raise exception 'Stable same-timestamp pagination failed'; end if;
  if public.set_platform_user_log_visibility(boundary,true)<>1 then raise exception 'Could not hide eligible event'; end if;
  result:=public.platform_user_log_page('account','long-platform-admin-for-scoped',null,true,day,day);
  if (result->>'total')::integer<>1 then raise exception 'Removed log leaked or missing'; end if;
  if public.set_platform_user_log_visibility(boundary,false)<>1 then raise exception 'Could not restore log'; end if;
  if public.set_platform_user_log_visibility(null,true)<110 then raise exception 'Clear all lost its cross-filter scope'; end if;
  begin
    perform public.platform_user_log_page('all','',null,false,day+1,day);
    raise exception 'Invalid date range accepted';
  exception when check_violation then null; end;
end $$;
set local request.jwt.claim.sub='be100000-0000-4000-8000-000000000002';
do $$ begin
  begin
    perform public.platform_user_log_page('all','',null,false,null,null);
    raise exception 'Non-admin read log page';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  if (select count(*) from private.user_events where event_code='test_log_page')<>110
    or (select count(*) from private.user_events where event_code in ('log_view_entry_removed','log_view_entry_restored')
      and actor_id='be100000-0000-4000-8000-000000000001')<>2 or not exists(select 1 from private.user_events where event_code='log_view_cleared'
      and actor_id='be100000-0000-4000-8000-000000000001') then
    raise exception 'View action affected immutable events or missed its own audit';
  end if;
end $$;
rollback;
