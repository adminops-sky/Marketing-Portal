set local lock_timeout='5s';

-- Allow private delivery without changing issuer authorization or verified-recipient redemption.
do $migration$
declare
  definition text := pg_get_functiondef('private.issue_staff_invitation(uuid,text,text,text,text,text,uuid,boolean)'::regprocedure);
  legacy_guard constant text := 'if not send_email or department is not null then raise insufficient_privilege; end if;';
  private_delivery_guard constant text := 'if department is not null then raise insufficient_privilege; end if;';
begin
  if length(definition)-length(replace(definition,legacy_guard,'')) <> length(legacy_guard) then
    raise exception 'Unexpected staff invitation delivery guard';
  end if;
  execute replace(definition,legacy_guard,private_delivery_guard);
end $migration$;
