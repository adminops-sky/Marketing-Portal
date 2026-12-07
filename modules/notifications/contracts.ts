import type { WorkspaceView } from '@/modules/workspace/navigation'
import { workspaceViewPath } from '@/modules/workspace/navigation'

export const notificationAreas = ['account','workspace','task','project','campaign','source','signal','collection','report',
  'report_draft','file','time','client','invitation','staff','permissions','segmentation','integration'] as const

export type NotificationEvent = {
  id:string; when:string; workspace:string|null; workspaceName:string|null; area:typeof notificationAreas[number]
  action:string; read:boolean; task:string|null; invited:boolean; personal:boolean; staffView:boolean; report?:string|null; topics?:string[]|null
}
export type NotificationPage = {unread:number;latestUnread:string|null;items:NotificationEvent[];next:string|null}

export const notificationAreaLabels:Record<NotificationEvent['area'],string> = {
  account:'Account',workspace:'Workspace',task:'Task',project:'Project',campaign:'Campaign',source:'Listening source',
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
  if (area==='task') {
    if (action==='status') heading = 'Task status changed'
    else if (action==='assigned' && personal) heading = 'A task was assigned to you'
  }
  if (area==='invitation') {
    if (invited) { heading='You were invited to a workspace'; href='/join' }
    else if (staffView && workspace) href=workspaceViewPath(workspace,'staff')
  }
  if ((area==='staff' || area==='permissions') && workspace) {
    href=workspaceViewPath(workspace,staffView?'staff':'profile')
    if (personal) heading = area==='staff'?'Your workspace membership changed':'Your workspace access or reporting details changed'
  }
  return {heading,href,detail:invited?'Use the link or code from your invitation email.':task}
}
