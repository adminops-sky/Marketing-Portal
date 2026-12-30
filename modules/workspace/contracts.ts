export const taskStates = {
  backlog: 'Backlog', todo: 'To do', doing: 'In progress', review: 'In review',
  changes: 'Changes requested', approved: 'Approved', done: 'Completed', cancelled: 'Cancelled',
} as const
export type TaskState = keyof typeof taskStates
/** Work that is over. Every other status is open. */
export const closedTasks: readonly string[] = ['approved','done','cancelled']
export const taskMoves: Record<TaskState, TaskState[]> = {
  backlog: ['todo', 'cancelled'], todo: ['doing', 'backlog', 'cancelled'], doing: ['review', 'done', 'todo', 'cancelled'],
  review: ['approved', 'changes', 'cancelled'], changes: ['doing', 'review', 'cancelled'], approved: ['done', 'changes'],
  done: [], cancelled: [],
}
export const sentiments = ['unclassified', 'positive', 'negative', 'neutral', 'inquiry', 'sarcasm', 'noise', 'unclear'] as const
export const listeningPurposes = { owned: 'Client’s own page or name', competitor: 'Competitor', community: 'Market: groups and words' } as const
export const reviews = ['pending', 'reviewed', 'important', 'resolved', 'ignored', 'investigate'] as const
export const priorities = ['low', 'normal', 'high', 'urgent'] as const
export const workspaceRoles = ['owner', 'admin', 'md', 'head', 'manager', 'lead', 'member', 'analyst', 'viewer'] as const
export type Role = typeof workspaceRoles[number]
export type BuiltinRoleOption = { code: Role; name: string; archived: boolean }
export const managers: Role[] = ['owner', 'admin', 'head', 'manager']
export const taskManagers: Role[] = [...managers, 'lead']
export const taskOperators: Role[] = [...taskManagers, 'md']
/** Everyone except Viewers adds tasks, at least for themselves. Whom they may give one to, the database says (`task_assignees`). */
export const addsTasks = ({role,sectionLevels}:{role:Role;sectionLevels:{tasks:string}}) => sectionLevels.tasks!=='view' && role!=='viewer'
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
/** Who can stand in “Reports to” for a role in a department. Mirrors private.reporting_department_allowed too: only an Owner chooses a head of another department. */
export const reportingManagers = <T extends { role: string; department?: string | null }>(people: T[], role: string, department: string | null, owner: boolean) =>
  people.filter(person=>canSupervise(person.role,role) && (roleHasNoDepartment(person.role)
    || (owner && person.role==='head') || (person.department || '')===(department || '')))
export const listeningRoles: Role[] = [...managers, 'analyst']
export const reportExportRoles: Role[] = [...listeningRoles, 'md']
export const readOnlyRoles: Role[] = ['viewer','md']
export const roleLabels: Record<Role,string> = { owner:'Owner', admin:'Admin', md:'Managing director', head:'Department head', manager:'Marketing manager', lead:'Team lead', member:'Member', analyst:'Analyst', viewer:'Viewer' }
export const sourceAdmins: Role[] = ['owner', 'admin']

/** Mirrors private.can_manage_member_role: only an Owner or Super Admin handles Admins and Managing directors. */
export const managesRole = (actor: Role, target: Role) => actor==='owner' || !['owner','admin','md'].includes(target)

/** Shown wherever somebody gives the Viewer role. */
export const viewerTasks = 'A Viewer reads only the tasks of their department. Without one they read none.'

/** Shown when somebody changes a role or department. Mirrors private.end_broken_reporting_lines. */
export const reportingChange = '“Reports to” ends where it no longer fits: when this change puts the two in different departments, or when the manager no longer has the higher role. A head of another department who was chosen on purpose stays.'

/** Mirrors private.ungrouped_workspace_feature, which goes by the code of the department and not by its name. */
export const digitalDepartment = 'DG'
export const digitalSections = (role: string, departments: { code: string; name: string }[]) => {
  const digital = ['head','manager','lead','analyst'].includes(role) && departments.find(({code})=>code===digitalDepartment)
  return digital ? digital.name+' also opens Market Intelligence, its reports and Company Portfolio, unless the role or the person has other settings.' : ''
}

/** Shown when one built-in role replaces another. A custom role clears the exceptions and says so, and an Owner has every section. */
export const exceptionsStay = (role: string, from: string) => role!==from && role!=='owner' && [role,from].every(code=>workspaceRoles.includes(code as Role))
  ? 'Exceptions that were set for this person alone stay with the new role. Check them under “Section access” on their Access page.' : ''
/** What to know before somebody changes from one role to another. Empty when nothing is lost, handed over or left open. */
export const roleChangeWarning = (role: string, from: string) => role===from ? '' : [
  role==='owner' && 'An Owner can do everything in this workspace, also change the role of other Owners or remove them.',
  ['viewer','md'].includes(role) && 'A running timer of this person stops, and clients they manage need a new account manager.',
  role==='viewer' && 'Their open tasks become unassigned.',
  ['owner','admin','super_admin'].includes(from) ? !['owner','admin','super_admin'].includes(role)
    && 'They lose the CRM, and their open leads wait for a new owner. To keep it, give them a CRM role after saving.'
    : ['viewer','md'].includes(role) && 'If they have a CRM role, it stays and they can still work in the CRM. Change it under “CRM role and teams” on their Access page.',
].filter(Boolean).join(' ')

export function roleHasNoDepartment(role: string | undefined) {
  return role === 'owner' || role === 'admin' || role === 'md' || role === 'super_admin'
}

export function isPersonalTaskRole(role: Role) {
  return role === 'member' || role === 'analyst'
}

/** The words of private.guard_member_function: somebody took this one action away from the person, alone or through a permission group. */
export const actionBlocked = (error: { message: string } | null) => !!error?.message.startsWith('This action is blocked')
