import type { WorkspaceView } from '@/modules/workspace/navigation'
import { workspaceViewPath } from '../workspace/navigation.ts'

export const notificationAreas = ['account','workspace','task','crm','project','campaign','source','signal','collection','report',
  'report_draft','file','time','client','invitation','staff','permissions','segmentation','integration'] as const

export type NotificationEvent = {
  id:string; when:string; workspace:string|null; workspaceName:string|null; area:typeof notificationAreas[number]
  leadId?:string|null; interest?:string|null
  taskId?:string|null; eventDay?:string|null; action:string; read:boolean; task:string|null; invited:boolean; personal:boolean; staffView:boolean; report?:string|null; topics?:string[]|null
  actor?:string|null; record?:string|null
  clientId?:string|null; /** This person may open Market Intelligence in the workspace of a complaint. */ listening?:boolean
  /** What one day brought for each client that this person can read. */
  summary?:{client:string;posts:number;complaints:number;questions:number;buyers:number;competitors:number}[]|null
}
export type NotificationPage = {unread:number;latestUnread:string|null;items:NotificationEvent[];next:string|null}

export const notificationAreaLabels:Record<NotificationEvent['area'],string> = {
  crm:'CRM leads',account:'Account',workspace:'Workspace',task:'Task',project:'Project',campaign:'Campaign',source:'Listening source',
  signal:'Market summary',collection:'Collecting stopped',report:'Report',report_draft:'Report draft',file:'Workspace file',
  time:'Time entry',client:'Clients and complaints',invitation:'Workspace invitation',staff:'Workspace membership',
  permissions:'Workspace permissions',segmentation:'Segmentation settings',integration:'Integration settings',
}
export const notificationGroups = {
  work:{label:'Work',areas:['task','time','project','campaign','file','client']},
  leads:{label:'Leads',areas:['crm']},
  insights:{label:'Listening and reports',areas:['source','signal','collection','report','report_draft','segmentation']},
  people:{label:'People and access',areas:['account','workspace','invitation','staff','permissions']},
  connections:{label:'Connections',areas:['integration']},
} as const satisfies Record<string,{label:string;areas:NotificationEvent['area'][]}>
const destinations:Partial<Record<NotificationEvent['area'],WorkspaceView>> = {
  workspace:'overview',task:'tasks',project:'projects',campaign:'campaigns',source:'sources',signal:'signals',collection:'sources',
  report:'reports',report_draft:'reports',file:'assets',time:'time',client:'accounts',segmentation:'signals',integration:'integrations',
}

// The names of these topics say more than one changed record.
const records:Partial<Record<NotificationEvent['area'],string>> = {client:'Client',signal:'Signal review',collection:'Collection run'}
const day = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',timeZone:'UTC'})
const count = (value:number,one:string,many=one+'s') => value ? [value.toLocaleString('en')+' '+(value===1 ? one : many)] : []

export function notificationMessage(event:NotificationEvent) {
  const {area,action,personal,task,invited,staffView,workspace} = event
  const label = records[area] ?? notificationAreaLabels[area]
  let heading = action==='created' ? 'New '+label.toLowerCase() : label+' '+action
  let href = workspace && destinations[area] ? workspaceViewPath(workspace,destinations[area]) : undefined
  if (area==='account') {
    heading = personal ? (action==='approved'?'Your portal account was approved':'Your account is awaiting approval')
      : (action==='approved'?'A portal account was approved':'New portal account approval request')
    href = personal ? '/' : '/platform#pending-accounts'
  }
  if (area==='report' && action==='assigned' && event.report && workspace) {
    heading='A report was assigned to you for review'
    href='/w/'+workspace+'/reports/'+event.report
  }
  if (area==='crm' && workspace) {
    const labels:Record<string,string> = {
      assigned:'A lead was assigned to you', approval:'A lead needs your decision',
      qualification:'Qualification ready for review', approved:'Lead qualification approved',
      returned:'Lead qualification returned', meeting:'New meeting scheduled', followup:'New follow-up scheduled',
      meeting_moved:'A meeting was moved', followup_moved:'A follow-up was moved', transferred:'Your lead moved to another owner',
      duplicate:'A repeat inquiry needs review', capture:'New inquiries need review', target:'Your target was set',
      repeat:'Your lead sent another inquiry', attempt_due:'Call this lead now, the time limit has passed', contact_due:'This lead has not been reached in time',
      backup:'A lead still waits for a decision', followup_due:'Follow-up due now', meeting_soon:'A meeting starts in a few minutes',
      attendance:'Did the meeting take place?', feedback:'Meeting feedback is missing',
    }
    heading=labels[action] ?? 'Lead updated'
    href='/w/'+workspace+'/crm/'+(action==='approval' || action==='backup' ? 'needs-review'+(event.leadId?'?lead='+event.leadId:'')
      : action==='duplicate' ? 'needs-review?by=repeats' : action==='capture' ? 'needs-review?by=forms' : action==='target' ? 'targets'
      : 'leads'+(event.leadId?'?lead='+event.leadId:''))
  }
  const complaint = area==='client' && (action==='complaint' || action==='emergency')
  if (complaint) {
    heading=(action==='complaint' ? 'New complaints about ' : 'Possible emergency about ')+(event.record ?? 'a client')
    if (workspace && event.clientId) href=event.listening ? workspaceViewPath(workspace,'signals')+'?client='+event.clientId+'&flag=waiting'
      : workspaceViewPath(workspace,'accounts')+'?account='+event.clientId
  }
  if (area==='collection' && action==='finished') heading=notificationAreaLabels.collection
  const lines:{client?:string;text:string}[] = []
  if (area==='signal' && action==='summary' && event.eventDay) {
    heading='Posts of '+day.format(new Date(event.eventDay))
    const clients=event.summary ?? [], more=clients.length-3
    lines.push(...clients.slice(0,3).map(({client,posts,complaints,questions,buyers,competitors})=>({client,
      text:[...count(posts,'new post'),...count(complaints,'complaint'),...count(questions,'question'),...count(buyers,'wants to buy','want to buy'),
        ...count(competitors,'from competitors','from competitors')].join(', ')})))
    if (more>0) lines.push({text:'and '+more+(more===1 ? ' more client' : ' more clients')})
  }
  if (area==='time' && action==='submitted') heading='Time entry ready for review'
  if (area==='task') {
    if (event.taskId && href) href += '?task='+event.taskId+'#task-'+event.taskId
    if (action==='due') heading = 'Task due on '+event.eventDay
    else if (action==='overdue') heading = 'Task overdue'
    else if (action==='late') heading = 'Task still open two days after its due date'
    else if (action==='comment') heading = 'New comment on a task'
    else if (action==='review') heading = 'Task ready for review'
    else if (action==='changes') heading = 'Task changes requested'
    else if (action==='approved') heading = 'Task approved'
    else if (action==='status') heading = 'Task status changed'
    else if (action==='assigned' && personal) heading = 'A task was assigned to you'
  }
  if (area==='time' && event.eventDay && (action==='target' || action==='shortfall')) {
    heading = (action==='target'?'Weekly hours target updated':'Below weekly hours target')+' · '+event.eventDay
    if (href) href += '?hoursDate='+event.eventDay+'#working-hours'
  }
  if (area==='integration' && action.startsWith('google_')) {
    heading = action==='google_failed'?'Google report sync needs attention':'Google report sync recovered'
    if (href) href += '#google'
  }
  if (area==='integration' && action.startsWith('social_')) {
    heading = action==='social_failed'?'A social account lost its connection':'The Meta sign-in expires within a week'
    if (workspace) href=workspaceViewPath(workspace,'portfolio')
  }
  if (area==='invitation') {
    if (invited) { heading='You were invited to a workspace'; href='/join' }
    else if (staffView && workspace) href=workspaceViewPath(workspace,'staff')
  }
  if ((area==='staff' || area==='permissions') && workspace) {
    href=workspaceViewPath(workspace,staffView?'staff':'profile')
    if (personal) heading = area==='staff'?'Your workspace membership changed':'Your workspace access or reporting details changed'
  }
  return {heading,href,lines,detail:invited?'Use the link or code from your invitation email.':event.interest ?? task ?? (personal || complaint ? null : event.record)}
}
