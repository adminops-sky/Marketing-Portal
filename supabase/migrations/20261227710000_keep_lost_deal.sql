-- Closing a lead as lost keeps the deal's value, currency and expected date, and adds the reason.
-- The stage menu already does this. The "Close as lost" form replaced the whole deal with the reason.
set local lock_timeout='4s';

do $$
declare fn regprocedure:='private.crm_save_deal(private.crm_change,jsonb)'; body text:=pg_get_functiondef(fn);
  before_text text:=$q$  w.lead.deal:=jsonb_build_object('value',nullif(cmd->>'value','')::numeric,'currency',cmd->>'currency','expected',nullif(cmd->>'expected','')::date,'reason',cmd->>'reason');$q$;
begin
  if strpos(body,before_text)=0 then raise exception '% changed',fn; end if;
  execute replace(body,before_text,$q$  w.lead.deal:=case when op='lost' then coalesce((w.lead).deal,'{}')||jsonb_build_object('reason',cmd->>'reason')
    else jsonb_build_object('value',nullif(cmd->>'value','')::numeric,'currency',cmd->>'currency','expected',nullif(cmd->>'expected','')::date,'reason',cmd->>'reason') end;$q$);
end $$;
