-- Changing many leads is one request. It used to be one request for each lead, and it stopped after 60 a minute.
set local lock_timeout='4s';

-- The single change is cut in two: its checks and work, and the count of 60 changes a minute.
do $$ declare body text:=pg_get_functiondef('private.crm_command(uuid,uuid,jsonb)'::regprocedure);
  counted constant text:=$q$  if private.crm_context(wid) is not null and not exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2)
    and not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
$q$;
begin
  if (length(body)-length(replace(body,counted,'')))/length(counted)<>1 or (length(body)-length(replace(body,'private.crm_command(','')))/length('private.crm_command(')<>1
    then raise exception 'crm_command changed'; end if;
  execute replace(replace(body,counted,''),'private.crm_command(','private.crm_checked_command(');
end $$;
create or replace function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if private.crm_context(wid) is not null and not exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2)
    and not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  return private.crm_checked_command(wid,token,cmd);
end $$;

-- Returns the refused changes with their place in the list. The others are saved.
create function private.crm_commands(wid uuid,cmds jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare refused jsonb:='[]'; item jsonb; place bigint; code text; message text;
begin
  if private.crm_context(wid) is null then raise insufficient_privilege; end if;
  if jsonb_typeof(cmds) is distinct from 'array' then raise check_violation; end if;
  if jsonb_array_length(cmds) not between 1 and 100 then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  for item,place in select value,ordinality-1 from jsonb_array_elements(cmds) with ordinality loop
    begin
      if coalesce(item->>'kind','') not in ('transfer','move','rating','tags','deal') then raise check_violation; end if;
      perform private.crm_checked_command(wid,gen_random_uuid(),item);
    exception when others then
      get stacked diagnostics code=returned_sqlstate,message=message_text;
      refused:=refused||jsonb_build_object('n',place,'code',code,'message',message);
    end;
  end loop;
  return refused;
end $$;
create function public.crm_commands(wid uuid,cmds jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.crm_commands(wid,cmds) $$;
revoke all on function private.crm_checked_command(uuid,uuid,jsonb),private.crm_commands(uuid,jsonb),public.crm_commands(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.crm_commands(uuid,jsonb),public.crm_commands(uuid,jsonb) to authenticated;
