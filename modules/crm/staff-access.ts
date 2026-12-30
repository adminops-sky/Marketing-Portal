import type { Member, Role, Settings, Team } from './roles'

export const scopes = { none:'No lead records', assigned:'Only their own leads', team:'Leads of their teams and the teams below, and their own', workspace:'All leads in this workspace' }

/** Every team right after the team above it, with how deep it sits. */
export function teamTree(teams: readonly Team[]) {
  const rows: (Team & {depth:number})[] = []
  function add(parent: string | null, depth: number) {
    for (const team of teams) if (team.parent === parent) {
      rows.push({...team,depth})
      add(team.id,depth+1)
    }
  }
  add(null,0)
  return rows
}

/** These teams and every team below them. */
export function withBelow(teams: readonly Team[], ids: readonly string[]) {
  const found = new Set(ids)
  return teamTree(teams).filter(team => {
    if (team.parent && found.has(team.parent)) found.add(team.id)
    return found.has(team.id)
  })
}

export function leadsSeen(role: Role, own: readonly string[], teams: readonly Team[]) {
  if (role.code === 'crm_admin') return 'Can delete and restore leads, with contact details hidden'
  if (role.scope === 'none' && role.permissions.includes('reports')) return 'Totals only, no lead records'
  if (role.scope !== 'team') return scopes[role.scope]
  const seen = withBelow(teams,teams.filter(team => own.includes(team.name)).map(team => team.id))
  return seen.length ? 'Leads of '+new Intl.ListFormat('en-GB').format(seen.map(team => team.name))+', and their own' : 'Only their own leads until you choose a team'
}

export const closedText = 'No leads or totals now, because their workspace role, a permission group or a section level closes that part of the CRM'

type Access = {member:Member;role:string;sees:string}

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
      sees:member.administrator ? scopes.workspace : !role ? '' : member.closed ? closedText : leadsSeen(role,member.teams,data.teams),
    })
  }
  return access
}
