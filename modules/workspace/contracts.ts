import { z } from 'zod'

// The workspace contracts also run in browsers under a nonce-based CSP.
z.config({ jitless: true })

export const taskStates = {
  backlog: 'Backlog', todo: 'To do', doing: 'In progress', review: 'In review',
  changes: 'Changes requested', approved: 'Approved', done: 'Completed', cancelled: 'Cancelled',
} as const
export type TaskState = keyof typeof taskStates
export const taskStatusInput = z.enum(Object.keys(taskStates) as TaskState[])
export const taskMoves: Record<TaskState, TaskState[]> = {
  backlog: ['todo', 'cancelled'], todo: ['doing', 'backlog', 'cancelled'], doing: ['review', 'done', 'todo', 'cancelled'],
  review: ['approved', 'changes', 'cancelled'], changes: ['doing', 'review', 'cancelled'], approved: ['done', 'changes'],
  done: [], cancelled: [],
}
export const sentiments = ['unclassified', 'positive', 'negative', 'neutral', 'inquiry', 'sarcasm', 'noise', 'unclear'] as const
export const listeningPurposes = { community: 'Community', competitor: 'Competitor', owned: 'Owned public source' } as const
export const reviews = ['pending', 'reviewed', 'important', 'resolved', 'ignored', 'investigate'] as const
export const priorities = ['low', 'normal', 'high', 'urgent'] as const
export const workspaceRoles = ['owner', 'admin', 'md', 'head', 'manager', 'lead', 'member', 'analyst', 'viewer'] as const
export type Role = typeof workspaceRoles[number]
export type BuiltinRoleOption = { code: Role; name: string; archived: boolean }
export const managers: Role[] = ['owner', 'admin', 'head', 'manager']
export const campaignManagers: Role[] = ['owner','admin','manager']
export const taskManagers: Role[] = [...managers, 'lead']
export const taskOperators: Role[] = [...taskManagers, 'md']
const taskReports: Partial<Record<Role, Role[]>> = {
  owner: workspaceRoles.filter(role => role !== 'owner'),
  admin: ['head','manager','lead','member','analyst'],
  md: ['head'],
  head: ['manager','lead','member','analyst'],
  manager: ['lead','member','analyst'],
  lead: ['member','analyst'],
}

export function canReviewTaskAssignee(role: Role, department: string | null, targetRole: Role, targetDepartment: string | null) {
  const workspaceRole = role === 'owner' || role === 'admin' || role === 'md'
  return !!taskReports[role]?.includes(targetRole) &&
    (workspaceRole || (!!department && department === targetDepartment))
}

export function canAssignTaskTo(role: Role, department: string | null, targetRole: Role, targetDepartment: string | null, self: boolean) {
  return taskOperators.includes(role) && (
    self || role === 'owner' || role === 'admin' || canReviewTaskAssignee(role,department,targetRole,targetDepartment)
  )
}
// Mirrors private.eligible_staff_supervisor: a manager outranks their report. Owners and Admins can report to a peer.
export function canSupervise(supervisor: string, report: string) {
  if (supervisor==='super_admin') return true
  const rank = workspaceRoles.indexOf(supervisor as Role), below = workspaceRoles.indexOf(report as Role)
  return report!=='super_admin' && rank>=0 && rank<=workspaceRoles.indexOf('lead')
    && (below<0 || rank<below || (rank===below && sourceAdmins.includes(supervisor as Role)))
}
export const listeningRoles: Role[] = [...managers, 'analyst']
export const reportExportRoles: Role[] = [...listeningRoles, 'md']
export const readOnlyRoles: Role[] = ['viewer','md']
export const roleLabels: Record<Role,string> = { owner:'Owner', admin:'Admin', md:'Managing director', head:'Department head', manager:'Marketing manager', lead:'Team lead', member:'Member', analyst:'Analyst', viewer:'Viewer' }
export const sourceAdmins: Role[] = ['owner', 'admin']

export function roleHasNoDepartment(role: string | undefined) {
  return role === 'admin' || role === 'md' || role === 'super_admin'
}

export function isPersonalTaskRole(role: Role) {
  return role === 'member' || role === 'analyst'
}

export function canOpenListening(role: Role, department: string | null) {
  return sourceAdmins.includes(role) || (department==='DG' && (['head','manager','lead','analyst'] as Role[]).includes(role))
}

const formText = (name: string, max: number) => z.string().trim().min(1, 'Enter ' + name + '.').max(max)
const optionalText = (max: number) => z.string().trim().max(max).default('')
const optionalId = z.preprocess(v => v || null, z.uuid().nullable())
const date = z.preprocess(v => v || null, z.iso.date().nullable())
export const workspaceName = formText('a workspace name', 100)
export const loginInput = z.object({ email: z.email().max(254), password: z.string().min(8).max(128) })
export const projectInput = z.object({ name: formText('a project name', 100), brand: optionalText(100), description: optionalText(2000) })
export const taskInput = z.object({
  project_id: optionalId, client_account_id: optionalId,
  signal_id: optionalId, campaign_id: optionalId, assignee: optionalId, title: formText('a task title',160),
  description: optionalText(3000), priority: z.enum(priorities), due_on: date,
}).refine(task => task.project_id
  ? !task.client_account_id
  : !!task.client_account_id && !task.signal_id && !task.campaign_id)
const campaignFields = z.object({
  name: formText('a campaign name',100),objective:optionalText(1000),starts_on:date,ends_on:date,
})
const campaignDates = (row:{starts_on:string|null;ends_on:string|null}) => !row.starts_on || !row.ends_on || row.starts_on <= row.ends_on
export const campaignInput = campaignFields.extend({project_id:z.uuid()}).refine(campaignDates,{message:'End date must follow start date.'})
export const campaignDetails = campaignFields.refine(campaignDates,{message:'End date must follow start date.'})
export const reportInput = z.object({
  title: formText('a report title', 100), period_start: z.iso.date(), period_end: z.iso.date(),
}).refine(row => row.period_start <= row.period_end && Date.parse(row.period_end)-Date.parse(row.period_start) <= 92*86400000, {
  message: 'Select a date range of up to 93 calendar days.',
})
