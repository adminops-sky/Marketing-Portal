import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const dist = process.env.PORTAL_PGLITE_DIST
if (!dist) throw new Error('Set PORTAL_PGLITE_DIST to a locally available PGlite dist directory.')
const load = file => import(pathToFileURL(resolve(dist,file)).href)
const [{PGlite},{pgcrypto},{pg_trgm}] = await Promise.all([
  load('index.js'),load('contrib/pgcrypto.js'),load('contrib/pg_trgm.js'),
])
const db=new PGlite({extensions:{pgcrypto,pg_trgm}})
const query = sql=>db.exec(sql)
await query(`
create role authenticator nologin;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon,authenticated,service_role;
create schema extensions;
create extension pgcrypto with schema extensions;
create schema vault;
create table vault.secrets(id uuid primary key default gen_random_uuid(),name text,secret text);
create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
create function vault.create_secret(secret text, name text, description text, key_id uuid) returns uuid
language sql as 'insert into vault.secrets(secret,name) values ($1,$2) returning id';
create function vault.update_secret(id uuid, secret text, name text, description text, key_id uuid) returns void
language sql as 'update vault.secrets set secret=$2 where id=$1';
create table auth.users(
  id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}',
  raw_app_meta_data jsonb default '{}', email_confirmed_at timestamptz, encrypted_password text, invited_at timestamptz,
  created_at timestamptz default now(), updated_at timestamptz default now(), last_sign_in_at timestamptz,
  banned_until timestamptz, deleted_at timestamptz
);
create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id), created_at timestamptz default now(), oauth_client_id uuid, not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),'')::jsonb,'{}'::jsonb) $$;
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),auth.jwt()->>'role') $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt()->>'email' $$;
alter default privileges in schema public grant select,insert,update,delete,truncate,references,trigger on tables to anon,authenticated,service_role;
alter default privileges in schema public grant usage,select,update on sequences to anon,authenticated,service_role;
`)
for(const name of (await readdir('supabase/migrations')).filter(s=>s.endsWith('.sql')).sort()){
  try {await query('begin;\n'+(await readFile('supabase/migrations/'+name,'utf8'))+'\ncommit;')}
  catch(error){ console.error(name,error.code,error.message,error.detail); await db.close();process.exit(1) }
}
console.log('Migration replay passed')
async function fixtureSql(path) {
  const source = await readFile(path,'utf8')
  const lines = source.split('\n')
  return (await Promise.all(lines.map(line=>{
    const include = line.match(/^\\ir\s+([^\s]+)$/)
    if (include) return fixtureSql(resolve(dirname(path),include[1]))
    if (line.startsWith('\\set ')) return ''
    return line
  }))).join('\n')
}
const standalone = ['google-report-scope.sql','management-advisor-scope.sql','notification-topics-scope.sql','platform-user-log-visibility.sql']
for (const name of (await readdir('tests')).filter(file=>file.endsWith('.sql')).sort()) {
  const temporary = standalone.includes(name) ? new PGlite({extensions:{pgcrypto,pg_trgm}}) : null
  const conn = temporary ?? db
  try {
    const sql = await fixtureSql('tests/'+name)
    await conn.exec(sql)
    console.log('PASS',name)
  } catch(error) {
    console.error('FAIL',name,error.code,error.message,error.detail,error.where)
    await conn.exec('rollback; reset role')
    process.exitCode=1
  } finally {
    if (temporary) await temporary.close()
  }
}

if (process.env.SEARCH_BENCH === '1') {
  const fixture = (await readFile('tests/search-scope.sql','utf8')).split('set local role authenticated;')[0]
  await query(fixture)
  await query(`
  insert into public.tasks(workspace_id,project_id,created_by,assignee,title,status)
  select 'c7300000-0000-4000-8000-000000000001','c7400000-0000-4000-8000-000000000001',
    'c7100000-0000-4000-8000-000000000002',
    case when n%2=0 then 'c7100000-0000-4000-8000-000000000001'::uuid else 'c7100000-0000-4000-8000-000000000002'::uuid end,
    case when n%9=0 then 'Launch task ' else 'Other task ' end||n,'todo'
  from generate_series(1,3000) n;
  analyze public.tasks;
  set local role authenticated;
  set local request.jwt.claim.sub='c7100000-0000-4000-8000-000000000001';
  `)
  const statement = "select * from public.portal_search_entities('c7300000-0000-4000-8000-000000000001','launch','all',20,0)"
  for (let i=0;i<5;i++) await db.query(statement)
  const timings=[]
  for (let i=0;i<25;i++){const start=performance.now(); await db.query(statement);timings.push(performance.now()-start)}
  timings.sort((a,b)=>a-b)
  console.log('Search local p50/p95 ms',timings[12].toFixed(2),timings[23].toFixed(2))
  const plan=await db.query("explain (analyze,costs off,summary off) select id,title from public.tasks where workspace_id='c7300000-0000-4000-8000-000000000001' and lower(title) like '%launch%' and assignee=auth.uid() and status<>'cancelled' limit 20")
  console.log(plan.rows.map(row=>row['QUERY PLAN']).slice(0,5).join('\n'))
  await query('rollback')
}
await db.close()
