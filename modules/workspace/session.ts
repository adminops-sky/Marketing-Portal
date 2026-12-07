import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { z } from 'zod'
import { authenticated } from '@/lib/supabase'
import { canOpenListening, roleLabels, workspaceRoles } from './contracts'
import { workspaceFeatureKeys, type WorkspaceFeature } from './features'

export const workspaceAccessLevels = ['view', 'editor', 'full'] as const
export type WorkspaceAccessLevel = (typeof workspaceAccessLevels)[number]
export const workspaceAccessLabels: Record<WorkspaceAccessLevel, string> = {
  view: 'View', editor: 'Editor', full: 'Full access',
}

export const canAdministerAccounts = cache(async () => {
  const { db } = await authenticated()
  const { data } = await db.rpc('can_administer_accounts')
  return data === true
})

export const hasPlatformAccess = cache(async () => {
  const { db } = await authenticated()
  const { data, error } = await db.rpc('is_platform_admin')
  if (error && !['PGRST202', '42883'].includes(error.code)) {
    console.error('Platform access lookup failed', { code: error.code })
  }
  return data === true
})

export const platformNavigationRole = cache(async () => {
  if (await hasPlatformAccess()) return 'super-admin'
  const { db, user } = await authenticated()
  const { data, error } = await db.from('workspace_members').select('workspace_id')
    .eq('user_id', user).eq('role', 'admin').limit(1)
  if (error) throw new Error('Workspace Admin access lookup failed')
  return data.length ? 'workspace-admin' : null
})

export async function workspaceEntry() {
  const { db, user } = await authenticated()
  const entry = await db.rpc('portal_entry_workspace')
  if (!entry.error || !['PGRST202','42883'].includes(entry.error.code))
    return { id:entry.data, error:entry.error }

  // Databases awaiting the migration still expose the existing membership and demo lookups.
  if (await hasPlatformAccess()) return { id:null, error:null }
  const demo = await db.rpc('my_demo_workspace')
  if (demo.error) return { id:null, error:demo.error }
  const memberships = db.from('workspace_members').select('workspace_id').eq('user_id',user)
  if (demo.data) memberships.neq('workspace_id',demo.data)
  const { data, error } = await memberships.order('joined_at',{ascending:false}).order('workspace_id').limit(1).maybeSingle()
  return { id:data?.workspace_id ?? null, error }
}

export const requireWorkspace = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) notFound()
  const auth = await authenticated()
  const membershipQuery = async () => {
    const current = await auth.db.from('workspace_members').select('role,department_code,access_level')
      .eq('workspace_id', id).eq('user_id', auth.user).maybeSingle()
    if (!current.error || !['42703', 'PGRST204'].includes(current.error.code)) return current
    const legacy = await auth.db.from('workspace_members').select('role,department_code')
      .eq('workspace_id', id).eq('user_id', auth.user).maybeSingle()
    return { error: legacy.error, data: legacy.data && { ...legacy.data, access_level: 'full' as const } }
  }
  const [membership, workspace, access, platformAdmin, roleOptions, accountName] = await Promise.all([
    membershipQuery(),
    auth.db.from('workspaces').select('id,name').eq('id', id).maybeSingle(),
    auth.db.rpc('workspace_feature_access',{wid:id}),
    hasPlatformAccess(),
    auth.db.rpc('workspace_builtin_roles',{wid:id}),
    auth.db.rpc('current_account_display_name'),
  ])
  if (membership.error || workspace.error) {
    console.error('Workspace lookup failed', { membership:membership.error?.code, workspace:workspace.error?.code })
    throw new Error('Workspace lookup failed')
  }
  const role = z.enum(workspaceRoles).safeParse(platformAdmin ? 'owner' : membership.data?.role)
  if (!role.success || !workspace.data) notFound()
  if (access.error) {
    const reason = ['PGRST202','42883'].includes(access.error.code) ? 'schema' : 'retry'
    redirect('/workspace-access?workspace=' + id + '&reason=' + reason)
  }
  const department = platformAdmin ? null : membership.data?.department_code ?? null
  const defaultLevel = membership.data?.access_level ?? 'full'
  const bySection = new Map(access.data.map(row=>[row.feature,row]))
  const features = workspaceFeatureKeys.filter(feature=>bySection.get(feature)?.allowed)
  const sectionLevels = Object.fromEntries(workspaceFeatureKeys.map(feature=>{
    const section = bySection.get(feature)
    return [feature, section?.allowed ? section.access_level ?? defaultLevel : 'view']
  })) as Record<WorkspaceFeature,WorkspaceAccessLevel>
  if (roleOptions.error && !['PGRST202','42883'].includes(roleOptions.error.code)) {
    console.error('Workspace role options lookup failed', { code: roleOptions.error.code })
  }
  const builtinRoles = workspaceRoles.map(code => {
    const option = roleOptions.data?.find(item=>item.role_code===code)
    return { code, name:option?.name ?? roleLabels[code], archived:option?.archived ?? false }
  })
  const roleNames = Object.fromEntries(builtinRoles.map(option=>[option.code,option.name])) as typeof roleLabels
  const listening = features.includes('listening')
  return { ...auth, displayName:accountName.data ?? auth.displayName, workspace: workspace.data, role: role.data, platformAdmin, sectionLevels, department, features, builtinRoles, roleNames, roleSettingsAvailable:!roleOptions.error, listening,
    listeningWrite: listening && sectionLevels.listening !== 'view' && canOpenListening(role.data,department) }
})

export async function requireWorkspaceFeature(id: string, feature: WorkspaceFeature, minimum: WorkspaceAccessLevel = 'view') {
  const ctx = await requireWorkspace(id)
  if (!ctx.features.includes(feature) || workspaceAccessLevels.indexOf(ctx.sectionLevels[feature]) < workspaceAccessLevels.indexOf(minimum)) notFound()
  return ctx
}
