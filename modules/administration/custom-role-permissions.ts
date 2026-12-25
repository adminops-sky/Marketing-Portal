import type { ApplicationDatabase } from '@/lib/database'
import { z } from 'zod'
import { workspaceFeatureKeys } from '@/modules/workspace/features'

export const customRoleFeatures = workspaceFeatureKeys.filter(feature => feature !== 'staff' && feature !== 'integrations')
export const customRoleAccessLevels = ['view','editor','full'] as const
export const customRoleAccessLabels = { view:'View', editor:'Editor', full:'Full access' } as const
const sectionLevels = z.record(z.string(),z.enum(customRoleAccessLevels))
export const builtinRoleEditor = z.object({sections:z.record(z.string(),z.boolean()),readOnly:z.boolean(),levels:sectionLevels})
export const customRoleEditor = z.object({
  name:z.string(),access:z.enum(customRoleAccessLevels),features:z.array(z.enum(customRoleFeatures)),levels:sectionLevels,
})
export type BuiltinRoleEditor = z.infer<typeof builtinRoleEditor>
export type CustomRoleEditor = z.infer<typeof customRoleEditor>

export type CustomRole = ApplicationDatabase['public']['Functions']['workspace_custom_roles']['Returns'][number]
