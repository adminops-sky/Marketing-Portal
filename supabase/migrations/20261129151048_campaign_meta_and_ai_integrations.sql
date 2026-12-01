set local lock_timeout = '5s';

alter table private.workspace_provider_credentials
  drop constraint workspace_provider_credentials_provider_check,
  drop constraint workspace_provider_credentials_app_id_check,
  add constraint workspace_provider_credentials_provider_check
    check (provider in ('scrapecreators','creatorcrawl','meta','gemini','openai','anthropic')),
  add constraint workspace_provider_credentials_app_id_check check (
    (provider='meta' and app_id is not null and app_id ~ '^[0-9]{5,32}$')
    or (provider in ('scrapecreators','creatorcrawl','gemini','openai','anthropic') and app_id is null)
  );

create or replace function public.save_workspace_credential(wid uuid, provider_name text, app_identifier text, secret_value text)
returns void language plpgsql security definer set search_path='' as $$
declare existing uuid;
begin
  if not private.can_use_workspace_feature(wid,'integrations') then raise insufficient_privilege; end if;
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if provider_name is null or provider_name not in ('scrapecreators','creatorcrawl','meta','gemini','openai','anthropic')
    or secret_value is null or length(trim(secret_value)) not between 8 and 2048
    or (provider_name='meta' and (app_identifier is null or app_identifier !~ '^[0-9]{5,32}$'))
  then raise check_violation using message='Invalid provider credential'; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Credential request limit reached'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  select c.secret_id into existing from private.workspace_provider_credentials c
  where c.workspace_id=wid and c.provider=provider_name;
  if existing is null then
    existing:=vault.create_secret(trim(secret_value),null,'Marketing Portal provider credential',null);
  else
    perform vault.update_secret(existing,trim(secret_value),null,null,null);
  end if;
  insert into private.workspace_provider_credentials(workspace_id,provider,app_id,secret_id)
    values(wid,provider_name,case when provider_name='meta' then app_identifier end,existing)
    on conflict(workspace_id,provider) do update set app_id=excluded.app_id,updated_at=now();
end $$;

alter table private.workspace_signal_keywords add column ai_provider text not null default 'gemini'
  check (ai_provider in ('off','gemini','openai','anthropic'));

create function public.signal_ai_provider(wid uuid) returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select ai_provider from private.workspace_signal_keywords where workspace_id=wid),'gemini')
  where private.can_use_workspace_feature(wid,'integrations') and private.workspace_role(wid) in ('owner','admin')
$$;

create function public.set_signal_ai_provider(wid uuid,provider_name text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not private.can_use_workspace_feature(wid,'integrations')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  if provider_name in ('openai','anthropic') and not exists (
    select 1 from private.workspace_provider_credentials where workspace_id=wid and provider=provider_name
  ) then raise check_violation; end if;
  insert into private.workspace_signal_keywords(workspace_id,rules,ai_provider) values(wid,'{}',provider_name)
    on conflict(workspace_id) do update set ai_provider=excluded.ai_provider;
end $$;

revoke all on function public.signal_ai_provider(uuid),public.set_signal_ai_provider(uuid,text) from public,anon,authenticated;
grant execute on function public.signal_ai_provider(uuid),public.set_signal_ai_provider(uuid,text) to authenticated;

create or replace function public.worker_signal_classification(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with settings as (
    select coalesce(k.ai_provider,'gemini') as provider,coalesce(k.rules,'{}'::jsonb) as keywords
    from (values(wid)) w(id) left join private.workspace_signal_keywords k on k.workspace_id=w.id
  )
  select jsonb_build_object('provider',s.provider,'keywords',s.keywords,'key',(
    select v.decrypted_secret from private.workspace_provider_credentials c
    join vault.decrypted_secrets v on v.id=c.secret_id where c.workspace_id=wid and c.provider=s.provider
  )) from settings s
$$;

alter table private.signal_classifications drop constraint signal_classifications_classification_method_check,
  add constraint signal_classifications_classification_method_check
    check (classification_method in ('gemini-flash','safety-regex','keyword','openai-gpt','claude'));

-- Expand the existing ingester's method list while preserving its credit,
-- permission, and retry checks.
do $migration$
declare definition text; updated text;
begin
  select pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure) into definition;
  updated:=replace(definition,'''gemini-flash'',''safety-regex'',''keyword''',
    '''gemini-flash'',''safety-regex'',''keyword'',''openai-gpt'',''claude''');
  if definition=updated then raise exception 'Cannot extend the collection classification methods'; end if;
  execute updated;
end $migration$;

alter table public.campaigns
  add column meta_campaign_id text check(meta_campaign_id ~ '^[0-9]{1,32}$'),
  add column meta_account_id text check(meta_account_id ~ '^[0-9]{1,32}$'),
  add constraint campaign_meta_reference check ((meta_campaign_id is null)=(meta_account_id is null));
create unique index campaigns_meta_reference on public.campaigns(workspace_id,meta_campaign_id);
create index campaigns_workspace_dates on public.campaigns(workspace_id,starts_on desc nulls last,id);
grant select(meta_campaign_id,meta_account_id) on public.campaigns to authenticated;

create function public.change_campaign(wid uuid,cid uuid,operation text,
  label text,goal text,first_day date,last_day date)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.can_use_workspace_feature(wid,'campaigns')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin','manager') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  if operation='edit' then
    update public.campaigns set name=trim(label),objective=goal,starts_on=first_day,ends_on=last_day
      where workspace_id=wid and id=cid;
  elsif operation='start' then
    update public.campaigns set status='active' where workspace_id=wid and id=cid and status='planned';
  elsif operation='stop' then
    update public.campaigns set status='finished' where workspace_id=wid and id=cid and status in ('planned','active');
  else raise check_violation;
  end if;
  return found;
end $$;

create function public.import_meta_campaigns(wid uuid,actor_id uuid,pid uuid,account_id text,campaign_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare total integer;
begin
  perform 1 from public.workspace_members where workspace_id=wid and user_id=actor_id and role in ('owner','admin') for share;
  if not found or not private.workspace_feature_for(wid,actor_id,'campaigns')
    or not private.workspace_feature_for(wid,actor_id,'portfolio')
    or not private.workspace_feature_for(wid,actor_id,'projects') then raise insufficient_privilege; end if;
  if not exists(select 1 from public.projects where workspace_id=wid and id=pid) then raise foreign_key_violation; end if;
  if account_id is null or campaign_rows is null or jsonb_typeof(campaign_rows)<>'array'
    or jsonb_array_length(campaign_rows)>200 then raise check_violation; end if;
  insert into public.campaigns(workspace_id,project_id,meta_account_id,meta_campaign_id,name,objective,starts_on,ends_on,status)
    select wid,pid,account_id,c.external_id,c.name,c.objective,c.starts_on,c.ends_on,c.status
    from jsonb_to_recordset(campaign_rows) c(external_id text,name text,objective text,starts_on date,ends_on date,status text)
    on conflict(workspace_id,meta_campaign_id) do nothing;
  get diagnostics total=row_count;
  return total;
end $$;

revoke all on function public.change_campaign(uuid,uuid,text,text,text,date,date),
  public.import_meta_campaigns(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.change_campaign(uuid,uuid,text,text,text,date,date) to authenticated;
grant execute on function public.import_meta_campaigns(uuid,uuid,uuid,text,jsonb) to service_role;

alter table private.workspace_meta_credentials add column page_only boolean not null default false;

-- An OAuth renewal replaces the credential and starts Page selection afresh.
create function private.reset_meta_page_only() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.revision is distinct from old.revision then new.page_only:=false; end if;
  return new;
end $$;
create trigger reset_meta_page_only before update of revision on private.workspace_meta_credentials
for each row execute function private.reset_meta_page_only();

create or replace function public.get_meta_graph_token(wid uuid,actor_id uuid)
returns table(user_token text,revision uuid,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select v.decrypted_secret,c.revision,c.user_token_expires_at
  from private.workspace_meta_credentials c join vault.decrypted_secrets v on v.id=c.user_secret_id
  where c.workspace_id=wid and not c.page_only and private.workspace_feature_for(wid,actor_id,'portfolio') and exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor_id and m.role in ('owner','admin')
  )
$$;

create function public.connect_meta_page_credential(wid uuid,actor_id uuid,selected_id text,selected_name text,
  selected_token text,selected_ig_id text,selected_ig_name text)
returns void language plpgsql security definer set search_path='' as $$
declare current_revision uuid;
begin
  perform public.set_meta_graph_token(wid,actor_id,selected_token,null);
  select revision into strict current_revision from private.workspace_meta_credentials where workspace_id=wid;
  perform public.select_meta_page(wid,actor_id,current_revision,selected_id,selected_name,selected_token,selected_ig_id,selected_ig_name);
  update private.workspace_meta_credentials set page_only=true where workspace_id=wid;
end $$;

create function public.meta_refresh_credentials(wid uuid,lease uuid)
returns table(page_token text,user_token text,instagram_id text,instagram_name text,page_only boolean)
language sql stable security definer set search_path='' as $$
  select t.page_token,t.user_token,t.instagram_id,t.instagram_name,c.page_only
  from public.get_meta_page_tokens(wid,lease) t
  join private.workspace_meta_credentials c on c.workspace_id=wid
$$;
revoke all on function public.connect_meta_page_credential(uuid,uuid,text,text,text,text,text),
  public.meta_refresh_credentials(uuid,uuid) from public,anon,authenticated;
grant execute on function public.connect_meta_page_credential(uuid,uuid,text,text,text,text,text),
  public.meta_refresh_credentials(uuid,uuid) to service_role;

notify pgrst, 'reload schema';
