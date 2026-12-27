import { z } from 'zod'
import { customRoleAccessLevels, customRoleFeatures } from './custom-role-permissions'

const sectionLevels = z.record(z.string(),z.enum(customRoleAccessLevels))
export const builtinRoleEditor = z.object({sections:z.record(z.string(),z.boolean()),readOnly:z.boolean(),levels:sectionLevels})
export const customRoleEditor = z.object({
  name:z.string(),access:z.enum(customRoleAccessLevels),features:z.array(z.enum(customRoleFeatures)),levels:sectionLevels,
})
export type BuiltinRoleEditor = z.infer<typeof builtinRoleEditor>
export type CustomRoleEditor = z.infer<typeof customRoleEditor>
