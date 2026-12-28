import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { checkContracts } from './check-contracts.mjs'

const dist = process.env.PORTAL_PGLITE_DIST ?? 'node_modules/@electric-sql/pglite/dist'
const load = file => import(pathToFileURL(resolve(dist,file)).href)
const [{PGlite},{pgcrypto},{pg_trgm}] = await Promise.all([
  load('index.js'),load('contrib/pgcrypto.js'),load('contrib/pg_trgm.js'),
])
const db=new PGlite({extensions:{pgcrypto,pg_trgm}})
const query = sql=>db.exec(sql)
await query(await readFile('tests/sql/bootstrap.sql','utf8'))
for(const name of (await readdir('supabase/migrations')).filter(s=>s.endsWith('.sql')).sort()){
  try {await query('begin;\n'+(await readFile('supabase/migrations/'+name,'utf8'))+'\ncommit;')}
  catch(error){ console.error(name,error.code,error.message,error.detail); await db.close();process.exit(1) }
}
console.log('Migration replay passed')

// Later migrations change parts of earlier functions, so this file is where their running text can be read and reviewed.
const listing='tests/sql/functions.sql'
const {rows:[{text}]}=await db.query(`select string_agg(pg_get_functiondef(p.oid)||';',E'\\n\\n' order by n.nspname collate "C",p.proname collate "C",
    pg_get_function_identity_arguments(p.oid) collate "C")||E'\\n' as text
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f'
    and not exists(select from pg_depend d where d.objid=p.oid and d.deptype='e')`)
if (process.argv.includes('--write')) await writeFile(listing,text)
else if (await readFile(listing,'utf8').catch(()=>'')!==text) {
  console.error('FAIL '+listing+' is not the running text. Write it again with: npm run test:sql -- --write')
  process.exitCode=1
}
await checkContracts(db)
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
