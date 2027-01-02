begin;
-- Deep search reads one page after the other, and each page is a search of its own. Twelve a minute would stop it at once, so a search
-- counts among the 60 changes a person can make in a minute. Collections keep their twelve. The daily and monthly credit limits stay as they are.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

select pg_temp.patch('private.limit_enqueue()',$q$new.workspace_id,'queue')$q$,$q$new.workspace_id,case when new.source_id is null then 'mutation' else 'queue' end)$q$);
commit;
