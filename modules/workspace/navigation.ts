import { crmManagePages, crmSalesPages, crmViews, isCrmPage, type CrmPage } from '../crm/pages.ts'
import { sourceAdmins, type Role } from './contracts.ts'
import { operationsFeatures, type WorkspaceFeature } from './features.ts'

const views = {
  ...crmViews,
  crm: { path: 'crm', label: 'CRM' },
  overview: { path: '', label: 'Overview' },
  portfolio: { path: 'portfolio', label: 'Company Portfolio' },
  listening: { path: 'listening', label: 'Listening overview' },
  signals: { path: 'listening/signals', label: 'Signals' },
  sources: { path: 'listening/sources', label: 'Sources' },
  businesses: { path: 'listening/businesses', label: 'Find businesses' },
  competitors: { path: 'listening/competitors', label: 'Competitor watch' },
  watch: { path: 'listening/watch', label: 'Crisis watch' },
  reports: { path: 'listening/reports', label: 'Reports' },
  googleReports: { path: 'listening/google', label: 'Google reports' },
  operations: { path: 'operations', label: 'Operations overview' },
  tasks: { path: 'operations/tasks', label: 'Tasks' },
  projects: { path: 'operations/projects', label: 'Projects' },
  campaigns: { path: 'operations/campaigns', label: 'Campaigns' },
  time: { path: 'operations/time', label: 'Time tracker' },
  accounts: { path: 'operations/accounts', label: 'Clients' },
  assets: { path: 'assets', label: 'Files' },
  integrations: { path: 'settings/integrations', label: 'Integrations' },
  team: { path: 'team', label: 'Team' },
  staff: { path: 'settings/team', label: 'Staff management' },
  departments: { path: 'settings/team/departments', label: 'Departments' },
  roles: { path: 'settings/roles', label: 'Workspace roles' },
  profile: { path: 'profile', label: 'Profile' },
} as const

export type WorkspaceView = keyof typeof views
type NavigationView = Exclude<WorkspaceView, 'profile' | 'departments' | 'crm'>

const viewFeatures: Partial<Record<WorkspaceView, WorkspaceFeature>> = {
  portfolio: 'portfolio',
  listening: 'listening', signals: 'listening', sources: 'listening', watch: 'listening', competitors: 'listening', reports: 'reports',
  tasks: 'tasks', projects: 'projects', campaigns: 'campaigns', time: 'time', accounts: 'accounts',
  assets: 'assets', integrations: 'integrations', team: 'team', staff: 'staff', departments: 'staff',
}

export const workspaceSections = [
  { area: 'Workspace', label: 'Overview', items: ['overview'] },
  { area: 'Workspace', label: 'Brand Hub', items: ['portfolio'] },
  { area: 'Workspace', label: 'Market Intelligence', items: ['listening', 'signals', 'sources', 'businesses', 'competitors', 'watch', 'reports', 'googleReports'] },
  { area: 'Workspace', label: 'Mission Control', items: ['operations', 'time', 'tasks', 'accounts', 'projects', 'campaigns'] },
  { area: 'Workspace', label: 'Workspace settings', items: ['integrations', 'team', 'staff', 'roles', 'assets'] },
  { area: 'CRM', label: 'Sales', items: crmSalesPages },
  { area: 'CRM', label: 'Manage', items: crmManagePages },
] as const satisfies readonly { area: 'Workspace' | 'CRM'; label: string; items: readonly NavigationView[] }[]

export function workspaceView(segments: string[] | undefined): WorkspaceView | undefined {
  const path = segments?.join('/') ?? ''
  const entry = (Object.entries(views) as [WorkspaceView, typeof views[WorkspaceView]][])
    .find(([id, view]) => view.path === path || (!isCrmPage(id) && !['staff','departments','roles'].includes(id) && id === path))
  return entry?.[0]
}

export function workspaceViewPath(workspace: string, view: WorkspaceView) {
  const path = views[view].path
  return '/w/' + workspace + (path ? '/' + path : '')
}

export function workspaceViewName(view: WorkspaceView, role?: Role, features?: readonly WorkspaceFeature[]) {
  if (view === 'team' && role && sourceAdmins.includes(role) && (features?.includes('staff') ?? true)) return 'User management'
  return views[view].label
}

/** What a CRM role opens. Finding businesses adds leads, so it needs that role besides Market Intelligence. */
export type CrmDestination = CrmPage | 'businesses'

/** The same rule as `private.finds_businesses` in the database. */
export function findsBusinesses(listening: string, crm: { scope: string; permissions: readonly string[] } | null) {
  return listening !== 'view' && !!crm && crm.scope !== 'none' && ['create','contacts'].every(permission => crm.permissions.includes(permission))
}

/** No section of the portal is open. With a CRM role this person works in the CRM only, and has no Overview. Google reports open nothing without Clients. */
export const crmOnly = (features: readonly WorkspaceFeature[]) => features.every(feature => feature.startsWith('crm_') || feature === 'google_reports')

export function canOpenWorkspaceView(view: WorkspaceView, role: Role, features: readonly WorkspaceFeature[], googleReports = false, crm: readonly CrmDestination[] = []) {
  if (view === 'crm') return crm.length > 0
  if (view === 'overview') return !crm.length || !crmOnly(features)
  if (isCrmPage(view) || view === 'businesses') return crm.includes(view)
  if (view === 'googleReports') return googleReports
  if (view === 'staff' && !sourceAdmins.includes(role)) return false
  if (view === 'departments' || view === 'roles') return sourceAdmins.includes(role) && features.includes('staff')
  if (view === 'operations') return operationsFeatures.some(feature => features.includes(feature))
  const feature = viewFeatures[view]
  return !feature || features.includes(feature)
}
