import { createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

export const workspace = 'c7300000-0000-4000-8000-000000000001'
export const project = 'c7400000-0000-4000-8000-000000000001'
export const email = 'portal-search@fixture.test'
export const password = 'local-search-fixture-password'
export const userId = 'c7100000-0000-4000-8000-000000000004'
export const platformEmail = 'platform-portal@fixture.test'
export const secondUserId = 'c7100000-0000-4000-8000-000000000002'
export const secondEmail = 'second-portal@fixture.test'
const secret = randomBytes(32)
const port = Number(process.env.PORTAL_FIXTURE_PORT ?? 54328)
const expireAt = Math.floor(Date.now()/1000)+1800
const sessionKey = process.env.PORTAL_FIXTURE_SERVICE_KEY
const devices = new Map()

function account(id,email,suffix) {
  const session_id = 'c7600000-0000-4000-8000-00000000000'+suffix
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
const accounts = [account('c7100000-0000-4000-8000-000000000001',email,1),
  account(userId,platformEmail,4),account(secondUserId,secondEmail,2)]

function json(response,data,status=200) {
  return response.writeHead(status,{'content-type':'application/json','cache-control':'private, no-store'}).end(JSON.stringify(data))
}
async function readBody(request) {
  let value=''
  for await (const chunk of request) value+=chunk
  return value ? JSON.parse(value) : {}
}

if (process.argv[1] && import.meta.url===new URL('file://'+process.argv[1]).href) {
  createServer(async (request,response)=>{
    const url = new URL(request.url,'http://127.0.0.1')
    const route = url.pathname
    if (route==='/fixture-health') return json(response,{ready:true})
    if (route==='/auth/v1/token' && url.searchParams.get('grant_type')==='password') {
      const input=await readBody(request)
      const login=accounts.find(entry=>entry.user.email===input.email)
      if (!login || input.password!==password) return json(response,{code:'invalid_credentials',msg:'Invalid fixture credentials'},400)
      return json(response,{access_token:login.token,token_type:'bearer',refresh_token:'local-fixture-refresh',
        expires_at:expireAt,expires_in:1800,user:login.user})
    }
    const authorized=accounts.find(entry=>request.headers.authorization==='Bearer '+entry.token)
    if (sessionKey && request.headers.authorization==='Bearer '+sessionKey) {
      if (route.endsWith('/portal_push_device')) {
        const {actor,session_key,address,operation}=await readBody(request)
        if (!accounts.some(entry=>entry.user.id===actor && entry.session_id===session_key)) return json(response,false)
        if (operation==='lookup') return json(response,devices.get(address)===actor)
        if (operation==='remove' && devices.get(address)===actor) devices.delete(address)
        if (operation==='bind' && !devices.has(address)) devices.set(address,actor)
        return json(response,operation==='remove' || devices.get(address)===actor)
      }
      if (route.endsWith('/claim_staff_invitation_deliveries') || route.endsWith('/claim_notification_deliveries')) return json(response,[])
    }
    if (!authorized) return json(response,{code:'42501',message:'Fixture session required'},401)
    if (route==='/auth/v1/user') return json(response,authorized.user)
    if (route==='/auth/v1/logout') {
      for (const [address,viewer] of devices) if (viewer===authorized.user.id) devices.delete(address)
      return response.writeHead(204).end()
    }
    if (route==='/rest/v1/workspaces') {
      const row={id:workspace,name:'Search fixture workspace'}
      return json(response,url.searchParams.has('id') ? row : [row])
    }
    if (route==='/rest/v1/workspace_members') return json(response,{role:'member',department_code:null,access_level:'view'})
    if (route==='/rest/v1/projects') {
      const selection=url.searchParams.get('id')
      return json(response,selection && selection!=='eq.'+project ? [] : [{id:project,name:'Launch project',brand:'Fixture',description:'Synthetic workspace project.'}])
    }
    const rpcs = {
      my_account_approval:'approved', is_platform_admin:authorized.user.email!==email, portal_entry_workspace:workspace, current_account_display_name:'Search fixture',
      workspace_builtin_roles:[], workspace_member_custom_roles:[], my_demo_workspace:null, can_administer_accounts:false,
      workspace_feature_access:[{feature:'projects',allowed:true,access_level:'view'}],
      overview:{ signals:0,negative:0,review_queue:0,open_tasks:0,projects:1,sources:0,last_sync:null,series:[] },
      pending_account_approvals:[],
      notification_preferences:[],
      notification_channel_preferences:[{email_enabled:false,push_enabled:true}],
      portal_notification_feed:{unread:0,latestUnread:null,items:[],next:null},
    }
    const name=route.split('/').at(-1)
    if (name==='portal_search_entities') {
      const input=await readBody(request)
      if (input.wid!==workspace || input.result_offset || !String(input.query_text).toLowerCase().includes('launch')) return json(response,[])
      return json(response,[{entity_kind:'project',entity_id:project,title:'Launch project'}])
    }
    if (Object.hasOwn(rpcs,name)) return json(response,rpcs[name])
    return json(response,{code:'PGRST202',message:'Unimplemented synthetic fixture operation'},404)
  }).listen(port,'127.0.0.1')
}
