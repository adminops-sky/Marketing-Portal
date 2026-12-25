import type { WorkspaceView } from '@/modules/workspace/navigation'
import { workspaceViewPath } from '@/modules/workspace/navigation'

export const notificationAreas = ['account','workspace','task','crm','project','campaign','source','signal','collection','report',
  'report_draft','file','time','client','invitation','staff','permissions','segmentation','integration'] as const

export type NotificationEvent = {
  id:string; when:string; workspace:string|null; workspaceName:string|null; area:typeof notificationAreas[number]
  leadId?:string|null; reviewId?:string|null; interest?:string|null
  taskId?:string|null; eventDay?:string|null; action:string; read:boolean; task:string|null; invited:boolean; personal:boolean; staffView:boolean; report?:string|null; topics?:string[]|null
}
export type NotificationPage = {unread:number;latestUnread:string|null;items:NotificationEvent[];next:string|null}

export const notificationAreaLabels:Record<NotificationEvent['area'],string> = {
  crm:'CRM leads',account:'Account',workspace:'Workspace',task:'Task',project:'Project',campaign:'Campaign',source:'Listening source',
  signal:'Signal review',collection:'Collection run',report:'Report',report_draft:'Report draft',file:'Workspace file',
  time:'Time entry',client:'Client account',invitation:'Workspace invitation',staff:'Workspace membership',
  permissions:'Workspace permissions',segmentation:'Segmentation settings',integration:'Integration settings',
}
const destinations:Partial<Record<NotificationEvent['area'],WorkspaceView>> = {
  workspace:'overview',task:'tasks',project:'projects',campaign:'campaigns',source:'sources',signal:'signals',collection:'sources',
  report:'reports',report_draft:'reports',file:'assets',time:'time',client:'accounts',segmentation:'signals',integration:'integrations',
}

export function notificationMessage(event:NotificationEvent) {
  const {area,action,personal,task,invited,staffView,workspace} = event
  let heading = notificationAreaLabels[area]+' '+action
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
      assigned:'A lead was assigned to you', approval:'Lead assignment needs approval',
      qualification:'Qualification ready for review', approved:'Lead qualification approved',
      returned:'Lead qualification returned', meeting:'New meeting scheduled', followup:'New follow-up scheduled',
    }
    heading=labels[action] ?? 'Lead updated'
    href='/w/'+workspace+'/crm/'+(action==='approval' ? 'approvals'+(event.reviewId?'#'+event.reviewId:'')
      : 'leads'+(event.leadId?'?lead='+event.leadId:''))
  }
  if (area==='time' && action==='submitted') heading='Time entry ready for review'
  if (area==='task') {
    if (event.taskId && href) href += '?task='+event.taskId+'#task-'+event.taskId
    if (action==='due') heading = 'Task due on '+event.eventDay
    else if (action==='overdue') heading = 'Task overdue'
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
  if (area==='invitation') {
    if (invited) { heading='You were invited to a workspace'; href='/join' }
    else if (staffView && workspace) href=workspaceViewPath(workspace,'staff')
  }
  if ((area==='staff' || area==='permissions') && workspace) {
    href=workspaceViewPath(workspace,staffView?'staff':'profile')
    if (personal) heading = area==='staff'?'Your workspace membership changed':'Your workspace access or reporting details changed'
  }
  return {heading,href,detail:invited?'Use the link or code from your invitation email.':event.interest ?? task}
}
