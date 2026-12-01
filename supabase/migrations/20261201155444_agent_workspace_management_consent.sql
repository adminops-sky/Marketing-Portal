set local lock_timeout = '5s';

alter table private.agent_workspace_grants add column management_enabled boolean not null default false;

create function private.agent_management_allowed(wid uuid, actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.account_is_approved(actor)
    and exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin')
    )
    and coalesce(private.effective_workspace_access(wid,actor)='full',false)
    and private.workspace_feature_for(wid,actor,'integrations')
$$;

create function private.require_agent_management(resource text, wid uuid, feature text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); client text:=private.oauth_client();
begin
  if client is null or not private.matches_mcp_resource(resource) then raise insufficient_privilege; end if;
  perform 1 from private.agent_workspace_grants g join public.workspace_members m
    on m.workspace_id=g.workspace_id and m.user_id=g.user_id
  where g.user_id=actor and g.workspace_id=wid and g.oauth_client_id=client and g.resource_uri=resource
    and g.expires_at>now() and g.management_enabled and m.role in ('owner','admin')
  for share of g,m;
  if not found or not private.agent_management_allowed(wid,actor)
    or not private.workspace_feature_write_for(wid,actor,feature)
    or (feature='listening' and not private.is_listening_member(wid,actor)) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429';
  end if;
  return actor;
end $$;

create or replace function public.grant_agent_workspace(wid uuid,client_identifier text,resource text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if private.oauth_client() is not null or not private.account_is_approved(actor)
    or not private.can_use_workspace_feature(wid,'integrations') then raise insufficient_privilege; end if;
  if resource is null or resource !~ '^https?://[^/?#]+/api/mcp$' then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'credential') then
    raise sqlstate 'PT429' using message='Connector authorization limit reached';
  end if;
  insert into private.agent_workspace_grants(user_id,workspace_id,oauth_client_id,resource_uri,expires_at)
    values(actor,wid,client_identifier,resource,now()+interval '90 days')
  on conflict(user_id,workspace_id,oauth_client_id,resource_uri) do update
    set expires_at=excluded.expires_at, report_access='none', management_enabled=false;
end $$;

create function private.set_agent_workspace_management(wid uuid,client_identifier text,resource text,enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if private.oauth_client() is not null or not private.account_is_approved(actor) then raise insufficient_privilege; end if;
  if enabled is null then raise check_violation; end if;
  if enabled and not private.agent_management_allowed(wid,actor) then raise insufficient_privilege; end if;
  update private.agent_workspace_grants g set management_enabled=enabled
  where g.user_id=actor and g.workspace_id=wid and g.oauth_client_id=client_identifier
    and g.resource_uri=resource and g.expires_at>now();
  if not found then raise no_data_found; end if;
end $$;

create function private.grant_agent_workspace_access(wid uuid,client_identifier text,resource text,management boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if management is null then raise check_violation; end if;
  perform public.grant_agent_workspace(wid,client_identifier,resource);
  if management then perform private.set_agent_workspace_management(wid,client_identifier,resource,true); end if;
end $$;

create function private.agent_workspace_access(wid uuid)
returns table(oauth_client_id text,resource_uri text,expires_at timestamptz,management_enabled boolean)
language sql stable security definer set search_path='' as $$
  select g.oauth_client_id,g.resource_uri,g.expires_at,g.management_enabled
  from private.agent_workspace_grants g
  where g.workspace_id=wid and g.user_id=(select auth.uid()) and g.expires_at>now()
    and private.can_use_workspace_feature(wid,'integrations')
  order by g.expires_at desc,g.oauth_client_id,g.resource_uri limit 20
$$;

create function public.grant_agent_workspace_access(wid uuid,client_identifier text,resource text,management boolean)
returns void language sql security invoker set search_path='' as $$
  select private.grant_agent_workspace_access(wid,client_identifier,resource,management)
$$;
create function public.set_agent_workspace_management(wid uuid,client_identifier text,resource text,enabled boolean)
returns void language sql security invoker set search_path='' as $$
  select private.set_agent_workspace_management(wid,client_identifier,resource,enabled)
$$;
create function public.agent_workspace_access(wid uuid)
returns table(oauth_client_id text,resource_uri text,expires_at timestamptz,management_enabled boolean)
language sql stable security invoker set search_path='' as $$
  select * from private.agent_workspace_access(wid)
$$;

revoke all on function private.agent_management_allowed(uuid,uuid),private.require_agent_management(text,uuid,text),
  private.grant_agent_workspace_access(uuid,text,text,boolean),public.grant_agent_workspace_access(uuid,text,text,boolean),
  private.set_agent_workspace_management(uuid,text,text,boolean),public.set_agent_workspace_management(uuid,text,text,boolean),
  private.agent_workspace_access(uuid),public.agent_workspace_access(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.grant_agent_workspace_access(uuid,text,text,boolean),public.grant_agent_workspace_access(uuid,text,text,boolean),
  private.set_agent_workspace_management(uuid,text,text,boolean),public.set_agent_workspace_management(uuid,text,text,boolean),
  private.agent_workspace_access(uuid),public.agent_workspace_access(uuid) to authenticated;

notify pgrst,'reload schema';
