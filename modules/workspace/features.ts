export const workspaceFeatures = {
  portfolio: { label: 'Company Portfolio', description: 'Connected company pages, follower snapshots, and owned comments.' },
  listening: { label: 'Market Intelligence', description: 'Sources, signals, and crisis watch.' },
  reports: { label: 'Listening reports', description: 'Saved listening snapshots and permitted exports.' },
  projects: { label: 'Projects', description: 'Workspace projects and brand records.' },
  tasks: { label: 'Tasks', description: 'Task lists, department board, and assignments.' },
  campaigns: { label: 'Campaigns', description: 'Campaign schedules and project plans.' },
  time: { label: 'Time tracker', description: 'Timers, manual entries, and permitted approvals.' },
  accounts: { label: 'Clients', description: 'Client details, health, files, and permitted assignment management.' },
  google_reports: { label: 'Google reports', description: 'Ads, Analytics and Search Console results of the clients a person can open. Full access can export. Closed for Members unless you allow it.' },
  assets: { label: 'Files', description: 'Workspace uploads and downloads.' },
  integrations: { label: 'Integrations', description: 'Connector access and permitted credential and budget controls.' },
  team: { label: 'Team directory', description: 'Workspace members and departments.' },
  staff: { label: 'Staff management', description: 'Admin tools for access, roles, and invitations.' },
  crm_leads: { label: 'CRM leads', description: 'Leads, customers, deals and follow-ups. It limits a CRM role and never adds to it.' },
  crm_reports: { label: 'CRM reports', description: 'Sales totals and revenue, as far as the CRM role allows.' },
  crm_settings: { label: 'CRM settings', description: 'Stages, fields, assignment, integrations, teams and CRM roles.' },
} as const

export type WorkspaceFeature = keyof typeof workspaceFeatures
export const workspaceFeatureKeys = Object.keys(workspaceFeatures) as WorkspaceFeature[]
export const operationsFeatures = ['time', 'tasks', 'accounts', 'projects', 'campaigns'] as const

export function isWorkspaceFeature(value: string): value is WorkspaceFeature {
  return Object.hasOwn(workspaceFeatures, value)
}
