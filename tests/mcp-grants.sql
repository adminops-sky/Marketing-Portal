-- Synthetic workspace owner. Change consent between calls without changing the OAuth claims.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  wid uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  resource text := 'https://fixture.test/api/mcp';
  client text := 'fixture-client';
  claims text := jsonb_build_object('client_id',client,'aud',resource)::text;
  request jsonb := '{"name":"Granted project"}';
  invalid text;
begin
  insert into auth.users(id,email,email_confirmed_at) values(actor,'owner@mcp.fixture.test',now());
  update private.account_approvals set approved_at=now() where user_id=actor;
  insert into public.organizations(id,name) values(wid,'Connector fixture');
  insert into public.workspaces(id,organization_id,name) values(wid,wid,'Shared'),(other,wid,'Other');
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,actor,'owner'),(other,actor,'owner');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  perform public.grant_agent_workspace_access(wid,client,resource,true);

  foreach invalid in array array[
    jsonb_build_object('client_id',client,'aud','https://other.test/api/mcp')::text,
    jsonb_build_object('client_id','another-client','aud',resource)::text
  ] loop
    perform set_config('request.jwt.claims',invalid,true);
    begin
      perform public.read_agent_workspace(resource,wid,'projects');
      raise exception 'Connector read accepted mismatched claims';
    exception when insufficient_privilege then null; end;
    begin
      perform public.agent_workspace_operation(resource,wid,'create_project',request);
      raise exception 'Connector write accepted mismatched claims';
    exception when insufficient_privilege then null; end;
  end loop;

  perform set_config('request.jwt.claims',claims,true);
  begin
    perform public.agent_workspace_operation(resource,other,'create_project',request);
    raise exception 'A workspace membership alone allowed a write without consent';
  exception when insufficient_privilege then null; end;
  begin
    perform public.agent_workspace_operation(resource,wid,'unsupported',request);
    raise exception 'Unknown operation accepted';
  exception when check_violation then null; end;

  perform public.agent_workspace_operation(resource,wid,'create_project',request);
  perform set_config('request.jwt.claims','{}',true);
  perform public.set_agent_workspace_management(wid,client,resource,false);
  perform set_config('request.jwt.claims',claims,true);
  if public.read_agent_workspace(resource,wid,'projects')#>>'{0,name}' is distinct from request->>'name'
    then raise exception 'Management revocation damaged the existing read grant'; end if;
  begin
    perform public.agent_workspace_operation(resource,wid,'create_project',request);
    raise exception 'Write remained possible after management revocation';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims','{}',true);
  perform public.revoke_agent_workspace(wid,client,resource);
  perform set_config('request.jwt.claims',claims,true);
  if public.read_agent_workspace(resource,null,'workspaces') is distinct from '[]'::jsonb
    then raise exception 'Workspace still listed after grant revocation'; end if;
  begin
    perform public.read_agent_workspace(resource,wid,'projects');
    raise exception 'Read remained possible after grant revocation';
  exception when insufficient_privilege then null; end;
  reset role;
end $$;
rollback;
