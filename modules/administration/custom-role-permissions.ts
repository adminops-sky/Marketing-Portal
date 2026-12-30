import type { ApplicationDatabase } from '@/lib/database'
import { workspaceFeatureKeys } from '@/modules/workspace/features'

export const customRoleFeatures = workspaceFeatureKeys.filter(feature => feature !== 'staff' && feature !== 'integrations')
export const customRoleAccessLevels = ['view','editor','full'] as const
export const customRoleAccessLabels = { view:'View', editor:'Editor', full:'Full access' } as const
/** Mirrors private.workspace_custom_base_role: Full access makes somebody a manager, every other level a member. */
export const customRoleKinds = {
  view:{label:'Member who only views',help:'Reads the sections of this role and their own tasks, and changes nothing outside the CRM.'},
  editor:{label:'Member',help:'Does their own work and manages nobody.'},
  full:{label:'Manager',help:'Sees, gives and approves the tasks of team leads, members and analysts in their department, and these people can report to them. With Tasks at View they still see those tasks, but cannot change them.'},
} as const

export type CustomRole = ApplicationDatabase['public']['Functions']['workspace_custom_roles']['Returns'][number]
