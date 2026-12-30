// Local test database for `npm run dev:test`. The real migrations, functions and row security run in memory (PGlite)
// behind the few Auth and REST calls the portal makes. It listens on this computer only and forgets everything on exit.
import { createHmac, randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { storage } from './storage.mjs'

const port=Number(process.env.PORTAL_LOCAL_PORT ?? 54338)
const password=process.env.PORTAL_LOCAL_PASSWORD
const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY
if (!password || !serviceKey) throw Error('Start this server with npm run dev:test.')

// Dates stay text, as in the real API.
const db=new PGlite({extensions:{pgcrypto,pg_trgm},parsers:{1082:value=>value}})
await db.exec(await readFile('tests/sql/bootstrap.sql','utf8'))
for (const file of (await readdir('supabase/migrations')).filter(name=>name.endsWith('.sql')).sort()) {
  await db.exec('begin;\n'+await readFile('supabase/migrations/'+file,'utf8')+'\ncommit;')
}
// seed.sql is written for psql. Its safety checks concern a native server, so only the data part runs here.
await db.exec("create schema demo; create table demo.manifest(profile text,root text,seeded_at timestamptz,cluster_id text); insert into demo.manifest(profile) values('realistic')")
let seed=(await readFile('tests/seed/seed.sql','utf8')).split('\\if :first_run\n')[1].split('\n\\endif')
seed=seed[0].replace('\\ir operations.sql',await readFile('tests/seed/operations.sql','utf8'))+seed[1]
await db.exec("begin; set local timezone='Africa/Cairo';\n"+seed.replaceAll(":'profile'","'realistic'"))
await db.exec(await readFile('tests/local/demo.sql','utf8')).catch(error=>{ throw Error('demo.sql: '+error.message+' at '+(error.position ?? error.where ?? error.detail)) })

// The online portal runs this job every minute: leads nobody called, and reminders.
setInterval(()=>void db.query('select public.process_crm_deadlines()').catch(error=>console.error('CRM job:',error.message)),60_000)

const people=(await db.query(`select a.id,a.email,a.created_at,a.email_confirmed_at,a.raw_user_meta_data user_metadata,s.id session_id
  from auth.users a join auth.sessions s on s.user_id=a.id where a.email like '%@portal.example.test'`)).rows
// The key lasts for one `npm run dev:test`, so a reload of the test data keeps people signed in.
const secret=serviceKey, refresh=new Map()
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
const sign=body=>createHmac('sha256',secret).update(body).digest('base64url')
function login({session_id,...person}) {
  const user={...person,aud:'authenticated',role:'authenticated',app_metadata:{}}
  const now=Math.floor(Date.now()/1000), refresh_token=randomBytes(24).toString('hex')
  const body=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:user.id,email:user.email,role:user.role,aud:user.aud,session_id,
    iat:now,exp:now+3600,user_metadata:user.user_metadata})
  refresh.set(refresh_token,person.email)
  return {access_token:body+'.'+sign(body),token_type:'bearer',expires_in:3600,expires_at:now+3600,refresh_token,user}
}
function claims(req) {
  const token=req.headers.authorization?.replace('Bearer ','') ?? ''
  if (token===serviceKey) return {role:'service_role'}
  const [head,body,signature]=token.split('.')
  if (!signature || sign(head+'.'+body)!==signature) return {role:'anon'}
  const data=JSON.parse(Buffer.from(body,'base64url'))
  return data.exp>Date.now()/1000 ? data : {role:'anon'}
}

const name=text=>{ if (!/^[a-z_]\w*$/i.test(text)) throw Error('Unsupported name '+text); return '"'+text+'"' }
const quote=value=>"'"+String(value).replaceAll("'","''")+"'"
// Split on commas outside parentheses and quotes.
function split(text) {
  const parts=['']; let depth=0, quoted=false
  for (const char of text) {
    if (char==='"') quoted=!quoted
    if (!quoted) depth+=char==='(' ? 1 : char===')' ? -1 : 0
    if (char===',' && !depth && !quoted) parts.push('')
    else parts[parts.length-1]+=char
  }
  return parts.filter(Boolean)
}
const operators={eq:'=',neq:'<>',gt:'>',gte:'>=',lt:'<',lte:'<=',cs:'@>',cd:'<@',ilike:'ilike',like:'like',match:'~'}
function condition(alias,column,expression) {
  const at=expression.indexOf('.'), op=expression.slice(0,at), value=expression.slice(at+1), field=alias+'.'+name(column)
  if (op==='not') return 'not ('+condition(alias,column,value)+')'
  if (op==='is') return field+' is '+(['null','true','false'].includes(value) ? value : 'unknown')
  if (op==='in') return field+' in ('+(split(value.slice(1,-1)).map(item=>quote(item.replace(/^"|"$/g,''))).join(',') || 'null')+')'
  if (!operators[op]) throw Error('Unsupported filter '+op)
  return field+' '+operators[op]+' '+quote(op.includes('like') ? value.replaceAll('*','%') : value)
}
function anyOf(alias,text) {
  return '('+split(text.slice(1,-1)).map(item=>{
    const [column,...rest]=item.split('.')
    // A value in quotes is written like JSON, as in the real API.
    return condition(alias,column,rest.join('.').replace(/".*"$/s,JSON.parse))
  }).join(' or ')+')'
}
async function projection(tx,table,select,params) {
  const columns=[], joins=[]
  for (const item of split(select || '*')) {
    const embed=item.match(/^(\w+)(!inner)?\((.*)\)$/)
    if (!embed) { columns.push(item==='*' ? 't.*' : 't.'+name(item)); continue }
    const [,other,inner,fields]=embed
    const link=(await tx.query(`select c.conrelid::regclass::text=$1 as owned,
        array(select attname from unnest(c.conkey) with ordinality k(n,i) join pg_attribute on attrelid=c.conrelid and attnum=n order by i) keys,
        array(select attname from unnest(c.confkey) with ordinality k(n,i) join pg_attribute on attrelid=c.confrelid and attnum=n order by i) refs
      from pg_constraint c where contype='f' and (conrelid::regclass::text,confrelid::regclass::text) in (($1,$2),($2,$1))
      order by cardinality(conkey) limit 1`,[table,other])).rows[0]
    if (!link) throw Error('No relation from '+table+' to '+other)
    const on=link.keys.map((key,i)=>link.owned ? 't.'+name(key)+'=e.'+name(link.refs[i]) : 'e.'+name(key)+'=t.'+name(link.refs[i]))
    for (const [key,value] of params) if (key.startsWith(other+'.')) on.push(condition('e',key.slice(other.length+1),value))
    const row='jsonb_build_object('+split(fields).map(field=>quote(field)+',e.'+name(field)).join(',')+')'
    columns.push('(select '+(link.owned ? row : "coalesce(jsonb_agg("+row+"),'[]')")+' from public.'+name(other)+' e where '+on.join(' and ')+') as '+name(other))
    if (inner) joins.push('exists(select from public.'+name(other)+' e where '+on.join(' and ')+')')
  }
  return {columns:columns.join(','),joins}
}
const reserved=['select','order','limit','offset','or','on_conflict','columns']
function where(params,extra=[]) {
  const terms=[...extra]
  for (const [key,value] of params) {
    if (key==='or') terms.push(anyOf('t',value))
    else if (!reserved.includes(key) && !key.includes('.')) terms.push(condition('t',key,value))
  }
  return terms.length ? ' where '+terms.join(' and ') : ''
}
async function call(tx,fn,args) {
  const found=(await tx.query(`select p.proretset or t.typtype='c' as rows,p.proretset and t.typtype='b' as plain,t.typname,
      (select jsonb_object_agg(n,format_type(o,null)) from unnest(p.proargnames[1:p.pronargs],p.proargtypes::oid[]) x(n,o)) args
    from pg_proc p join pg_type t on t.oid=p.prorettype where p.pronamespace='public'::regnamespace and proname=$1`,[fn])).rows
  const target=found.find(row=>Object.keys(args).every(key=>row.args?.[key])) ?? found[0]
  if (!target) throw Object.assign(Error('Unknown function '+fn),{code:'PGRST202'})
  const used=Object.keys(args)
  const input=used.length ? 'jsonb_to_record('+quote(JSON.stringify(args))+'::jsonb) as x('+used.map(key=>name(key)+' '+target.args[key]).join(',')+')' : '(select) x'
  const expression='public.'+name(fn)+'('+used.map(key=>name(key)+'=>x.'+name(key)).join(',')+')'
  return {target,input,expression}
}

async function rest(tx,req,url,body) {
  const [,,,kind,fn]=url.pathname.split('/')
  const params=[...url.searchParams], method=req.method, prefer=String(req.headers.prefer ?? '')
  let source, columns, joins=[], plain
  if (kind==='rpc') {
    const {target,input,expression}=await call(tx,fn,method==='POST' ? body ?? {} : {})
    if (!target.rows) {
      const {rows}=await tx.query('select to_jsonb('+(target.typname==='void' ? '('+expression+')::text' : expression)+') as data from '+input)
      return {data:target.typname==='void' ? undefined : rows[0].data}
    }
    source='(select r.* from '+input+',lateral '+expression+' r)', plain=target.plain
    columns=split(url.searchParams.get('select') ?? '*').map(item=>item==='*' ? 't.*' : 't.'+name(item)).join(',')
  } else {
    source='public.'+name(kind)
    if (method==='GET' || method==='HEAD' || prefer.includes('return=representation')) {
      ({columns,joins}=await projection(tx,kind,url.searchParams.get('select'),params))
    }
    if (method==='POST') {
      const rows=[body].flat(), keys=[...new Set(rows.flatMap(Object.keys))].map(name).join(',')
      const conflict=prefer.includes('merge-duplicates') ? ' on conflict ('+(url.searchParams.get('on_conflict') ?? 'id').split(',').map(name).join(',')+') do update set '
        +[...new Set(rows.flatMap(Object.keys))].map(key=>name(key)+'=excluded.'+name(key)).join(',') : ''
      const result=await tx.query('insert into '+source+' as t('+keys+') select '+keys+' from jsonb_populate_recordset(null::'+source+','+quote(JSON.stringify(rows))+')'
        +conflict+(columns ? ' returning '+columns : ''))
      return {data:columns ? result.rows : undefined,status:201}
    }
    if (method==='PATCH') {
      const keys=Object.keys(body)
      const result=await tx.query('update '+source+' t set '+keys.map(key=>name(key)+'=v.'+name(key)).join(',')+' from jsonb_populate_record(null::'+source+','
        +quote(JSON.stringify(body))+') v'+where(params)+(columns ? ' returning '+columns : ''))
      return {data:columns ? result.rows : undefined}
    }
    if (method==='DELETE') {
      const result=await tx.query('delete from '+source+' t'+where(params)+(columns ? ' returning '+columns : ''))
      return {data:columns ? result.rows : undefined}
    }
  }
  const filter=where(params,joins)
  const order=split(url.searchParams.get('order') ?? '').map(item=>{
    const [column,...flags]=item.split('.')
    return 't.'+name(column)+(flags.includes('desc') ? ' desc' : '')+(flags.includes('nullslast') ? ' nulls last' : flags.includes('nullsfirst') ? ' nulls first' : '')
  })
  const {rows}=await tx.query('select '+columns+' from '+source+' t'+filter+(order.length ? ' order by '+order.join(',') : '')
    +' limit '+Math.min(Number(url.searchParams.get('limit') ?? 1000),1000)+' offset '+Number(url.searchParams.get('offset') ?? 0))
  const total=prefer.includes('count=exact') ? (await tx.query('select count(*)::int n from '+source+' t'+filter)).rows[0].n : '*'
  // A function that returns a set of plain values answers with the values, as in the real API.
  return {data:plain ? rows.map(row=>Object.values(row)[0]) : rows,range:(rows.length ? url.searchParams.get('offset') ?? 0 : '*')+(rows.length ? '-'+(Number(url.searchParams.get('offset') ?? 0)+rows.length-1) : '')+'/'+total}
}

// The browser refreshes its own session from the portal's address, as it does with hosted Supabase.
const portal={'access-control-allow-origin':process.env.APP_URL ?? 'http://localhost:3226',vary:'Origin'}
const failures={'42501':403,'23505':409,'23503':409,PGRST202:404}
async function handle(req,res) {
  const send=(data,status=200,headers={})=>res.writeHead(status,{'content-type':'application/json','cache-control':'no-store',...portal,...headers})
    .end(data===undefined || req.method==='HEAD' ? undefined : JSON.stringify(data))
  const url=new URL(req.url,'http://127.0.0.1')
  if (req.method==='OPTIONS') return send(undefined,204,{'access-control-allow-methods':'GET,POST,PATCH,DELETE',
    'access-control-allow-headers':req.headers['access-control-request-headers'] ?? ''})
  if (url.pathname==='/health') return send({ready:true})
  if (await storage(req,res)) return
  let raw=''
  for await (const chunk of req) raw+=chunk
  const body=raw ? JSON.parse(raw) : undefined
  if (url.pathname==='/auth/v1/token') {
    const email=url.searchParams.get('grant_type')==='refresh_token' ? refresh.get(body.refresh_token) : body.password===password && body.email
    const person=people.find(item=>item.email===email)
    return person ? send(login(person)) : send({code:'invalid_credentials',message:'Invalid login credentials'},400)
  }
  const session=claims(req)
  if (url.pathname==='/auth/v1/user') {
    const person=people.find(item=>item.id===session.sub)
    // The portal also changes the name in the database.
    if (person) person.user_metadata=(await db.query('select raw_user_meta_data as data from auth.users where id=$1',[person.id])).rows[0]?.data ?? {}
    if (person && req.method==='PUT' && body?.data) {
      // Like the hosted service: new values are merged, and null removes a value.
      person.user_metadata=Object.fromEntries(Object.entries({...person.user_metadata,...body.data}).filter(([,value])=>value!==null))
      await db.query('update auth.users set raw_user_meta_data=$2 where id=$1',[person.id,JSON.stringify(person.user_metadata)])
    }
    return person ? send(login(person).user) : send({message:'Sign in again'},401)
  }
  if (url.pathname==='/auth/v1/logout') return send(undefined,204)
  if (!url.pathname.startsWith('/rest/v1/')) return send({message:'Not available in the local test environment'},404)
  try {
    const {data,range,status}=await db.transaction(async tx=>{
      await tx.query("select set_config('request.jwt.claims',$1,true),set_config('role',$2,true)",[JSON.stringify(session),session.role])
      return rest(tx,req,url,body)
    })
    const single=String(req.headers.accept).includes('vnd.pgrst.object')
    if (single && Array.isArray(data) && data.length!==1) return send({code:'PGRST116',message:'Expected one row',details:'The result contains '+data.length+' rows',hint:null},406)
    send(single && Array.isArray(data) ? data[0] : data,data===undefined ? 204 : status ?? 200,range ? {'content-range':range} : {})
  } catch (error) {
    const {code='PGRST000',message,detail,hint}=error
    if (!['PT409','42501','23514'].includes(code)) console.warn(req.method,url.pathname,code,message)
    send({code,message,details:detail ?? null,hint:hint ?? null},code.startsWith('PT') ? Number(code.slice(2)) : failures[code] ?? 400)
  }
}
createServer((req,res)=>handle(req,res).catch(error=>{
  console.error(req.method,req.url,error)
  if (!res.headersSent) res.writeHead(500,{'content-type':'application/json'})
  res.end(JSON.stringify({message:'Local test server error'}))
})).listen(port,'127.0.0.1',()=>console.log('Local test database ready'))
