\set ON_ERROR_STOP on
begin;
select demo.ident('ws',1) as wid,demo.ident('person',1,1) as owner_id \gset
set local request.jwt.claim.sub=:'owner_id';
set local role authenticated;
prepare choices as select id,title,project_id from public.tasks where workspace_id=:'wid'
  and status<>'cancelled' order by due_on nulls last,id limit 25;
explain (analyze,buffers) execute choices;
explain (analyze,buffers) execute choices;
reset role;
create index if not exists tasks_workspace_due_id on public.tasks(workspace_id,due_on,id);
set local role authenticated;
explain (analyze,buffers) execute choices;
explain (analyze,buffers) execute choices;
rollback;
