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

export type Role = {
  code: string
  name: string
  scope: 'none' | 'assigned' | 'team' | 'workspace'
  permissions: readonly string[]
  builtin: boolean
}
/** `recycle`: may delete and restore any lead without seeing its contact details. */
export type Viewer = Role & { teams: readonly string[]; administrator?: boolean; duty?: string; recycle?: boolean }
export type Team = { id: string; name: string; parent: string | null }
export type Member = { administrator?: boolean; id: string; name: string; code: string | null; teams: string[] }
export type Snapshot = {
  name?: string; scope?: string; permissions?: string[]
  role_code?: string | null; custom_role_id?: string; teams?: string[]; parent?: string | null
} | string | null
export type Settings = {
  revision: string; teams: Team[]; roles: Role[]; members: Member[]
}
/** One page of the changes to access and settings, newest first. */
export type ChangeLog = {
  total: number; page: number
  rows: {
    changed_at: string; actor: string | null; kind: string; subject: string
    before_value: Snapshot; after_value: Snapshot
  }[]
}
/** Who opened which hidden number, one page of it, and how many each person opened today and in total.
    `lead` is the lead's number; `id` is there when this person can open it. */
export type PhoneLog = {
  total: number; page: number; people: { actor: string; today: number; total: number }[]
  rows: { at: string; actor: string; kind: 'lead' | 'review' | 'form'; phone: string; lead: number | null; id?: string }[]
}
export type Change =
  | { kind: 'role'; id: string | null; name: string; scope: Role['scope']; permissions: string[] }
  | { kind: 'member'; id: string; code: string | null; teams: string[] }
  | { kind: 'team'; name: string; parent: string | null }
  | { kind: 'team'; id: string; parent: string | null }
  | { kind: 'team'; id: string; name: string }
  | { kind: 'team'; id: string; remove: true }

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
