import type { Member, Mode, Role, Settings } from './roles'

export const modes = {
  assigned: ['Assigned only', 'Agents see their own inquiries and the confirmed customer’s timeline.'],
  queue: ['Shared queue', 'Agents with claim access can take released leads from their teams. Contact details stay hidden until assignment.'],
  team: ['Team visibility', 'Agents also see teammates’ assigned leads. Editing a teammate’s work requires separate permission.'],
} as const
export const scopes = { none:'No lead records', assigned:'Assigned leads + workspace visibility', team:'Managed teams', workspace:'All workspace leads' }

export function agentVisibility(role: Role, mode: Mode, teams?: readonly string[]) {
  if (teams?.length === 0 || (mode === 'queue' && !role.permissions.includes('claim'))) return modes.assigned
  return modes[mode]
}

export function visibilityFor(role: Role, mode: Mode, teams?: readonly string[]) {
  if (role.code==='crm_admin') return 'Delete and restore workspace leads · Contacts hidden'
  return role.scope === 'assigned' ? agentVisibility(role,mode,teams)[0] : scopes[role.scope]
}

type Access = {member:Member;role:string;visibility:string}

export function crmStaffAccess(data: Settings, user: string) {
  const administrator = data.members.some(member => member.id === user && member.administrator)
  const roles = new Map(data.roles.map(role => [role.code, role]))
  const access = new Map<string,Access>()
  for (const member of data.members) {
    if (!administrator && (member.administrator || member.id === user)) continue
    const role = member.code && roles.get(member.code)
    access.set(member.id,{
      member,
      role:role ? role.name : member.administrator ? 'Administrator' : 'No CRM access',
      visibility:member.administrator ? scopes.workspace : role ? visibilityFor(role,data.mode,member.teams) : '',
    })
  }
  return access
}
