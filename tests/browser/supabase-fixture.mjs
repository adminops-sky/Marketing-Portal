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

const taskId='c7500000-0000-4000-8000-000000000001'
const memberships=['owner','admin','md','head','manager','lead','member','viewer','analyst','super_admin'].map((account_role,index)=>({
  user_id:'c7100000-0000-4000-8000-00000000001'+index,role:account_role==='super_admin' ? 'member' : account_role,account_role,
}))
const hiddenLogs=new Set()
const analyticsCalls=[]
let analyticsFault
const legacyInvite='c'.repeat(64)
let syntheticInviteRecipient
let unfinishedInviteAccount = { invitation_id:'c7700000-0000-4000-8000-000000000001',member_id:'c7700000-0000-4000-8000-000000000002',
  workspace_id:workspace,workspace_name:'Search fixture workspace',email:'unfinished-setup@fixture.test',created_at:new Date().toISOString() }
const workload={assigned:1,active:1,review:0,finished:0,overdue:0,rating:null,rated:0}
const day=new Date().toISOString().slice(0,10)
const records=Array.from({length:110},(_,index)=>({
  event_id:110-index,happened_at:day+'T10:00:00Z',event_code:index%2 ? 'signed_in' : 'staff_removed',
  actor_email:null,user_email:'long-address-for-mobile-workspace-log-'+index+'@very-long-fixture-address.example.test',
  same_user:true,workspace_name:'Synthetic workspace',category:index%2 ? 'sign-in' : 'staff',
}))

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
    if (route==='/fixture-dashboard-fault' && request.method==='POST') {
      analyticsFault=url.searchParams.get('kind')
      return response.writeHead(204).end()
    }
    if (route==='/fixture-dashboard-calls') return json(response,analyticsCalls)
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
    if (route==='/rest/v1/workspace_members') {
      if (url.searchParams.get('user_id')?.startsWith('in.')) return json(response,memberships)
      return json(response,{role:'member',department_code:null,access_level:'view'})
    }
    if (route==='/rest/v1/workspace_departments' || route==='/rest/v1/time_accounts' || route==='/rest/v1/time_entries') return json(response,[])

    if (route==='/rest/v1/tasks') return json(response,[{id:taskId,title:'Fixture task',project_id:project,projects:{name:'Launch project'}}])
    if (route==='/rest/v1/projects') {
      const selection=url.searchParams.get('id')
      return json(response,selection && selection!=='eq.'+project ? [] : [{id:project,name:'Launch project',brand:'Fixture',description:'Synthetic workspace project.'}])
    }
    const rpcs = {
      my_account_approval:'approved', is_platform_admin:authorized.user.email!==email, portal_entry_workspace:workspace, current_account_display_name:'Search fixture',
      workspace_builtin_roles:[], workspace_member_custom_roles:[], my_demo_workspace:null, can_administer_accounts:false,
      workspace_feature_access:(authorized.user.email===email ? ['projects','listening'] : ['projects','tasks','time','accounts','staff','listening','team'])
        .map(feature=>({feature,allowed:true,access_level:'full'})),
      workspace_people:[], task_progress_details:[], workspace_member_profiles:[], member_profiles:[],
      signal_sentiment_catalog:[], management_advisor_pilot:false, platform_invitation_workspaces:[{id:workspace,name:'Search fixture workspace'}],
      time_account_options:{required:false,accounts:[]},working_hours:[],take_workspace_budget:true,

      overview:{ signals:0,negative:0,review_queue:0,open_tasks:0,projects:1,sources:0,last_sync:null,series:[] },
      pending_account_approvals:[],
      notification_preferences:[],
      notification_channel_preferences:[{email_enabled:false,push_enabled:true}],
      portal_notification_feed:{unread:0,latestUnread:null,items:[],next:null},
      staff_invitation_recipient:null,
    }
    const name=route.split('/').at(-1)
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
      return json(response,{members:[],tasks:{...workload,series:[],breakdown:[],queue:[]},accounts:[],projects:[],
        listening:{series:[],breakdown:[],signals:0,pending:0,sources:0,lastSync:null}})
    }
    if (name==='dashboard_listening_activity') {
      const input=await readBody(request)
      return json(response,{series:[{day:input.to_day,total:1}],breakdown:[{label:'neutral',total:1}],lastSync:day+'T10:00:00Z'})
    }
    if (['command_center_period_tasks','command_center_duration_tasks','command_center_search_tasks'].includes(name)) {
      const input=await readBody(request)
      const row={id:taskId,title:'Analytics fixture task',created_at:day+'T09:00:00Z',status:'todo',due:null,person:userId,seconds:5400}
      const matches=(!input.query_text || row.title.toLowerCase().includes(input.query_text.toLowerCase())) &&
        (input.min_seconds ?? 0)<=5400 && (input.max_seconds==null ||
        (input.exclusive_max ? 5400<input.max_seconds : 5400<=input.max_seconds))
      return json(response,{total:matches ? 1 : 0,statuses:matches ? {todo:1} : {},rows:matches ? [row] : []})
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
      return json(response,input.wid===workspace ? memberships.map(({user_id,account_role:role})=>({
        member_id:user_id,member_role:role,email:role+'@fixture.test',display_name:'Fixture '+role,job_title:'',approval_pending:false,
        department_code:null,created_at:day+'T10:00:00Z',editable:role!=='owner',deletable:false,custom_role_name:null,
      })) : [])
    }
    if (name==='remove_workspace_access') {
      const {member,wid}=await readBody(request)
      const index=memberships.findIndex(item=>item.user_id===member)
      if (wid!==workspace || authorized.user.email===email || index<0) return json(response,{code:'42501'},403)
      memberships.splice(index,1)
      return response.writeHead(204).end()
    }
    if (name==='platform_user_log_page') {
      const query=await readBody(request)
      const rows=records.filter(row=>hiddenLogs.has(row.event_id)===query.removed &&
        (query.category==='all' || row.category===query.category) && row.user_email.includes(query.person ?? ''))
      return json(response,{total:rows.length,items:rows.filter(row=>query.before_event===null || row.event_id<query.before_event).slice(0,31)})
    }
    if (name==='set_platform_user_log_visibility') {
      const input=await readBody(request)
      if (input.next_removed) hiddenLogs.add(input.target_event)
      else hiddenLogs.delete(input.target_event)
      return json(response,1)
    }
    if (name==='time_log_duration') return json(response,{rows:[{
      id:taskId,mine:true,person:'Synthetic user',title:'Fixture time entry',taskId,taskTitle:'Fixture task',note:'',
      accountId:null,accountName:null,kind:'task',source:'manual',edited:false,status:'approved',rating:null,
      startedAt:day+'T10:00:00Z',endedAt:day+'T11:30:00Z',seconds:5400,canReview:false,notes:[],
    }],summary:{entries:1,seconds:5400,approvedSeconds:5400},capacityHours:null})
    if (name==='task_time_duration') return json(response,{summary:{tasks:1,seconds:5400,approvedSeconds:5400},
      rows:[{id:taskId,title:'Fixture task',entries:1,seconds:5400,approvedSeconds:5400}]})
    if (name==='tasks_with_logged_time') {
      const query=await readBody(request)
      const task={id:taskId,project_id:project,client_account_id:null,signal_id:null,title:'Fixture task',description:'',status:'todo',
        priority:'normal',due_on:null,assignee:null,logged_seconds:5400,review_rating:null,review_note:null,reviewed_at:null}
      const items=(query.min_seconds ?? 0)<=5400 && (query.max_seconds ?? 5401)>=5400 ? [task] : []
      return response.writeHead(200,{'content-type':'application/json','content-range':items.length ? '0-0/1' : '*/0'}).end(JSON.stringify(items))
    }
    if (name==='portal_search_entities') {
      const input=await readBody(request)
      if (input.wid!==workspace || input.result_offset || !String(input.query_text).toLowerCase().includes('launch')) return json(response,[])
      return json(response,[{entity_kind:'project',entity_id:project,title:'Launch project'}])
    }
    if (Object.hasOwn(rpcs,name)) return json(response,rpcs[name])
    return json(response,{code:'PGRST202',message:'Unimplemented synthetic fixture operation'},404)
  }).listen(port,'127.0.0.1')
}
