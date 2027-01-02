begin;
-- The selection bar can also give away leads that wait for a decision. Each one is still decided through its own request, with all its checks.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

select pg_temp.patch('private.crm_commands(uuid,jsonb)',$q$'deal') then raise check_violation; end if;
      perform private.crm_checked_command(wid,gen_random_uuid(),item);$q$,$q$'deal','resolve') then raise check_violation; end if;
      if item->>'kind'='resolve' then
        -- The same locks, in the same order, as the form in Needs review.
        perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
        perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
        -- One choice serves several leads. The history of a lead that needed no pipeline must not name one.
        perform private.crm_routing_action(wid,case when exists(select from private.crm_assignment_reviews
          where workspace_id=wid and id=(item->>'id')::uuid and choose_pipeline) then item else item-'pipeline' end);
      else
        perform private.crm_checked_command(wid,gen_random_uuid(),item);
      end if;$q$);
-- Several requests get one answer, so the chosen person can already have one of the leads.
select pg_temp.patch('private.crm_routing_action(uuid,jsonb)',$q$    if approving then
$q$,$q$    if approving then
      if target=l.owner_id then raise check_violation using message='This person already has the lead'; end if;
$q$);
commit;
