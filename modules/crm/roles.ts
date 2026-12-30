const destinations = {
  crm_admin: { label: 'CRM Admin', title: 'CRM settings' },
  sales_manager: { label: 'Manager', title: 'Today' },
  team_leader: { label: 'Team Leader', title: 'Today' },
  telesales: { label: 'Telesales', title: 'Today' },
  sales_agent: { label: 'Sales', title: 'Today' },
  marketing: { label: 'Marketing', title: 'Today' },
  management: { label: 'Management / MD', title: 'Today' },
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
/** Money of several people together, the same rule as in the report. The amount of one deal stays for everyone who may edit it, because a win needs one. */
export const seesSums = (viewer: Pick<Viewer,'scope'|'permissions'>) => viewer.scope === 'assigned' || viewer.permissions.includes('revenue')
export type Team = { id: string; name: string; parent: string | null }
/** `closed`: the section levels leave nothing of what the CRM role shows. */
export type Member = { administrator?: boolean; id: string; name: string; code: string | null; teams: string[]; closed?: boolean | null }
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
  /** `move` takes their open leads along to the first of the new teams. */
  | { kind: 'member'; id: string; code: string | null; teams: string[]; move?: boolean }
  | { kind: 'team'; name: string; parent: string | null }
  | { kind: 'team'; id: string; parent: string | null }
  | { kind: 'team'; id: string; name: string }
  | { kind: 'team'; id: string; remove: true }

export function crmDestination(viewer: Viewer | null) {
  if (!viewer) return null
  if (viewer.administrator) return { title:'Today', label:viewer.name }
  if (viewer.builtin) return crmLanding(viewer.code)
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(viewer.code)) return null
  const title = viewer.scope !== 'none' || viewer.permissions.includes('reports') ? 'Today' : 'CRM'
  return { title, label: viewer.name }
}
