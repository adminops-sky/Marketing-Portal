'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { workspaceRoles } from '@/modules/workspace/contracts'
import { workspaceFeatureKeys } from '@/modules/workspace/features'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { customRoleAccessLevels, customRoleFeatures } from './custom-role-permissions'
import { builtinRoleEditor, customRoleEditor, type BuiltinRoleEditor, type CustomRoleEditor } from './custom-role-editor'

const roleFields = z.object({
  name:z.string().trim().min(1).max(60),
  access:z.enum(customRoleAccessLevels),
})

function sectionLevel(form:FormData,feature:string) {
  return z.enum(['default',...customRoleAccessLevels]).safeParse(form.get(feature+'-level'))
}

function editorError(code?:string) {
  if (code==='PT409') return 'Someone changed these permissions. Reopen the editor to see the current settings.'
  if (code==='PGRST202' || code==='42883') return 'The role section access database update is required before saving.'
  if (code==='PT429') return 'Too many access changes. Try again in a minute.'
  if (code==='23514') return 'Choose valid section permissions and access levels.'
  if (code==='42501') return 'You no longer have permission to change this role.'
  return 'The role settings could not be saved. Try again.'
}

export async function saveCustomRole(wid: string, roleId: string | null, expected:CustomRoleEditor|null, _previous: string, form: FormData): Promise<string> {
  const ctx = await requireWorkspaceFeature(wid,'staff','full')
  if (ctx.role !== 'owner' && ctx.role !== 'admin') return 'You cannot manage custom roles in this workspace.'
  if (roleId && !z.uuid().safeParse(roleId).success) return 'Choose a custom role from this workspace.'

  const input = roleFields.safeParse({ name:form.get('name'), access:form.get('access') })
  if (!input.success) return 'Enter a role name of up to 60 characters and choose a valid access level and permissions.'
  if (roleId ? !customRoleEditor.safeParse(expected).success : expected!==null) return 'Reopen the role editor to try again.'
  const features:string[]=[]
  const levels:Record<string,string>={}
  for (const feature of customRoleFeatures) {
    const visibility=form.get(feature)
    if (visibility==='block') continue
    const level=sectionLevel(form,feature)
    if (visibility!=='allow' || !level.success) return editorError('23514')
    if (level.data!=='default') {
      if (customRoleAccessLevels.indexOf(level.data)>customRoleAccessLevels.indexOf(input.data.access)) return editorError('23514')
      levels[feature]=level.data
    }
    features.push(feature)
  }

  const { error } = await ctx.db.rpc('save_workspace_custom_section_access', {
    wid,role_id:roleId,role_name:input.data.name,role_access:input.data.access,allowed_features:features,levels,expected,
  })
  if (error?.code === '23505') return 'A role with that name already exists.'
  if (error?.code === 'P0002') return 'This role was removed. Return to Workspace roles and choose a different role.'
  if (error) return editorError(error.code)
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}

export async function deleteCustomRole(wid: string, roleId: string): Promise<string> {
  const ctx = await requireWorkspaceFeature(wid,'staff','full')
  if (ctx.role !== 'owner' && ctx.role !== 'admin') return 'You cannot manage custom roles in this workspace.'
  if (!z.uuid().safeParse(roleId).success) return 'Choose a custom role from this workspace.'

  const { error } = await ctx.db.rpc('delete_workspace_custom_role',{ wid,custom_role:roleId })
  if (error?.code === '23503') return 'Reassign everyone using this role before deleting it.'
  if (error?.code === '42501') return 'You cannot manage custom roles in this workspace.'
  if (error?.code === 'PT429') return 'Too many access changes. Try again in a minute.'
  if (error && error.code !== 'P0002') return 'The role could not be deleted. Try again.'
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}


const editableBuiltinRole = z.enum(workspaceRoles).exclude(['owner'])
const builtinRoleName = z.string().trim().min(1).max(60)

async function updateBuiltinRole(wid: string, role: string, name: string | null, archived: boolean | null) {
  const ctx = await requireWorkspaceFeature(wid,'staff','full')
  if ((ctx.role !== 'owner' && (ctx.role !== 'admin' || role==='admin')) || !editableBuiltinRole.safeParse(role).success) {
    return 'You cannot change this workspace role.'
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

export async function saveBuiltinRolePermissions(wid: string, role: string, expected:BuiltinRoleEditor, _previous: string, form: FormData): Promise<string> {
  const ctx = await requireWorkspaceFeature(wid,'staff','full')
  // The database also keeps an Admin away from the Admin and Managing director roles.
  if ((ctx.role!=='owner' && ctx.role!=='admin') || !editableBuiltinRole.safeParse(role).success) return editorError('42501')
  if (!builtinRoleEditor.safeParse(expected).success) return 'Reopen the role editor to try again.'
  const sections: Record<string,boolean> = {}
  const levels:Record<string,string>={}
  for (const feature of workspaceFeatureKeys) {
    const access = form.get(feature)
    if (access==='allow' || access==='block') sections[feature] = access==='allow'
    else if (access!=='inherit') return 'Choose a valid setting for every section.'
    const level=sectionLevel(form,feature)
    if (!level.success) return editorError('23514')
    if (level.data!=='default') levels[feature]=level.data
  }
  const {error} = await ctx.db.rpc('save_workspace_builtin_section_access',{
    wid,builtin_role:role,sections,restrict_writes:form.get('read_only')==='yes',levels,expected,
  })
  if (error) return editorError(error.code)
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid,'roles')+'?notice=saved')
}
