import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { googleFixture } from './google-fixture.mjs'
import { createServer, request as httpRequest } from 'node:http'
import { storage } from '../local/storage.mjs'

export const workspace = 'c7300000-0000-4000-8000-000000000001'
export const legacyWorkspace = 'c7300000-0000-4000-8000-000000000002'
export const missingLevelWorkspace = 'c7300000-0000-4000-8000-000000000003'
export const largeWorkspace = 'c7300000-0000-4000-8000-000000000004'
export const groupWorkspace = 'c7300000-0000-4000-8000-000000000005'
export const groupSchemaWorkspace = 'c7300000-0000-4000-8000-000000000006'
export const groupRetryWorkspace = 'c7300000-0000-4000-8000-000000000007'
export const project = 'c7400000-0000-4000-8000-000000000001'
export const email = 'portal-search@fixture.test'
export const password = 'local-search-fixture-password'
export const userId = 'c7100000-0000-4000-8000-000000000004'
export const platformEmail = 'platform-portal@fixture.test'
export const secondUserId = 'c7100000-0000-4000-8000-000000000002'
export const secondEmail = 'second-portal@fixture.test'
const port = Number(process.env.PORTAL_FIXTURE_PORT ?? 54328)
/** Two agents this person once allowed. The first still has a workspace, the access of the second one ended. */
export const agents = ['c7d00000-0000-4000-8000-000000000001','c7d00000-0000-4000-8000-000000000002']
const consents = new Set(agents)
let connectedAgents = [agents[0]]
/** The fixed ids of tests/seed/seed.sql: `demoId('person',1,6)` is team1.6 of the first demo company. */
export const demoId = (kind,company,n=0) => {
  const hex=createHash('md5').update('mp-local-v1/'+kind+'/'+company+'/'+n).digest('hex')
  return [hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20)].join('-')
}
export const demoWorkspace = demoId('ws',1)
const demoPort = port+1000
const demoEmail = /@portal\.example\.test$/
/** Person `n` of a demo company, or 'platform' for the Super Admin. */
export const demoPerson = (n,company=1) => (n==='platform' ? n : 'team'+company+'.'+n)+'@portal.example.test'
async function ask(path,body,token,at=port) {
  const response=await fetch('http://127.0.0.1:'+at+path,{method:body ? 'POST' : 'GET',body:body && JSON.stringify(body),
    headers:{'content-type':'application/json',apikey:'local-publishable-key',...(token && {authorization:'Bearer '+token})}}), text=await response.text()
  if (!response.ok) throw Error(path+' '+text)
  return text && JSON.parse(text)
}
/** The database as one demo person, so a test can make its own records and read what a screen saved. */
export async function demoApi(n,company=1) {
  const wid=demoId('ws',company), {access_token}=await ask('/auth/v1/token?grant_type=password',{email:demoPerson(n,company),password})
  return {rpc:(name,args)=>ask('/rest/v1/rpc/'+name,{wid,...args},access_token),insert:(table,row)=>ask('/rest/v1/'+table,{workspace_id:wid,...row},access_token),
    rows:query=>ask('/rest/v1/'+query,undefined,access_token)}
}
/** The same database as the worker that collects posts. */
export const demoWorker=(name,args)=>ask('/rest/v1/rpc/'+name,args,sessionKey,demoPort)
/** A record written by the service role, for what no screen can make, such as hours of another day. */
export const demoSeed=(table,row)=>ask('/rest/v1/'+table,row,sessionKey,demoPort)
/** A browser of its own for one demo person, signed in. */
export async function demoPage(t,n,{company=1,width=1440}={}) {
  const {chromium}=await import('playwright'), origin=new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname),'Use a loopback test server')
  const browser=await chromium.launch({channel:'chromium'})
  t.after(()=>browser.close())
  const page=await browser.newPage({baseURL:origin.href,viewport:{width,height:900},reducedMotion:'reduce'})
  await page.routeWebSocket('**/realtime/v1/websocket*',()=>{})
  page.setDefaultTimeout(8000)
  await page.goto('/login')
  await page.getByLabel('Email').fill(demoPerson(n,company))
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  // Person 8 works in two companies and starts in the other one. The Super Admin starts on the platform page.
  await page.waitForURL(n==='platform' ? /\/platform/ : /\/w\//)
  return page
}
/** Nothing on the page is wider than the screen. */
export async function fits(page,what) {
  await page.evaluate(()=>document.fonts.ready)
  assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.workspace-scroll,[role=dialog],[role=dialog] fieldset,[role=dialog] form')]
    .filter(node=>node.scrollWidth>node.clientWidth+1 && node.getClientRects().length).map(node=>node.tagName+'.'+node.className+' '+node.scrollWidth+' > '+node.clientWidth)),[],what)
}
const secret = randomBytes(32)
// One hour, as in the service. It counts from the start of this server, and the presence test moves its clock on by half an hour.
const expireAt = Math.floor(Date.now()/1000)+3600
const sessionKey = process.env.PORTAL_FIXTURE_SERVICE_KEY
const devices = new Map()
const socialApps = new Map()
const socialWorker = {reads:0,settled:[]}
let collecting = false // true: a run is busy, 'ready': a source can be collected
let collected = 0
let pendingExamples = ['accepted','failed'].map((delivery,index)=>({
  invitation_id:'c7710000-0000-4000-8000-00000000000'+index,workspace_id:workspace,workspace_name:'Search fixture workspace',
  email:'pending-fixture'+index+'@fixture.test',member_role:index?'member':'super_admin',
  invited_at:index?new Date().toISOString():null,expires_at:new Date(Date.now()+3600000).toISOString(),
  onboarding:'pending',delivery,can_resend:true,
}))

function account(id,email,suffix) {
  const session_id = 'c7600000-0000-4000-8000-000000000000'.slice(0,-String(suffix).length)+suffix
  const user = { id,email,aud:'authenticated',role:'authenticated',
    email_confirmed_at:new Date().toISOString(),created_at:new Date().toISOString(),
    user_metadata:{display_name:'Search fixture'},app_metadata:{} }
  const jwtBody = [
    Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),
    Buffer.from(JSON.stringify({sub:id,email,aud:'authenticated',role:'authenticated',exp:expireAt,
      session_id,user_metadata:user.user_metadata})).toString('base64url'),
  ].join('.')
  const token = jwtBody+'.'+createHmac('sha256',secret).update(jwtBody).digest('base64url')
  return {user,token,session_id}
}
export const roleCases=['owner','admin','md','head','manager','lead','member','analyst','viewer','custom','pending','disabled']
const accounts = [account('c7100000-0000-4000-8000-000000000001',email,1),
  account(userId,platformEmail,4),account(secondUserId,secondEmail,2),
  ...roleCases.map((role,index)=>({
    ...account('c7100000-0000-4000-8000-0000000000'+(30+index),role+'@roles.test',30+index),role,
  }))]

const taskId='c7500000-0000-4000-8000-000000000001'
const memberships=['owner','admin','md','head','manager','lead','member','viewer','analyst','super_admin'].map((account_role,index)=>({
  user_id:'c7100000-0000-4000-8000-00000000001'+index,role:account_role==='super_admin' ? 'member' : account_role,account_role,
}))
const advisorPreferences=new Map()
export const groupMember = 'c7100000-0000-4000-8000-000000000016'
let assignedGroups={}
const adminDuties=new Map()
const hiddenLogs=new Set()
const approvedEntries = new Set()
const analyticsCalls=[]
let analyticsFault
let brokenRead
let groupRetryAvailable = true
const legacyInvite='c'.repeat(64)
let syntheticInviteRecipient
let unfinishedInviteAccount = { invitation_id:'c7700000-0000-4000-8000-000000000001',member_id:'c7700000-0000-4000-8000-000000000002',
  workspace_id:workspace,workspace_name:'Search fixture workspace',email:'unfinished-setup@fixture.test',created_at:new Date().toISOString() }
const workload={assigned:1,active:2,review:1,finished:0,overdue:2,rating:null,rated:0}
const day=new Date().toISOString().slice(0,10)
const records=Array.from({length:110},(_,index)=>({
  event_id:110-index,happened_at:day+'T10:00:00Z',event_code:index%2 ? 'signed_in' : 'staff_removed',
  actor_email:null,user_email:'long-address-for-mobile-workspace-log-'+index+'@very-long-fixture-address.example.test',
  same_user:true,workspace_name:'Synthetic workspace',category:index%2 ? 'sign-in' : 'staff',
}))

function json(response,data,status=200) {
  return response.writeHead(status,{'content-type':'application/json','cache-control':'private, no-store'}).end(JSON.stringify(data))
}

function pageRows(response,url,rows) {
  const term=url.searchParams.get('name')?.match(/^ilike\.%(.*)%$/)?.[1]
  if (term) rows=rows.filter(row=>row.name.toLowerCase().includes(term.toLowerCase()))
  const offset=Number(url.searchParams.get('offset'))
  const limit=Number(url.searchParams.get('limit') ?? rows.length)
  const selected=url.searchParams.get('id')
  if (selected?.startsWith('eq.')) rows=rows.filter(row=>row.id===selected.slice(3))
  if (offset>0 && offset>=rows.length) return json(response,{code:'PGRST103'},416)
  const page=rows.slice(offset,offset+limit)
  const range=page.length ? offset+'-'+(offset+page.length-1) : '*'
  response.setHeader('content-range',range+'/'+rows.length)
  return json(response,page)
}

const numbered=(prefix,n)=>prefix+'-0000-4000-8000-'+String(n).padStart(12,'0')
const largeSources=Array.from({length:101},(_,i)=>({
  id:numbered('c7800000',i+1),project_id:project,name:'Source '+String(i+1).padStart(3,'0'),
  platform:'facebook_page',provider:'fixture',eligibility:'approved',reference:'fixture'+(i+1),
  listening_purpose:'community',last_success_at:null,continuation_available:false,next_collection_at:null,
}))
// The last one was reported with every number, the others without shares and views.
const largeSignals=Array.from({length:12},(_,i)=>({
  id:numbered('c7c00000',i+1),source_id:largeSources[0].id,content:'السعر ٥٠٠٠ جنيه '+(i+1),url:'https://www.facebook.com/fixture/posts/'+(i+1),
  sentiment:'neutral',review_status:'pending',observed_at:day+'T09:00:00Z',published_at:day+'T08:00:00Z',reactions:i,comment_count:2,
  shares:i===11 ? 3 : null,views:i===11 ? 900 : null,metrics_observed_at:day+'T09:00:00Z',evidence_kind:'post',parent_signal_id:null,alert_type:null,
  segment:null,topic:'price',summary:null,classification_method:'keyword',post_category:'Other',ai_post_category:null,ai_category_provider:null,
  sources:{listening_purpose:'community',name:'Source 001',brand_name:'',platform:'facebook_page',provider:'fixture',eligibility:'approved'},
}))
const largeReports=Array.from({length:51},(_,i)=>({
  id:numbered('c7900000',i+1),title:'Report '+String(i+1).padStart(3,'0'),
  created_at:new Date(Date.parse(day)-i*86400000).toISOString(),period_start:day,period_end:day,
  snapshot:{signals:0,negative:0,reviewed:0,version:1,sources:[]},
}))

async function readBody(request) {
  let value=''
  for await (const chunk of request) value+=chunk
  return value ? JSON.parse(value) : {}
}

// The people of the demo companies work on the database of the test site: every migration, function and row rule is the real one.
function askDemo(request,response,body) {
  const ask=httpRequest({host:'127.0.0.1',port:demoPort,path:request.url,method:request.method,headers:request.headers},
    answer=>answer.pipe(response.writeHead(answer.statusCode,answer.headers)))
  if (body) ask.end(JSON.stringify(body))
  else request.pipe(ask)
}
function isDemo(request) {
  try { return demoEmail.test(JSON.parse(Buffer.from(request.headers.authorization.split('.')[1],'base64url')).email) } catch { return false }
}

if (process.argv[1] && import.meta.url===new URL('file://'+process.argv[1]).href) {
  Object.assign(process.env,{PORTAL_LOCAL_PORT:String(demoPort),PORTAL_LOCAL_PASSWORD:password})
  process.env.SUPABASE_SERVICE_ROLE_KEY??=randomBytes(32).toString('hex')
  const demo=import('../local/server.mjs')
  const crm = {
    revision:numbered('c8100000',1),history:[],
    members:[{id:userId,name:'Mariam Hassan',teams:[],code:'marketing'}],
    roles:[
      ['crm_admin','CRM Admin','none', ['roles','settings']],
      ['sales_manager','Sales Manager','team',['contacts','assign']],
      ['team_leader','Team Leader','team',['contacts','assign']],
      ['sales_agent','Sales Agent','assigned',['contacts','whatsapp','history']],
      ['marketing','Marketing','none',['reports']],
      ['management','Management / MD','none',['reports','revenue']],
    ].map(([code,name,scope,permissions])=>({code,name,scope,permissions,builtin:true})),
  }
  createServer(async (request,response)=>{
    const url = new URL(request.url,'http://127.0.0.1')
    const route = url.pathname
    if (await storage(request,response)) return
    if (route==='/fixture-dashboard-fault' && request.method==='POST') {
      analyticsFault=url.searchParams.get('kind')
      return response.writeHead(204).end()
    }
    if (route==='/fixture-broken-read' && request.method==='POST') {
      brokenRead=url.searchParams.get('name')
      return response.writeHead(204).end()
    }
    if (brokenRead && route.startsWith('/rest/v1/') && route.endsWith('/'+brokenRead))
      return json(response,{code:'57014',message:'canceling statement due to statement timeout'},500)
    if (route==='/fixture-dashboard-calls') return json(response,analyticsCalls)
    if (route==='/fixture-agent') return json(response,[...consents])
    if (route==='/fixture-health') {
      // The CRM database replays every migration on first use. A test with short limits must not wait for that.
      const {crmFixture}=await import('./crm-fixture.mjs')
      for (const wid of [workspace,groupWorkspace]) await crmFixture('crm_context',{wid},accounts.find(entry=>entry.role==='admin').user.id)
      await demo
      return json(response,{ready:true})
    }
    if (route==='/fixture-collecting') {
      if (request.method==='POST') collecting=(await readBody(request)).collecting
      return json(response,{collected})
    }
    if (route==='/fixture-social-worker') return json(response,socialWorker)
    if (route==='/auth/v1/token' && url.searchParams.get('grant_type')==='refresh_token') {
      const input=await readBody(request)
      const login=accounts.find(entry=>entry.user.email===email)
      if (input.refresh_token!=='fixture-recovery-only') return json(response,{msg:'invalid'},400)
      return json(response,{access_token:login.token,token_type:'bearer',refresh_token:'fixture-rotated',
        expires_at:expireAt,expires_in:3600,user:login.user})
    }
    if (route==='/auth/v1/token' && url.searchParams.get('grant_type')==='password') {
      const input=await readBody(request)
      if (demoEmail.test(input.email)) return askDemo(request,response,input)
      const login=accounts.find(entry=>entry.user.email===input.email)
      if (!login || input.password!==password) return json(response,{code:'invalid_credentials',msg:'Invalid fixture credentials'},400)
      return json(response,{access_token:login.token,token_type:'bearer',refresh_token:'local-fixture-refresh',
        expires_at:expireAt,expires_in:3600,user:login.user})
    }
    if (isDemo(request)) return askDemo(request,response)
    const authorized=accounts.find(entry=>request.headers.authorization==='Bearer '+entry.token)
    if (sessionKey && request.headers.authorization==='Bearer '+sessionKey) {
      // Only the demo companies have a provider key for a business search.
      if (['worker_collection_provider_key','finish_business_search','worker_signal_classification_with_topics'].some(name=>route.endsWith('/'+name))) return askDemo(request,response)
      if (route.startsWith('/rest/v1/rpc/crm_')) {
        const {crmWorkerFixture}=await import('./crm-fixture.mjs')
        return json(response,await crmWorkerFixture(route.split('/').at(-1),await readBody(request)))
      }
      // An unknown platform, so that no provider is asked.
      if (route.endsWith('/claim_web_collection_page')) return json(response,[{run_id:numbered('c7b00000',1),platform:'none',
        provider:'creatorcrawl',api_key:'none',reference:'fixture1',resuming:false,cursor_value:null,parent_signal_id:null,parent_url:null}])
      if (route.endsWith('/finish_rate_limited_collection_page')) {
        await new Promise(resolve=>setTimeout(resolve,3000))
        collected++
        return json(response,0)
      }
      if (route.endsWith('/read_social_apps')) {
        socialWorker.reads++
        return json(response,[...socialApps.values()])
      }
      if (route.endsWith('/pending_meta_snapshots')) return json(response,[workspace,legacyWorkspace].map(workspace_id=>({workspace_id})))
      if (route.endsWith('/claim_meta_refresh')) return json(response,[{claim:'lease',page_id:'invalid-id'}])
      if (route.endsWith('/meta_refresh_credentials')) return json(response,[{page_only:true}])
      if (route.endsWith('/claim_social_jobs')) return json(response,['tiktok','instagram'].map(provider=>({
        provider,account:provider,lease:'lease',external_id:'invalid-id',credential:{},
      })))
      if (route.endsWith('/finish_meta_portfolio_refresh') || route.endsWith('/finish_social_job')) {
        const body=await readBody(request)
        socialWorker.settled.push([body.account??body.wid,body.outcome])
        return json(response,true)
      }
      if (route.endsWith('/save_social_app')) {
        const body=await readBody(request)
        if (body.actor===userId && ['meta','tiktok'].includes(body.network)
          && body.expected===null && body.app_secret==='fixture-only-secret') {
          socialApps.set(body.network,{network:body.network,app_key:body.app_key,app_secret:body.app_secret,revision:groupWorkspace})
          return json(response,null)
        }
        return json(response,{code:'42501'},403)
      }
      if (route.endsWith('/staff_invitation_link_status')) {
        const input=await readBody(request)
        return json(response,input.invite_code==='f'.repeat(64) || (input.invite_code===legacyInvite && syntheticInviteRecipient) ? 'active' : 'expired')
      }
      if (route==='/auth/v1/invite') {
        const input=await readBody(request)
        return input.email===syntheticInviteRecipient ? json(response,{id:userId,email:input.email}) : json(response,{code:'unexpected_email'},400)
      }
      if (route.endsWith('/portal_push_device')) {
        const {actor,session_key,address,operation}=await readBody(request)
        if (!accounts.some(entry=>entry.user.id===actor && entry.session_id===session_key)) return json(response,false)
        if (operation==='lookup') return json(response,devices.get(address)===actor)
        if (operation==='remove' && devices.get(address)===actor) devices.delete(address)
        if (operation==='bind' && !devices.has(address)) devices.set(address,actor)
        return json(response,operation==='remove' || devices.get(address)===actor)
      }
      if (route.endsWith('/process_crm_deadlines') || route.endsWith('/process_crm_automation')) return json(response,0)
      if (route.endsWith('/claim_staff_invitation_deliveries') || route.endsWith('/claim_notification_deliveries') || route.endsWith('/claim_crm_form_retries')) return json(response,[])
    }
    if (!authorized) return json(response,{code:'42501',message:'Fixture session required'},401)
    const actor=authorized.role
    const platform=[platformEmail,secondEmail].includes(authorized.user.email)
    if (route==='/auth/v1/user') return json(response,authorized.user)
    if (route.startsWith('/auth/v1/oauth/authorizations/')) {
      // The test uses the id of the agent as the id of the request. An agent with a consent is sent on at once, as the SDK describes it.
      const agent=route.split('/').at(-1)
      return json(response,consents.has(agent) ? {redirect_url:'http://127.0.0.1:'+port+'/fixture-agent?code='+agent}
        : {authorization_id:agent,redirect_uri:'https://agent.test/callback',scope:'openid',client:{id:agent,name:'Fixture agent',uri:'',logo_uri:''},
          user:{id:authorized.user.id,email:authorized.user.email}})
    }
    if (route==='/auth/v1/user/oauth/grants') {
      if (request.method==='DELETE') { consents.delete(url.searchParams.get('client_id')); return response.writeHead(204).end() }
      return json(response,[...consents].map(id=>({client:{id,name:'Fixture agent',uri:'',logo_uri:''},scopes:['openid'],granted_at:day+'T10:00:00Z'})))
    }
    if (route==='/auth/v1/logout') {
      // Signing out must not end the sessions on other devices.
      if (url.searchParams.get('scope')!=='local') return json(response,{code:'unexpected_failure',message:'This would sign out every device'},500)
      for (const [address,viewer] of devices) if (viewer===authorized.user.id) devices.delete(address)
      return response.writeHead(204).end()
    }
    if (route==='/rest/v1/workspaces') {
      if (authorized.user.email===platformEmail && ['id,name','id,name,workspace_members!inner()'].includes(url.searchParams.get('select')) && !url.searchParams.has('id')
        && url.searchParams.get('workspace_members.user_id')!=='eq.'+authorized.user.id)
        return pageRows(response,url,Array.from({length:101},(_,i)=>({
          id:numbered('c7300000',i+1),name:'Team '+String(i+1).padStart(3,'0'),
        })))
      if (Number(url.searchParams.get('offset'))>0) return json(response,{code:'PGRST103'},416)
      const row={id:url.searchParams.get('id')?.slice(3) ?? workspace,name:'Search fixture workspace'}
      return url.searchParams.has('id') ? json(response,row) : pageRows(response,url,[row])
    }
    if (route==='/rest/v1/workspace_members') {
      if (url.searchParams.get('user_id')?.startsWith('in.')) return json(response,memberships)
      if (!url.searchParams.has('user_id') || url.searchParams.get('role')==='eq.admin') return json(response,[])
      if (url.searchParams.get('workspace_id')==='eq.'+legacyWorkspace && url.searchParams.get('select')?.includes('access_level'))
        return json(response,{code:'42703'},400)
      return json(response,{role:actor && actor!=='custom' ? actor : 'member',department_code:null,access_level:'view'})
    }
    const large=url.searchParams.get('workspace_id')==='eq.'+largeWorkspace
    if (authorized.user.email===platformEmail && await googleFixture({route,url,request,response,json,readBody,largeWorkspace})) return
    if (authorized.user.email===platformEmail && ['/rest/v1/rpc/social_accounts','/rest/v1/rpc/social_history'].includes(route)) {
      const {wid,account}=await readBody(request)
      if (wid!==largeWorkspace) return json(response,[])
      const accounts=['facebook','instagram','tiktok','meta_ads'].map((provider,i)=>({
        id:numbered('c7a30000',i),provider,display_name:'Company '+i+' · الحساب الرسمي',status:'partial',demo:true,
        last_success_at:'2026-01-14T08:00:00Z',capabilities:['posts'],
      }))
      if (!account) return json(response,accounts)
      if (!accounts.some(row=>row.id===account)) return json(response,[])
      return json(response,[14,13,7].map(n=>{
        const day='2026-01-'+String(n).padStart(2,'0')
        const observed_at=day+'T08:00:00Z'
        const sample=n===14 ? {views:0,reach:0,likes:0,clicks:0,daily:{'2026-01-12':8,'2026-01-13':0}} : {}
        return {day,observed_at,metrics:{followers:100+n,spend:50+n,currency:'EGP',...sample},
          content:[{id:'post',title:'Launch · القاهرة',published:observed_at,views:120,likes:30}]}
      }))
    }
    if (route==='/rest/v1/sources') return pageRows(response,url,!large ? [] : collecting==='ready' ? [{...largeSources[0],provider:'creatorcrawl'}] : largeSources)
    if (route==='/rest/v1/report_drafts') {
      const approved=url.searchParams.get('state')==='eq.approved'
      return json(response,[{narrative:approved ? '=Fixture note' : 'Unreviewed draft',metric_refs:['signals'],reviewed_at:null}])
    }
    if (route==='/rest/v1/reports') return pageRows(response,url,large ? largeReports : [])
    if (route==='/rest/v1/sync_runs') return json(response,large ? [{
      id:numbered('c7a00000',1),source_id:largeSources[100].id,sources:{name:largeSources[100].name},
      state:'complete',created_at:day+'T09:00:00Z',credits:0,rows_saved:0,approval_triggered:false,scheduled:false,parent_signal_id:null,
    }] : [])
    if (route==='/rest/v1/crm_leads') return json(response,[])
    if (route==='/rest/v1/crm_lead_records') {
      const {crmLeadNumbers}=await import('./crm-fixture.mjs')
      return json(response,actor==='admin' ? await crmLeadNumbers(url.searchParams.get('workspace_id')?.slice(3)) : [])
    }
    if (route.startsWith('/rest/v1/rpc/crm_')) {
      const body=await readBody(request)
      const {wid,lead}=body
      if (wid!==workspace && !(wid===groupWorkspace && actor==='admin')) return json(response,null)
      if (actor==='viewer') return json(response,{code:'PGRST205'},404)
      if (actor==='admin') {
        try {
          const {crmFixture}=await import('./crm-fixture.mjs')
          return json(response,await crmFixture(route.split('/').at(-1),body,authorized.user.id))
        } catch (err) {
          console.error('CRM fixture failed',err.code,err.message,err.where)
          return json(response,{code:err.code,message:err.message},400)
        }
      }
      if (route.endsWith('/crm_workflow_options') || route.endsWith('/crm_find')) return json(response,{
        config:{revision:'initial',pipelines:[{id:'sales',name:'Sales',stages:[]}],fields:[],outcomes:{}},
        leads:[],roles:[],staff:[],
        listing:{total:0,page:0,size:50,order:[],teams:[],sources:[],stages:[],saved:[],risks:{},people:null,views:{all:0},deals:null,
          filter:body.filter ?? {},asOf:new Date().toISOString()},
      })
      if (route.endsWith('/crm_record')) return json(response,actor==='member' && lead===workspace
        ? {id:lead,source:'Web',interest:'Inquiry',contact:{name:'Test contact',phone:'010-000'},timeline:[]} : null)
      if (route.endsWith('/crm_context')) {
        const code = {member:'sales_agent', manager:'sales_manager', analyst:'marketing', admin:'crm_admin'}[actor]
        // The platform administrator opens every page, so also Find businesses, which asks for a CRM role that adds leads.
        const role = platform ? {code:'lead_finder',name:'Lead finder',scope:'assigned',permissions:['create','contacts']} : crm.roles.find(r=>r.code===code)
        return json(response,role ? {...role,teams:[],recycle:code==='crm_admin'} : null)
      }
      return json(response,{code:'42501'},403)
    }
    if (route==='/rest/v1/google_report_settings') return json(response,[{enabled:true}])
    if (route==='/rest/v1/workspace_departments' && url.searchParams.get('workspace_id')==='eq.'+groupWorkspace && platform)
      return json(response,[{code:'QA',name:'Quality assurance'}])
    if (route==='/rest/v1/workspace_assets' && large) return pageRows(response,url,Array.from({length:101},(_,i)=>({
      id:numbered('c7400000',i+1),object_name:'File '+String(i+1).padStart(3,'0')+'.pdf',
      byte_size:1024,created_at:day+'T09:00:00Z',object_revision:numbered('c7500000',i+1),
    })))
    if (route==='/rest/v1/signals' && large && !['parent_signal_id','source_id'].some(filter=>url.searchParams.has(filter)))
      return pageRows(response,url,largeSignals)
    if (route==='/rest/v1/campaigns' && large) {
      const status=url.searchParams.get('status'), name=url.searchParams.get('name') ?? ''
      // Searching for "slow" or "broken" stands in for a slow or failing database.
      if (name.includes('broken')) return json(response,{code:'57014',message:'canceling statement due to statement timeout'},500)
      if (name.includes('slow')) {
        await new Promise(done=>setTimeout(done,1500))
        url.searchParams.delete('name')
      }
      const rows=Array.from({length:20},(_,i)=>({
        id:numbered('c7900000',i+1),project_id:project,name:'Launch '+(i+1),objective:'Measure enquiries',
        status:i===19?'finished':'active',starts_on:'2026-01-01',ends_on:null,
      }))
      if (url.searchParams.get('order')?.startsWith('name.desc')) rows.reverse()
      return pageRows(response,url,rows.filter(row=>!status || status==='eq.'+row.status))
    }
    if (['workspace_departments','time_accounts','time_entries','campaigns','workspace_assets','signals',
      'meta_portfolios','google_report_mappings'].some(table=>route==='/rest/v1/'+table)) return pageRows(response,url,[])

    // The tasks here have no person and no lead.
    if (route==='/rest/v1/tasks' && ['assignee','lead_id'].some(filter=>url.searchParams.has(filter))) return pageRows(response,url,[])
    if (route==='/rest/v1/tasks' && large) return pageRows(response,url,Array.from({length:151},(_,i)=>({
      id:numbered('c7500000',i+1),title:'Timer task '+(i+1),project_id:project,projects:{name:'Launch project'},
    })))
    if (route==='/rest/v1/tasks') return json(response,[{id:taskId,title:'Fixture task',project_id:project,projects:{name:'Launch project'}}])
    if (route==='/rest/v1/projects') {
      if (large) return pageRows(response,url,Array.from({length:101},(_,i)=>({
        id:numbered('c7400000',i+1),name:'Project '+String(i+1).padStart(3,'0'),brand:'Fixture',description:'',
      })))
      return pageRows(response,url,[{id:project,name:'Launch project',brand:'Fixture',description:'Synthetic workspace project.'}])
    }
    const rpcs = {
      workspace_reporting_lines:[],workspace_permission_groups:[],
      workspace_time_capabilities:{start:true,update:true,remove:true,review:true,note:true},
      social_accounts:[],social_history:[],social_meta_status:[],
      my_account_approval:['pending','disabled'].includes(actor) ? actor : 'approved', is_platform_admin:platform, portal_entry_workspace:workspace, current_account_display_name:'Search fixture',
      workspace_builtin_roles:[], workspace_member_custom_roles:actor==='custom' ? [{name:'Project reviewer',member_id:authorized.user.id}] : [], my_demo_workspace:actor==='admin'?largeWorkspace:null, can_administer_accounts:actor==='admin',
      workspace_people:[{member_id:userId,email:platformEmail,member_role:'admin',department_code:null,display_name:'Search fixture',job_title:''}], workspace_member_profiles:[], member_profiles:[],
      task_assignees:[userId], task_leads:{}, task_thread:{writes:true,manages:true,comments:[],files:[]},
      task_progress_details:[{assignee:null,active:1,in_review:0,finished:0,statuses:{todo:1},titles:{todo:['Fixture task']}}],
      client_list:{clients:[]},time_account_group_catalog:[{code:'ext',name:'External client'}],
      workspace_directory:[],workspace_team_directory:[],member_move_destinations:[],staff_roster:[],
      staff_reporting_lines:[],staff_reporting_options:[],staff_invitation_delivery_lifecycle:[],staff_manager_choices:[],workspace_custom_roles:[],
      listening_breakdown:[],listening_flags:[],listening_activity:[],signal_keyword_rules:{},workspace_signal_topic_types:[],
      read_competitor_classifications:[],facebook_voice:{brands:[],sources:[],denominator:0,evidence:0},
      source_collection_status:collecting===true ? [{source_id:largeSources[0].id,state:'running',created_at:day+'T09:00:00Z',rows_saved:0,credits:null}] : [],collection_provider_status:collecting==='ready' ? [{provider:'creatorcrawl',configured:true,schedule_ready:true,retry_at:null}] : [],
      queue_web_collection:numbered('c7b00000',1),collection_daily_usage:[],
      integration_settings:[],collection_credit_limits:[],collection_monthly_usage:[],
      signal_ai_provider:'off',google_grant_statuses:{},
      signal_sentiment_catalog:[], management_advisor_pilot:false,
      time_account_options:{required:false,accounts:[]},working_hours:[{
        member_id:userId,member_name:'Fixture teammate',first_day:'2026-01-11',last_day:'2026-01-17',
        logged_seconds:5400,planned_seconds:5400,target_hours:3,planned_days:1,working_days:[1],can_plan:false,
      }],take_workspace_budget:true,

      overview:{ signals:0,negative:0,review_queue:0,open_tasks:0,projects:1,sources:0,last_sync:null,series:[] },
      platform_pending_invitations:[],
      pending_account_approvals:[],
      notification_preferences:[],
      notification_channel_preferences:[{email_enabled:false,push_enabled:true}],
      portal_notification_feed:{unread:0,latestUnread:null,items:[],next:null},
      staff_invitation_recipient:null,
    }
    const name=route.split('/').at(-1)
    if (name==='portal_shell_context' && ['owner','admin'].includes(actor)) {
      const {wid}=await readBody(request)
      return json(response,{workspaces:[{id:wid,name:'Search fixture workspace'}],custom_role:null,
        demo:wid===largeWorkspace,can_create:true,can_delete:actor==='owner' || wid===groupWorkspace || wid===largeWorkspace,presence:true})
    }
    // Nobody is online here. The presence test answers for itself, and the demo companies ask the database.
    if (name==='presence_beat') return json(response,null)
    if (name==='connected_agents') return json(response,connectedAgents)
    if (name==='agent_workspace_access') return json(response,(await readBody(request)).wid===workspace ? connectedAgents.map(id=>({
      oauth_client_id:id,resource_uri:'https://agent.test/api/mcp',expires_at:new Date(Date.now()+90*86400000).toISOString(),management_enabled:false,
    })) : [])
    if (name==='revoke_agent_workspace') {
      const {client_identifier}=await readBody(request)
      connectedAgents=connectedAgents.filter(id=>id!==client_identifier)
      return response.writeHead(204).end()
    }
    if (name==='can_delete_workspace') return json(response,actor==='admin' && (await readBody(request)).wid===groupWorkspace)
    if (name==='delete_workspace' && platform) {
      const {wid,confirmation}=await readBody(request)
      if (wid===workspace && confirmation==='Search fixture workspace') return json(response,{code:'23514'},400)
    }
    if (name==='management_advisor_settings' && platform) {
      const {wid,next_instructions:instructions,next_criteria:criteria,next_priority:priority}=await readBody(request)
      if (priority) advisorPreferences.set(wid,{instructions,criteria,priority,pilot:false})
      return json(response,advisorPreferences.get(wid) ?? {instructions:'',criteria:'',priority:'balanced',pilot:false})
    }
    if (name==='listening_activity_range' || name==='mission_control_period') {
      const {from_day,to_day}=await readBody(request)
      const length=(Date.parse(to_day)-Date.parse(from_day))/86400000+1
      const stride=Math.ceil(length/366)
      const days=Array.from({length:Math.ceil(length/stride)},(_,i)=>
        new Date(Date.parse(from_day)+i*stride*86400000).toISOString().slice(0,10))
      if (name==='listening_activity_range') return json(response,days.map((day,i)=>({
        day,through_day:day,posts:i===0?15:0,comments:i===0?1:0,reactions:null,shares:null,
      })))
      const active=from_day==='2024-11-01' && to_day==='2024-11-30' ? 0 : 1
      return json(response,{queue:[],timers:[],running:0,paused:0,
        trend:days.map((day,i)=>({day,active:i===0?active:0,review:0,finished:0})),
        review:{active,in_review:0,finished:0,rated:0,rating_points:0,ratings:[]}})
    }
    if (name==='review_signal') {
      const {sid,polarity,review}=await readBody(request), row=largeSignals.find(signal=>signal.id===sid)
      if (!row) return json(response,{code:'P0002'},400)
      Object.assign(row,{sentiment:polarity,review_status:review})
      return json(response,null)
    }
    if (name==='listening_activity' && platform && (await readBody(request)).wid===largeWorkspace)
      return json(response,[1,2,3].map(i=>({day:'2026-01-0'+i,posts:i,comments:i+1,reactions:i*2,shares:null})))
    if (name==='facebook_voice' && platform && (await readBody(request)).wid===largeWorkspace)
      return json(response,{evidence:4,denominator:4,sources:['Fixture source'],brands:[
        {brand:'Studio A',mentions:3,sentiment:[],audience:[]},{brand:'Studio B',mentions:1,sentiment:[],audience:[]},
      ]})
    if (name==='platform_pending_invitations' && platform) {
      const {search_text}=await readBody(request)
      if(search_text==='pending-fixture') await new Promise(resolve=>setTimeout(resolve,300))
      return json(response,search_text==='pending-fixture'?pendingExamples:[])
    }
    if (name==='cancel_pending_invitations' && platform) {
      const {requested}=await readBody(request)
      if(requested.length!==2 || !pendingExamples.every(row=>requested.some(item=>item.wid===workspace &&
        item.target===row.invitation_id && item.expiry===row.expires_at))) return json(response,{code:'PT409'},409)
      pendingExamples=[]
      return json(response,2)
    }
    if (name==='platform_invitation_workspaces' || name==='search_invitation_workspaces') {
      const rows=platform ? [
        {id:groupWorkspace,name:'Invitation fixture workspace'},{id:workspace,name:'Search fixture workspace'},
        ...Array.from({length:31},(_,i)=>({id:numbered('c7310000',i+1),name:'West '+String(i+1).padStart(2,'0')})),
      ] : []
      if (name==='platform_invitation_workspaces') return pageRows(response,url,rows)
      const {term,after_id}=await readBody(request)
      const index=after_id ? rows.findIndex(row=>row.id===after_id) : -1
      if(after_id && index===-1) return json(response,[])
      return json(response,rows.slice(index+1).filter(row=>row.name.toLowerCase().includes(term.toLowerCase())).slice(0,31))
    }
    if (name==='staff_roster' && ['owner','admin'].includes(actor)) {
      const {wid}=await readBody(request)
      if (wid===groupWorkspace) return pageRows(response,url,[{member_id:authorized.user.id,display_name:'Test administrator',member_role:actor}])
    }
    if (name==='staff_manager_choices' && platform) {
      const {wid}=await readBody(request)
      return json(response,wid===groupWorkspace ? [{
        member_id:numbered('c7100000',104),display_name:'Fixture manager',member_role:'manager',department_code:'QA',
      }] : [])
    }
    if (name==='workspace_member_profiles') {
      const {member_ids}=await readBody(request)
      const people=[
        ...(platform ? [{member_id:groupMember,display_name:'Fixture reviewer',member_role:'member',custom_role_name:'Project reviewer'}] : []),
        ...(actor==='admin' ? [{member_id:authorized.user.id,display_name:'Test administrator',member_role:'admin',custom_role_name:null}] : []),
      ]
      return json(response,people.filter(person=>member_ids?.includes(person.member_id)).map(person=>({job_title:null,email:null,department_name:null,...person})))
    }
    if (platform && name==='staff_directory' && url.searchParams.get('member_id')==='eq.'+groupMember)
      return json(response,[{member_id:groupMember,display_name:'Fixture reviewer',member_role:'member'}])
    if (platform && name==='workspace_member_custom_roles') {
      const {member_ids}=await readBody(request)
      if (member_ids?.includes(groupMember)) return json(response,[{member_id:groupMember,role_id:numbered('c7720000',1),name:'Project reviewer'}])
    }
    if (platform && name==='member_permission_groups') {
      const {wid,member,selection,save}=await readBody(request)
      if (wid!==groupWorkspace || member!==groupMember) return json(response,{code:'42501'},403)
      if (save) assignedGroups=selection
      return json(response,Object.keys(selection).map(id=>({
        feature:id===numbered('c7710000',1)?'campaigns':'reports',access_level:'view',allowed:true,source:'Permission groups',
      })))
    }
    if (name==='workspace_admin_assignments' || name==='save_workspace_admin_assignment') {
      const {wid,member,role_key,selection}=await readBody(request)
      if (wid!==groupWorkspace || (!platform && actor!=='admin')) return json(response,[])
      const id=authorized.user.id
      if (name==='save_workspace_admin_assignment') {
        if (member!==id) return json(response,{code:'42501'},403)
        adminDuties.set(id,{role:role_key,groups:selection})
        return response.writeHead(204).end()
      }
      return json(response,[{member_id:id,display_name:'Fixture administrator',platform,
        duties:adminDuties.get(id) ?? {role:null,groups:{}}}])
    }
    if (name==='workspace_permission_groups') {
      const {wid,member}=await readBody(request)
      if (platform && wid===groupWorkspace && member===groupMember) {
        return json(response,['Campaign reviewers','Report readers'].map((name,i)=>{
          const id=numbered('c7710000',i+1)
          return {id,name,revision:i+1,purpose:'',archived:false,assigned:assignedGroups[id]===i+1,
            member_count:0,entries:{[i?'reports':'campaigns']:{level:'view',blocked:[]}}}
        }))
      }
      if (wid===groupSchemaWorkspace) return json(response,{code:'PGRST202',message:'Fixture catalog RPC not found'},404)
      if (wid===groupRetryWorkspace && groupRetryAvailable) {
        groupRetryAvailable=false
        return json(response,{code:'PGRST503',message:'Fixture network failure'},503)
      }
      if ([groupWorkspace,groupRetryWorkspace].includes(wid)) return json(response,[{
        id:numbered('c7710000',1), name:'Campaign reviewers',purpose:'Fixture group',revision:1,archived:false,
        member_count:0,assigned:false,entries:{campaigns:{level:'view',blocked:[]}},
      }])
    }
    if (name==='take_meta_oauth_budget') return json(response,true)
    if (name==='workspace_feature_access') {
      const {wid}=await readBody(request)
      if (wid===legacyWorkspace || wid===missingLevelWorkspace) return json(response,[{feature:'projects',allowed:true}])
      if (wid===groupWorkspace && ['owner','admin'].includes(actor)) return json(response,[{feature:'staff',allowed:true,access_level:'full'}])
      if (actor) return json(response,[{feature:'projects',allowed:true,access_level:['owner','admin','manager'].includes(actor) ? 'full' : 'view'}])
      const features=authorized.user.email===email ? (wid===largeWorkspace ? ['projects','listening','reports'] : ['projects','listening'])
        : ['portfolio','listening','reports','projects','tasks','campaigns','time','accounts','assets','integrations','team','staff','crm_leads','crm_reports','crm_settings']
      return json(response,features.map(feature=>({feature,allowed:true,access_level:'full'})))
    }
    if (name==='add_time_note') return response.writeHead(204).end()
    if (name==='portal_notification_topic_settings') return json(response,{enabled:false,catalog:[],topics:[]})
    if (name==='portal_notification_feed') {
      const {mode,before_event,area_filter}=await readBody(request)
      if (mode==='history' && area_filter==='task') {
        const first=Number(before_event ?? 32)-1
        return json(response,{unread:31,latestUnread:'31',items:Array.from({length:Math.min(first,26)},(_,i)=>({
          id:String(first-i),when:new Date(Date.now()-i*3600000).toISOString(),workspace,workspaceName:'فريق التسويق · Synthetic workspace',
          area:'task',action:'assigned',task:'Assignment '+(first-i)+' · '+'ع'.repeat(62),report:null,invited:false,personal:true,staffView:false,read:false,
        }))})
      }
    }
    if (name==='platform_unfinished_invitation_accounts')
      return json(response,authorized.user.email===platformEmail && unfinishedInviteAccount ? [unfinishedInviteAccount] : [])
    if (name==='remove_unfinished_invitation_account') {
      const input=await readBody(request)
      if (authorized.user.email!==platformEmail || !unfinishedInviteAccount || input.wid!==workspace ||
        input.target!==unfinishedInviteAccount.invitation_id || input.member!==unfinishedInviteAccount.member_id ||
        input.confirmation!==unfinishedInviteAccount.email) return json(response,{code:'42501'},403)
      unfinishedInviteAccount=undefined
      return response.writeHead(204).end()
    }
    if (['command_center_analytics','command_center_range_analytics','command_center_period_analytics'].includes(name)) {
      const period=await readBody(request)
      analyticsCalls.push({name,period})
      const fault=name==='command_center_range_analytics' ? analyticsFault : null
      if (fault) analyticsFault=null
      if (fault==='fail') return json(response,{code:'PGRST500'},503)
      if (fault==='delay') await new Promise(resolve=>setTimeout(resolve,350))
      const progress={created_at:day+'T10:00:00Z',assigned:4,finished:3}
      return json(response,{members:[],tasks:{...workload,series:[],breakdown:[],queue:[]},
        accounts:[{...progress,id:numbered('c7900000',9),name:'Studio · القاهرة',people:2,seconds:3600}],
        projects:[{...progress,id:project,name:'Studio launch'}],
        listening:{series:[],breakdown:[],signals:0,pending:0,sources:0,lastSync:null}})
    }
    if (name==='dashboard_listening_activity') {
      const input=await readBody(request)
      return json(response,{series:[{day:input.to_day,total:1}],breakdown:[{label:'neutral',total:1}],lastSync:day+'T10:00:00Z'})
    }
    if (name==='command_center_search_tasks') {
      const input=await readBody(request)
      const row={id:taskId,title:'Analytics fixture task',created_at:day+'T09:00:00Z',status:'todo',due:null,person:userId,seconds:5400}
      const matches=(!input.query_text || row.title.toLowerCase().includes(input.query_text.toLowerCase())) &&
        (input.min_seconds ?? 0)<=5400 && (input.max_seconds==null ||
        (input.exclusive_max ? 5400<input.max_seconds : 5400<=input.max_seconds))
      return json(response,{total:matches ? 1 : 0,statuses:matches ? {todo:1} : {},rows:matches ? [row] : []})
    }
    if (name==='issue_group_invitation') {
      const input=await readBody(request)
      if (!platform || input.wid!==groupWorkspace || input.invite_role!=='member' ||
        input.department!=='QA' || input.supervisor!==numbered('c7100000',104) ||
        input.selection[numbered('c7710000',1)]!==1 || input.send_email)
        return json(response,{code:'23503'},400)
      return json(response,legacyInvite)
    }
    if (name==='issue_staff_invitation') {
      const input=await readBody(request)
      if (authorized.user.email!==platformEmail || input.wid!==workspace)
        return json(response,{code:'42501',message:'Invitation requires platform access'},403)
      syntheticInviteRecipient=input.send_email ? input.invite_email : undefined
      return json(response,legacyInvite)
    }

    if (name==='platform_user_accounts') {
      const input=await readBody(request)
      return pageRows(response,url,input.wid===workspace ? memberships.map(({user_id,account_role:role})=>({
        member_id:user_id,member_role:role,email:role+'@fixture.test',display_name:'Fixture '+role,job_title:'',approval_pending:false,
        department_code:null,created_at:day+'T10:00:00Z',editable:role!=='owner',deletable:false,custom_role_name:null,
      })) : [])
    }
    if (name==='remove_workspace_access') {
      const {member,wid}=await readBody(request)
      const index=memberships.findIndex(item=>item.user_id===member)
      if (wid!==workspace || !platform || index<0) return json(response,{code:'42501'},403)
      memberships.splice(index,1)
      return response.writeHead(204).end()
    }
    if (name==='platform_user_log_page') {
      const query=await readBody(request)
      const rows=records.filter(row=>hiddenLogs.has(row.event_id)===query.removed &&
        (query.category==='all' || row.category===query.category) && row.user_email.includes(query.person ?? ''))
      return json(response,{total:rows.length,items:rows.filter(row=>query.before_event===null || row.event_id<query.before_event).slice(0,31),
        days:['sign-in','staff'].map(kind=>({day,kind,events:rows.filter(row=>row.category===kind).length})).filter(row=>row.events)})
    }
    if (name==='set_platform_user_log_visibility') {
      const input=await readBody(request)
      if (input.next_removed) hiddenLogs.add(input.target_event)
      else hiddenLogs.delete(input.target_event)
      return json(response,1)
    }
    if (name==='approve_time_entries') {
      const {entries,stars}=await readBody(request)
      if (stars!==4) return json(response,{code:'22023'},400)
      for (const id of entries) approvedEntries.add(id)
      return response.writeHead(204).end()
    }
    if (name==='time_log_duration') {
      const {page_size,wid,status_filter}=await readBody(request)
      if (status_filter==='pending' && platform) {
        const rows=['First pending entry','Second pending entry'].map((title,i)=>({
          id:numbered('c7a50000',i+1),mine:false,person:'teammate@roles.test',title,taskId:null,taskTitle:null,note:'',
          accountId:null,accountName:null,kind:'meeting',source:'manual',edited:false,status:'pending',rating:null,
          startedAt:day+'T10:00:00Z',endedAt:day+'T11:30:00Z',seconds:5400,canReview:true,notes:[],
        })).filter(row=>!approvedEntries.has(row.id))
        return json(response,{rows,summary:{entries:rows.length,seconds:5400*rows.length,approvedSeconds:0},capacityHours:null})
      }
      const entries=page_size===5000 && wid===largeWorkspace ? 5001 : 1
      return json(response,{rows:[{
      id:taskId,mine:true,person:'Synthetic user',title:'Fixture time entry',taskId,taskTitle:'Fixture task',note:'',
      accountId:null,accountName:null,kind:'task',source:'manual',edited:false,status:'approved',rating:null,
      startedAt:day+'T10:00:00Z',endedAt:day+'T11:30:00Z',seconds:5400,canReview:false,notes:[],
    }],summary:{entries,seconds:5400,approvedSeconds:5400},capacityHours:null})
    }
    if (name==='task_time_duration') return json(response,{summary:{tasks:1,seconds:5400,approvedSeconds:5400},
      rows:[{id:taskId,title:'Fixture task',entries:1,seconds:5400,approvedSeconds:5400}]})
    if (name==='tasks_with_logged_time') {
      const query=await readBody(request)
      const task={id:taskId,project_id:project,client_account_id:null,signal_id:null,title:'Fixture task',description:'',status:'todo',
        priority:'normal',due_on:null,assignee:null,logged_seconds:5400,review_rating:null,review_note:null,reviewed_at:null,
        campaign_id:null,lead_id:null,created_by:userId,due_time:null,risk:0}
      const items=(query.min_seconds ?? 0)<=5400 && (query.max_seconds ?? 5401)>=5400 ? [task] : []
      return response.writeHead(200,{'content-type':'application/json','content-range':items.length ? '0-0/1' : '*/0'}).end(JSON.stringify(items))
    }
    if (name==='portal_search_page' || name==='portal_search_entities') {
      const input=await readBody(request)
      if (input.wid!==workspace) return json(response,[])
      const query=input.query_text.toLowerCase()
      const rows=[{entity_kind:'project',entity_id:project,title:'Launch project'},
        {entity_kind:'project',entity_id:numbered('c7400000',12),title:'Launch project'}]
      if (name==='portal_search_entities') return json(response,rows.slice(input.result_offset))
      if (query==='legacy') return json(response,{code:'PGRST202'},404)
      if (query==='denied') return json(response,{code:'42501'},403)
      if (!query.includes('launch')) return json(response,[])
      if (query==='launch') return json(response,[{...rows[0],match_rank:1}])
      if (input.after_id && (input.after_id!==project || input.after_title!==rows[0].title ||
        input.after_rank!==1 || input.after_kind!=='project')) return json(response,{code:'22023'},400)
      return json(response,rows.slice(input.after_id?1:0,input.result_limit).map(row=>({...row,match_rank:1})))
    }
    if (Object.hasOwn(rpcs,name)) return json(response,rpcs[name])
    return json(response,{code:'PGRST202',message:'Unimplemented synthetic fixture operation'},404)
  }).listen(port,'127.0.0.1')
}
