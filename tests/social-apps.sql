begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('a8100000-0000-4000-8000-000000000001','social-admin@fixture.test',now()),
 ('a8100000-0000-4000-8000-000000000002','social-member@fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'a8100000-%';
insert into private.platform_administrators(user_id) values ('a8100000-0000-4000-8000-000000000001');
set local role authenticated;
do $$ begin
  perform public.read_social_apps();
  raise exception 'Ordinary session read app secrets';
exception when insufficient_privilege then null; end $$;
set local role service_role;
do $$
declare
  actor uuid:='a8100000-0000-4000-8000-000000000001';
  version uuid;
begin
  begin
    perform public.save_social_app('a8100000-0000-4000-8000-000000000002','meta','123456','fixture-value',null);
    raise exception 'Non-platform actor saved an app';
  exception when insufficient_privilege then null; end;
  perform public.save_social_app(actor,'meta','123456','fixture-value',null);
  perform public.save_social_app(actor,'tiktok','fixture-key','fixture-value',null);
  select revision into strict version from public.read_social_apps() where network='meta';
  begin
    perform public.save_social_app(actor,'meta','123456','fixture-new',null);
    raise exception 'Stale app edit accepted';
  exception when sqlstate 'PT409' then null; end;
  perform public.save_social_app(actor,'meta','123456','fixture-new',version);
  perform public.save_social_app(actor,'tiktok','other-key','fixture-other',
    (select revision from public.read_social_apps() where network='tiktok'));
  if (select count(*) from public.read_social_apps())<>2 or not exists (
    select from public.read_social_apps() where network='meta' and revision<>version and app_secret='fixture-new')
    then raise exception 'App rotation failed'; end if;
end $$;
reset role;
rollback;
