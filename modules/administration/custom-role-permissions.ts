import type { ApplicationDatabase } from '@/lib/database'
import { workspaceFeatureKeys } from '@/modules/workspace/features'

export const customRoleFeatures = workspaceFeatureKeys.filter(feature => feature !== 'staff' && feature !== 'integrations')
export const customRoleAccessLevels = ['view','editor','full'] as const
export const customRoleAccessLabels = { view:'View', editor:'Editor', full:'Full access' } as const

export type CustomRole = ApplicationDatabase['public']['Functions']['workspace_custom_roles']['Returns'][number]
