-- Service-only integration callbacks reauthorize the sponsoring user by ID.
-- Keep that check separate from the current-session predicate.
create function private.is_platform_admin_actor(actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and exists (
    select 1 from private.platform_administrators a where a.user_id=actor
  )
$$;
revoke all on function private.is_platform_admin_actor(uuid) from public,anon,authenticated,service_role;

create or replace function private.is_platform_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select private.is_platform_admin_actor((select auth.uid()))
$$;

create function private.lock_meta_operator(wid uuid,actor uuid)
returns void language plpgsql set search_path='' as $$
begin
  perform 1 from private.platform_administrators a
    join public.workspaces w on w.id=wid where a.user_id=actor for key share of w for share of a;
  if not found then
    perform 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin') for share;
    if not found then raise insufficient_privilege; end if;
  end if;
end $$;
revoke all on function private.lock_meta_operator(uuid,uuid) from public,anon,authenticated,service_role;


create or replace function private.workspace_feature_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select case
    when not coalesce(feature_name=any(private.workspace_feature_names()),false) then false
    when private.is_platform_admin_actor(actor)
      and exists(select 1 from public.workspaces w where w.id=wid) then true
    else coalesce((
      select case
        when m.role='owner' then true
        when r.id is not null then feature_name=any(r.features)
        when feature_name='staff' and m.role<>'admin' then false
        else coalesce((o.settings->>feature_name)::boolean, case
          when feature_name='listening' then m.role='admin'
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          when feature_name in ('portfolio','reports') then m.role in ('admin','md')
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          else true
        end)
      end
      from public.workspace_members m
      left join private.workspace_custom_roles r on r.workspace_id=m.workspace_id and r.id=m.custom_role_id
      left join private.workspace_feature_overrides o on o.workspace_id=m.workspace_id and o.user_id=m.user_id
      where m.workspace_id=wid and m.user_id=actor
    ),false)
  end
$$;

create or replace function private.workspace_feature_write_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_feature_for(wid,actor,feature_name) and (
    private.is_platform_admin_actor(actor) or exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.access_level<>'view'
    )
  )
$$;

create or replace function private.is_listening_member(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select (private.is_platform_admin_actor(member) and exists (
    select 1 from public.workspaces w where w.id=wid
  )) or exists (
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member
      and (m.role in ('owner','admin') or (m.department_code='DG' and m.role in ('head','manager','lead','analyst')))
  )
$$;

create or replace function public.set_meta_graph_token(wid uuid, actor_id uuid, long_lived_token text, expires_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare saved private.workspace_meta_credentials;
begin
  perform 1 from public.workspaces w where w.id=wid for key share;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  perform private.lock_meta_operator(wid,actor_id);
  if long_lived_token is null or length(long_lived_token) not between 8 and 8192
    or (expires_at is not null and expires_at<=now()) then raise check_violation; end if;
  select * into saved from private.workspace_meta_credentials c where c.workspace_id=wid;
  if saved.user_secret_id is null then
    saved.user_secret_id:=vault.create_secret(long_lived_token,null,'Jupiter Meta User token',null);
  else
    perform vault.update_secret(saved.user_secret_id,long_lived_token,null,null,null);
    delete from vault.secrets where id=saved.page_secret_id;
  end if;
  insert into private.workspace_meta_credentials as c(workspace_id,user_secret_id,user_token_expires_at)
    values(wid,saved.user_secret_id,expires_at)
    on conflict(workspace_id) do update set revision=excluded.revision,
      user_token_expires_at=excluded.user_token_expires_at,page_secret_id=null;
  update public.meta_portfolios p set status='ready',last_attempt=null,claim=null
    where p.workspace_id=wid and p.origin='graph';
end $$;

create or replace function public.get_meta_graph_token(wid uuid,actor_id uuid)
returns table(user_token text,revision uuid,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select v.decrypted_secret,c.revision,c.user_token_expires_at
  from private.workspace_meta_credentials c join vault.decrypted_secrets v on v.id=c.user_secret_id
  where c.workspace_id=wid and not c.page_only and private.workspace_feature_for(wid,actor_id,'portfolio') and (
    private.is_platform_admin_actor(actor_id) or exists (
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor_id and m.role in ('owner','admin')
    )
  )
$$;

create or replace function public.select_meta_page(wid uuid,actor_id uuid,authorization_revision uuid,
  selected_id text,selected_name text,selected_token text,selected_ig_id text,selected_ig_name text)
returns void language plpgsql security definer set search_path='' as $$
declare saved private.workspace_meta_credentials;
begin
  perform 1 from public.workspaces w where w.id=wid for key share;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  perform private.lock_meta_operator(wid,actor_id);
  if selected_token is null or length(selected_token) not between 8 and 8192 then raise check_violation; end if;
  select * into saved from private.workspace_meta_credentials c
    where c.workspace_id=wid and c.revision=authorization_revision
      and (c.user_token_expires_at is null or c.user_token_expires_at>now());
  if saved.workspace_id is null then raise sqlstate 'PT409' using message='Meta authorization changed'; end if;
  if saved.page_secret_id is null then
    saved.page_secret_id:=vault.create_secret(selected_token,null,'Jupiter Meta Page token',null);
  else
    perform vault.update_secret(saved.page_secret_id,selected_token,null,null,null);
  end if;
  update private.workspace_meta_credentials c set page_secret_id=saved.page_secret_id where c.workspace_id=wid;
  insert into public.meta_portfolios as p(workspace_id,page_id,page_name,instagram_id,instagram_name)
    values(wid,selected_id,selected_name,selected_ig_id,selected_ig_name)
    on conflict(workspace_id) do update set page_id=excluded.page_id,page_name=excluded.page_name,
      origin='graph',instagram_id=excluded.instagram_id,instagram_name=excluded.instagram_name,
      last_attempt=null,claim=null,status='ready',
      facebook_comments=case when p.origin='graph' and p.page_id=excluded.page_id then p.facebook_comments else '[]'::jsonb end,
      instagram_comments=case when p.origin='graph' and p.page_id=excluded.page_id and p.instagram_id=excluded.instagram_id
        then p.instagram_comments else '[]'::jsonb end;
end $$;

create or replace function public.import_meta_campaigns(wid uuid,actor_id uuid,pid uuid,account_id text,campaign_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare total integer;
begin
  perform private.lock_meta_operator(wid,actor_id);
  if not private.workspace_feature_for(wid,actor_id,'campaigns')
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

create or replace function private.ai_category_access(wid uuid,actor uuid,record_kind text) returns boolean
language sql stable set search_path='' as $$
  select case record_kind
    when 'competitor' then private.workspace_feature_write_for(wid,actor,'listening') and private.is_listening_member(wid,actor)
    when 'campaign' then private.workspace_feature_write_for(wid,actor,'campaigns') and (
      private.is_platform_admin_actor(actor) or exists (
        select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor
          and m.role in ('owner','admin','manager')
      )
    )
    else false end
$$;
