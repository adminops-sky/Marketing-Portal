begin;
-- An export of the old CRM comes in as it is.
-- 1. Tags of an import are kept, with the same limits as tags that are added by hand.
-- 2. A date that a person brings in with a file has no time zone: it is Cairo time, and 05/06/2026 is the 5th of June.
--    Dates with their own zone do not change, and website forms and other senders are read as before.
-- 3. A profile field of the type date is saved as a date, in whatever way it was written.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  'metadata jsonb; changes jsonb;','metadata jsonb; changes jsonb; tagging private.crm_change;');
-- Only an administrator imports older leads, so their tags may be new. Forms and other senders cannot add any.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  $a$        if issue is not null then raise sqlstate 'P1001'; end if;$a$,
  $b$        if hist and jsonb_typeof(item->'tags')='array' and item->'tags'<>'[]' then
          if jsonb_array_length(item->'tags')>20 or exists(select from jsonb_array_elements_text(item->'tags') x where length(btrim(x))>50)
            then raise check_violation using message='Use up to 20 tags of up to 50 characters each'; end if;
          tagging.wid:=wid; tagging.actor:=auth.uid(); tagging.viewer:='{"permissions":["edit_team"]}'; tagging.lead.id:=lid;
          perform private.crm_tag_lead(tagging,jsonb_build_object('add',item->'tags'));
        end if;
        if issue is not null then raise sqlstate 'P1001'; end if;$b$);
-- A repeat that joins a lead brings its tags too.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  $a$if asked is null then issue:='Joined an open lead'; end if;$a$,
  $b$if asked is null then issue:='Joined an open lead'; end if;
      if hist and jsonb_typeof(item->'tags')='array' and item->'tags'<>'[]' then
        tagging.wid:=wid; tagging.actor:=auth.uid(); tagging.viewer:='{"permissions":["edit_team"]}'; tagging.lead.id:=lid;
        perform private.crm_tag_lead(tagging,jsonb_build_object('add',item->'tags'));
      end if;$b$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  $a$begin
  if jsonb_typeof(item) is distinct from 'object' or$a$,
  $b$begin
  -- Ends with this function, like the settings it replaces.
  if auth.uid() is null then perform set_config('TimeZone','UTC',true),set_config('DateStyle','ISO, MDY',true); end if;
  if jsonb_typeof(item) is distinct from 'object' or$b$);
alter function private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid) set timezone='Africa/Cairo';
alter function private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid) set datestyle='ISO, DMY';
-- A person decides a waiting row later, so its dates wait as dates.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  $a$item||jsonb_build_object('interest',interest_arg,'received',received) end,issue$a$,
  $b$item||jsonb_build_object('interest',interest_arg,'received',received,'fields',(
            select coalesce(jsonb_object_agg(c.key,case when f->>'type'='date' then to_jsonb((c.value#>>'{}')::date) else c.value end),'{}')
              from jsonb_each(typed) c left join jsonb_array_elements(cfg->'fields') f on f->>'id'=c.key)) end,issue$b$);
-- A workspace whose list of tags filled up meanwhile can still decide the row, without its new tags.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$a$    typed:=changes;
$a$,$b$    typed:=changes;
    if asked is not null and item ? 'tags' and (select count(*) from private.tags where workspace_id=wid)>=500 then
      item:=jsonb_set(item,'{tags}',(select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements_text(item->'tags') x
        where exists(select from private.tags t where t.workspace_id=wid and lower(t.name)=lower(btrim(x)))));
    end if;
$b$);
select pg_temp.patch('private.crm_profile(uuid,uuid,jsonb,jsonb,jsonb)',$q$    if f->>'target'='contact' then individual:=$q$,
  $q$    if f->>'type'='date' and val not in ('null'::jsonb,'""'::jsonb) then val:=to_jsonb((val#>>'{}')::date); end if;
    if f->>'target'='contact' then individual:=$q$);
commit;
