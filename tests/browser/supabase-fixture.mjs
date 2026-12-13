import { createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

export const workspace = 'c7300000-0000-4000-8000-000000000001'
export const project = 'c7400000-0000-4000-8000-000000000001'
export const email = 'portal-search@fixture.test'
export const password = 'local-search-fixture-password'
const userId = 'c7100000-0000-4000-8000-000000000001'
const secret = randomBytes(32)
const port = Number(process.env.PORTAL_FIXTURE_PORT ?? 54328)
const user = { id:userId,email,aud:'authenticated',role:'authenticated',
  email_confirmed_at:new Date().toISOString(),created_at:new Date().toISOString(),
  user_metadata:{display_name:'Search fixture'},app_metadata:{} }
const expireAt = Math.floor(Date.now()/1000)+1800
const jwtBody = [
  Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),
  Buffer.from(JSON.stringify({ sub:userId,email,aud:'authenticated',role:'authenticated',exp:expireAt,
    session_id:'c7600000-0000-4000-8000-000000000001',user_metadata:user.user_metadata })).toString('base64url'),
].join('.')
const token = jwtBody+'.'+createHmac('sha256',secret).update(jwtBody).digest('base64url')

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
      if (input.email!==email || input.password!==password) return json(response,{code:'invalid_credentials',msg:'Invalid fixture credentials'},400)
      return json(response,{access_token:token,token_type:'bearer',refresh_token:'local-fixture-refresh',expires_at:expireAt,expires_in:1800,user})
    }
    if (request.headers.authorization!=='Bearer '+token) return json(response,{code:'42501',message:'Fixture session required'},401)
    if (route==='/auth/v1/user') return json(response,user)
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
      my_account_approval:'approved', is_platform_admin:false, portal_entry_workspace:workspace, current_account_display_name:'Search fixture',
      workspace_builtin_roles:[], workspace_member_custom_roles:[], my_demo_workspace:null, can_administer_accounts:false,
      workspace_feature_access:[{feature:'projects',allowed:true,access_level:'view'}],
      overview:{ signals:0,negative:0,review_queue:0,open_tasks:0,projects:1,sources:0,last_sync:null,series:[] },
      portal_notification_feed:{unread:0,latestUnread:null,items:[]},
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
