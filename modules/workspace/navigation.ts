import { sourceAdmins, type Role } from './contracts.ts'
import { operationsFeatures, type WorkspaceFeature } from './features.ts'

const views = {
  overview: { path: '', label: 'Overview' },
  portfolio: { path: 'portfolio', label: 'Company Portfolio' },
  listening: { path: 'listening', label: 'Listening overview' },
  signals: { path: 'listening/signals', label: 'Signals' },
  sources: { path: 'listening/sources', label: 'Sources' },
  competitors: { path: 'listening/competitors', label: 'Competitor watch' },
  watch: { path: 'listening/watch', label: 'Crisis watch' },
  reports: { path: 'listening/reports', label: 'Reports' },
  googleReports: { path: 'listening/google', label: 'Google reports' },
  operations: { path: 'operations', label: 'Operations overview' },
  tasks: { path: 'operations/tasks', label: 'Tasks' },
  projects: { path: 'operations/projects', label: 'Projects' },
  campaigns: { path: 'operations/campaigns', label: 'Campaigns' },
  time: { path: 'operations/time', label: 'Time tracker' },
  accounts: { path: 'operations/accounts', label: 'Client accounts' },
  assets: { path: 'assets', label: 'Files' },
  integrations: { path: 'settings/integrations', label: 'Integrations' },
  team: { path: 'team', label: 'Team' },
  staff: { path: 'settings/team', label: 'Staff management' },
  departments: { path: 'settings/team/departments', label: 'Departments' },
  roles: { path: 'settings/roles', label: 'Workspace roles' },
  profile: { path: 'profile', label: 'Profile' },
} as const

export type WorkspaceView = keyof typeof views
type NavigationView = Exclude<WorkspaceView, 'profile'>

const viewFeatures: Partial<Record<WorkspaceView, WorkspaceFeature>> = {
  portfolio: 'portfolio',
  listening: 'listening', signals: 'listening', sources: 'listening', watch: 'listening', competitors: 'listening', reports: 'reports',
  tasks: 'tasks', projects: 'projects', campaigns: 'campaigns', time: 'time', accounts: 'accounts',
  assets: 'assets', integrations: 'integrations', team: 'team', staff: 'staff', departments: 'staff',
}

export const workspaceSections = [
  { label: 'Workspace', items: ['overview'] },
  { label: 'Brand Hub', items: ['portfolio'] },
  { label: 'Market Intelligence', items: ['listening', 'signals', 'sources', 'competitors', 'watch', 'reports', 'googleReports'] },
  { label: 'Mission Control', items: ['operations', 'time', 'tasks', 'accounts', 'projects', 'campaigns'] },
  { label: 'Workspace settings', items: ['integrations', 'team', 'staff', 'roles', 'assets'] },
] as const satisfies readonly { label: string; items: readonly NavigationView[] }[]

export function workspaceView(segments: string[] | undefined): WorkspaceView | undefined {
  const path = segments?.join('/') ?? ''
  const entry = (Object.entries(views) as [WorkspaceView, typeof views[WorkspaceView]][])
    .find(([id, view]) => view.path === path || (!['staff','departments','roles'].includes(id) && id === path))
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

export function canOpenWorkspaceView(view: WorkspaceView, role: Role, features: readonly WorkspaceFeature[], googleReports = false) {
  if (view === 'googleReports') return googleReports
  if (view === 'staff' && !sourceAdmins.includes(role)) return false
  if (view === 'departments') return role === 'owner' && features.includes('staff')
  if (view === 'roles') return role === 'owner'
  if (view === 'operations') return operationsFeatures.some(feature => features.includes(feature))
  const feature = viewFeatures[view]
  return !feature || features.includes(feature)
}
