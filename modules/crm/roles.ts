const destinations = {
  crm_admin: { label: 'CRM Admin', title: 'CRM settings' },
  sales_manager: { label: 'Manager', title: 'Team Today' },
  team_leader: { label: 'Team Leader', title: 'Team Today' },
  telesales: { label: 'Telesales', title: 'Today' },
  sales_agent: { label: 'Sales', title: 'Today' },
  marketing: { label: 'Marketing', title: 'Reports' },
  management: { label: 'Management / MD', title: 'Reports' },
} as const

export function crmLanding(code: unknown) {
  return typeof code === 'string' && Object.hasOwn(destinations, code)
    ? destinations[code as keyof typeof destinations]
    : null
}

export type Mode = 'assigned' | 'queue' | 'team'
export type Role = {
  code: string
  name: string
  scope: 'none' | 'assigned' | 'team' | 'workspace'
  permissions: readonly string[]
  builtin: boolean
}
export type Viewer = Role & { teams: readonly string[]; mode: Mode; administrator?: boolean; duty?: string }
export type Member = { administrator?: boolean; id: string; name: string; code: string | null; teams: string[] }
export type Snapshot = {
  name?: string; scope?: string; permissions?: string[]
  role_code?: string; custom_role_id?: string; teams?: string[]
} | string | null
export type Settings = {
  revision: string; mode: Mode; roles: Role[]; members: Member[]
  history: {
    changed_at: string; actor: string | null; kind: string; subject: string
    before_value: Snapshot; after_value: Snapshot
  }[]
}
export type Change =
  | { kind: 'role'; id: string | null; name: string; scope: Role['scope']; permissions: string[] }
  | { kind: 'member'; id: string; code: string | null; teams: string[] }
  | { kind: 'visibility'; mode: Mode }

export function crmDestination(viewer: Viewer | null) {
  if (!viewer) return null
  if (viewer.administrator) return { title:'Team Today', label:viewer.name }
  if (viewer.builtin) return crmLanding(viewer.code)
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(viewer.code)) return null
  const title = viewer.scope === 'assigned' ? 'Today'
    : viewer.scope === 'team' || viewer.scope === 'workspace' ? 'Team Today'
    : viewer.permissions.includes('reports') ? 'Reports' : 'CRM'
  return { title, label: viewer.name }
}
