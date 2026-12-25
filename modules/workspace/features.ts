export const workspaceFeatures = {
  portfolio: { label: 'Company Portfolio', description: 'Connected company pages, follower snapshots, and owned comments.' },
  listening: { label: 'Market Intelligence', description: 'Sources, signals, and crisis watch.' },
  reports: { label: 'Listening reports', description: 'Saved listening snapshots and permitted exports.' },
  projects: { label: 'Projects', description: 'Workspace projects and brand records.' },
  tasks: { label: 'Tasks', description: 'Task lists, department board, and assignments.' },
  campaigns: { label: 'Campaigns', description: 'Campaign schedules and project plans.' },
  time: { label: 'Time tracker', description: 'Timers, manual entries, and permitted approvals.' },
  accounts: { label: 'Client accounts', description: 'Account directory and permitted assignment management.' },
  assets: { label: 'Files', description: 'Workspace uploads and downloads.' },
  integrations: { label: 'Integrations', description: 'Connector access and permitted credential and budget controls.' },
  team: { label: 'Team directory', description: 'Workspace members and departments.' },
  staff: { label: 'Staff management', description: 'Admin tools for access, roles, and invitations.' },
} as const

export type WorkspaceFeature = keyof typeof workspaceFeatures
export const workspaceFeatureKeys = Object.keys(workspaceFeatures) as WorkspaceFeature[]
export const operationsFeatures = ['time', 'tasks', 'accounts', 'projects', 'campaigns'] as const

export function isWorkspaceFeature(value: string): value is WorkspaceFeature {
  return Object.hasOwn(workspaceFeatures, value)
}
