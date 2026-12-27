-- One rating per lead.
-- The Rating field of the forms and imports (26 December) and the rating of the leads list (27 December) become the same value.
-- The field stays, because new leads, imports and other systems set the rating through it.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Leads that have a rating in one place only get it in the other. Where the two differ, the rating of the leads list stays.
update public.crm_lead_records set rating=replace(lower(fields->>'rating'),' ','_')
  where rating is null and fields->>'rating' in ('Hot','Qualified','Warm','Not Qualified','Cold');
update public.crm_lead_records set fields=fields||jsonb_build_object('rating',initcap(replace(rating,'_',' ')))
  where rating is not null and fields->>'rating' is distinct from initcap(replace(rating,'_',' '));

-- 2. From now on a change to one changes the other.
create function private.crm_one_rating() returns trigger language plpgsql set search_path='' as $$
declare answer text:=replace(lower(new.fields->>'rating'),' ','_');
begin
  if new.rating is not distinct from old.rating then
    -- A choice that a workspace had added itself is no rating. It stays in the field.
    if answer not in ('','hot','qualified','warm','not_qualified','cold') then return new; end if;
    new.rating:=nullif(answer,'');
  end if;
  new.fields:=(new.fields-'rating')||jsonb_strip_nulls(jsonb_build_object('rating',initcap(replace(new.rating,'_',' '))));
  return new;
end $$;
revoke all on function private.crm_one_rating() from public,anon,authenticated,service_role;
create trigger crm_one_rating before insert or update of fields,rating on public.crm_lead_records
  for each row execute function private.crm_one_rating();

-- 3. Saving the form keeps the rating that was just chosen in it.
select pg_temp.patch('private.crm_save_profile(private.crm_change,jsonb)',$q$w.rules,w.filled);$q$,$q$w.rules,w.filled);
  w.lead.rating:=(select l.rating from public.crm_lead_records l where l.workspace_id=w.wid and l.id=(w.lead).id);$q$);

-- 4. The field can be renamed, restricted or archived, but its five choices are fixed.
select pg_temp.patch('private.crm_publish(uuid,jsonb,jsonb)',$q$  for pl in select * from jsonb_array_elements(cfg->'pipelines') loop$q$,
$q$  if exists(select from jsonb_array_elements(prev->'fields') old,jsonb_array_elements(cfg->'fields') f2
    where old->>'id'='rating' and f2->>'id'='rating' and f2->'choices' is distinct from old->'choices') then
    raise check_violation using message='The choices of the Rating field cannot change'; end if;
  for pl in select * from jsonb_array_elements(cfg->'pipelines') loop$q$);
