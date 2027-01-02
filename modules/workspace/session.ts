import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { z } from 'zod'
import { authenticated, sessionDatabase, type Database } from '@/lib/supabase'
import { readOnlyRoles, roleLabels, workspaceRoles } from './contracts'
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

type PortalSession = Awaited<ReturnType<typeof authenticated>>

const platformAccess = cache(async (db:PortalSession['db']) => {
  const { data, error } = await db.rpc('is_platform_admin')
  if (error && !['PGRST202', '42883'].includes(error.code)) {
    console.error('Platform access lookup failed', { code: error.code })
  }
  return data === true
})

export async function hasPlatformAccess() {
  return platformAccess((await authenticated()).db)
}

export const platformNavigationRole = cache(async (session?:PortalSession) => {
  const auth = session ?? await authenticated()
  if (auth.approval!=='approved') return null
  const { db, user } = auth
  if (await platformAccess(db)) return 'super-admin'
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

const contextRead = cache(async (db:Database,wid:string) => db.rpc('portal_workspace_context',{wid}))

/** A short failure says nothing about the person's access. The error screen keeps the address and can try again. */
function accessUnavailable({code,message}:{code:string;message:string}):never {
  console.error('Workspace access lookup failed',{code,message})
  throw new Error('Workspace access unavailable')
}

async function workspaceContext(auth:PortalSession,id:string,read=contextRead(auth.db,id)) {
  const {data,error}=await read
  if (!error) {
    if (!data || data.workspace?.id!==id) notFound()
    return [
      {data:data.membership,error:null},{data:data.workspace,error:null},{data:data.features,error:null},
      data.platform===true,{data:data.roles,error:null},{data:data.display_name,error:null},
    ] as const
  }
  // Older deployments expose only individual reads. Never retry a denied context with broader access.
  if (!['PGRST202','42883'].includes(error.code)) {
    if (error.code==='42501') notFound()
    accessUnavailable(error)
  }
  return Promise.all([
    auth.db.from('workspace_members').select('role,department_code,access_level')
      .eq('workspace_id', id).eq('user_id', auth.user).maybeSingle(),
    auth.db.from('workspaces').select('id,name').eq('id', id).maybeSingle(),
    auth.db.rpc('workspace_feature_access',{wid:id}),
    platformAccess(auth.db),
    auth.db.rpc('workspace_builtin_roles',{wid:id}),
    auth.db.rpc('current_account_display_name'),
  ])
}

// Route handlers can reuse their verified session without a second approval lookup.
export const requireWorkspace = cache(async (id: string, session?:PortalSession) => {
  if (!z.uuid().safeParse(id).success) notFound()
  // Sent together with the account check, and only used after it. The database makes its own check for this read.
  const db = session?.db ?? await sessionDatabase()
  const read = db ? contextRead(db,id) : undefined
  const auth = session ?? await authenticated()
  if (auth.approval!=='approved') notFound()
  const [membership,workspace,access,platformAdmin,roleOptions,accountName] = await workspaceContext(auth,id,read)
  const schemaError = '/workspace-access?workspace=' + id + '&reason=schema'
  if (membership.error && ['42703','PGRST204'].includes(membership.error.code)) redirect(schemaError)
  if (membership.error || workspace.error) {
    console.error('Workspace lookup failed', { membership:membership.error?.code, workspace:workspace.error?.code })
    throw new Error('Workspace lookup failed')
  }
  // Platform administrators have owner-equivalent policy scope, independent of membership.
  const membershipRole = membership.data?.role ?? null
  const role = z.enum(workspaceRoles).safeParse(platformAdmin ? 'owner' : membershipRole)
  if (!role.success || !workspace.data) notFound()
  if (access.error) {
    if (['PGRST202','42883','42703','PGRST204'].includes(access.error.code)) redirect(schemaError)
    accessUnavailable(access.error)
  }
  const department = platformAdmin ? null : membership.data?.department_code ?? null
  if (!Array.isArray(access.data) || access.data.some(row =>
    typeof row?.allowed !== 'boolean' || (row.allowed && !workspaceAccessLevels.includes(row.access_level))
  )) redirect(schemaError)
  const bySection = new Map(access.data.map(row=>[row.feature,row]))
  const features = workspaceFeatureKeys.filter(feature=>bySection.get(feature)?.allowed)
  const sectionLevels = Object.fromEntries(workspaceFeatureKeys.map(feature=>{
    const section = bySection.get(feature)
    return [feature, section?.allowed ? section.access_level : 'view']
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
  return { ...auth, displayName:accountName.data ?? auth.displayName, workspace: workspace.data, role: role.data, membershipRole, platformAdmin, sectionLevels, department, features, builtinRoles, roleNames, roleSettingsAvailable:!roleOptions.error, listening,
    listeningWrite: listening && sectionLevels.listening !== 'view' && !readOnlyRoles.includes(role.data) }
})

export async function requireWorkspaceFeature(id: string, feature: WorkspaceFeature, minimum: WorkspaceAccessLevel = 'view') {
  const ctx = await requireWorkspace(id)
  if (!ctx.features.includes(feature) || workspaceAccessLevels.indexOf(ctx.sectionLevels[feature]) < workspaceAccessLevels.indexOf(minimum)) notFound()
  return ctx
}

export async function requireWorkspaceDeletion(wid:string) {
  const ctx=await requireWorkspace(wid)
  if (ctx.role==='owner') return ctx
  if (ctx.role!=='admin') notFound()
  const permission=await ctx.db.rpc('can_delete_workspace',{wid:ctx.workspace.id})
  if (permission.error || permission.data!==true) notFound()
  return ctx
}
