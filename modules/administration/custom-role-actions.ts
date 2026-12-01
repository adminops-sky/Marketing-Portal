'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { workspaceRoles } from '@/modules/workspace/contracts'
import { workspaceFeatureKeys } from '@/modules/workspace/features'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspace } from '@/modules/workspace/session'
import { customRoleAccessLevels, customRoleFeatures } from './custom-role-permissions'

const roleFields = z.object({
  name:z.string().trim().min(1).max(60),
  access:z.enum(customRoleAccessLevels),
  features:z.array(z.enum(customRoleFeatures)).max(customRoleFeatures.length),
})

export async function saveCustomRole(wid: string, roleId: string | null, _previous: string, form: FormData): Promise<string> {
  const ctx = await requireWorkspace(wid)
  if (ctx.role !== 'owner') return 'Only workspace owners can manage custom roles.'
  if (roleId && !z.uuid().safeParse(roleId).success) return 'Choose a custom role from this workspace.'

  const input = roleFields.safeParse({ name:form.get('name'), access:form.get('access'), features:form.getAll('feature') })
  if (!input.success) return 'Enter a role name of up to 60 characters and choose a valid access level and permissions.'

  const { error } = await ctx.db.rpc('save_workspace_custom_role', {
    wid,custom_role:roleId,role_name:input.data.name,role_access:input.data.access,allowed_features:input.data.features,
  })
  if (error?.code === '23505') return 'A role with that name already exists.'
  if (error?.code === '23514') return 'Choose a valid role name and section permissions.'
  if (error?.code === '42501') return 'Only workspace owners can manage custom roles.'
  if (error?.code === 'P0002') return 'This role was removed. Return to Workspace roles and choose a different role.'
  if (error?.code === 'PT429') return 'Too many access changes. Try again in a minute.'
  if (error) return 'The role could not be saved. Try again.'
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}

export async function deleteCustomRole(wid: string, roleId: string): Promise<string> {
  const ctx = await requireWorkspace(wid)
  if (ctx.role !== 'owner') return 'Only workspace owners can manage custom roles.'
  if (!z.uuid().safeParse(roleId).success) return 'Choose a custom role from this workspace.'

  const { error } = await ctx.db.rpc('delete_workspace_custom_role',{ wid,custom_role:roleId })
  if (error?.code === '23503') return 'Reassign everyone using this role before deleting it.'
  if (error?.code === '42501') return 'Only workspace owners can manage custom roles.'
  if (error?.code === 'PT429') return 'Too many access changes. Try again in a minute.'
  if (error && error.code !== 'P0002') return 'The role could not be deleted. Try again.'
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}


const editableBuiltinRole = z.enum(workspaceRoles).exclude(['owner'])
const builtinRoleName = z.string().trim().min(1).max(60)

async function updateBuiltinRole(wid: string, role: string, name: string | null, archived: boolean | null) {
  const ctx = await requireWorkspace(wid)
  if (ctx.role !== 'owner' || !editableBuiltinRole.safeParse(role).success) {
    return 'Only workspace owners can manage editable workspace roles.'
  }
  const { error } = await ctx.db.rpc('save_workspace_builtin_role',{
    wid, builtin_role:role, role_name:name, archive_role:archived,
  })
  if (error?.code === '23505' || error?.code === '23514') return 'Choose a unique role name of up to 60 characters.'
  if (error?.code === 'PT409') return 'Wait for pending invitations for this role to be accepted or expire before archiving it.'
  if (error?.code === 'PT429') return 'Too many access changes. Try again in a minute.'
  if (error) return 'The role could not be updated. Try again.'
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}

export async function renameBuiltinRole(wid: string, role: string, _previous: string, form: FormData): Promise<string> {
  const name = builtinRoleName.safeParse(form.get('name'))
  if (!name.success) return 'Enter a role name of up to 60 characters.'
  return updateBuiltinRole(wid,role,name.data,null)
}

export async function setBuiltinRoleArchived(wid: string, role: string, archived: boolean): Promise<string> {
  return updateBuiltinRole(wid,role,null,archived)
}

export async function saveBuiltinRolePermissions(wid: string, role: string, _previous: string, form: FormData): Promise<string> {
  const ctx = await requireWorkspace(wid)
  if (!ctx.platformAdmin || !editableBuiltinRole.safeParse(role).success) return 'Only the Super Admin can change these permissions.'
  const sections: Record<string,boolean> = {}
  for (const feature of workspaceFeatureKeys) {
    const access = form.get(feature)
    if (access==='allow' || access==='block') sections[feature] = access==='allow'
    else if (access!=='inherit') return 'Choose a valid setting for every section.'
  }
  const {error} = await ctx.db.rpc('save_workspace_builtin_permissions',{
    wid,builtin_role:role,sections,restrict_writes:form.get('read_only')==='yes',
  })
  if (error?.code==='PT429') return 'Too many access changes. Try again in a minute.'
  if (error) return 'The permissions could not be saved. Try again.'
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}
