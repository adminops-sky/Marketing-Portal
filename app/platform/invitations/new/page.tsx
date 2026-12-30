import { notFound } from 'next/navigation'
import { z } from 'zod'
import { authenticated } from '@/lib/supabase'
import { managesRole } from '@/modules/workspace/contracts'
import { readPermissionGroups } from '@/modules/workspace/permission-group-data'
import { platformNavigationRole, requireWorkspace } from '@/modules/workspace/session'
import { staffManagerOptions } from '@/modules/workspace/staff-manager-options'
import { WorkspaceInvitationForm, type WorkspaceInvitationChoices } from './invitation-form'
import { PlatformHeader } from '../../platform-header'
import styles from '../../platform.module.css'

export const metadata={title:'Invite workspace member'}
const pageSize=30

export default async function NewWorkspaceInvitation({searchParams}:{
  searchParams:Promise<{workspace?:string|string[];q?:string|string[]}>
}) {
  const [actor,params,{db,user,email,displayName,avatarRevision}]=await Promise.all([platformNavigationRole(),searchParams,authenticated()])
  if (!actor) notFound()
  const workspace=z.uuid().safeParse(params.workspace).data
  if (params.workspace && !workspace) notFound()
  const query=typeof params.q==='string' ? params.q.trim().slice(0,100) : ''
  const rows=await db.rpc('platform_invitation_workspaces').order('name').order('id').limit(pageSize+1)
  const listed=rows.data?.slice(0,pageSize) ?? []
  const initial=workspace ? listed.find(item=>item.id===workspace) : !query && listed.length===1 ? listed[0] : null
  const selection=workspace && !initial ? await db.rpc('platform_invitation_workspaces').eq('id',workspace).maybeSingle() : null
  const selected=selection?.data ?? initial
  let choices:WorkspaceInvitationChoices|null=null
  let choicesError=selection?.error ? 'The selected workspace could not be checked. Reload to try again.'
    : selection && !selection.data ? 'You do not have invitation access to the selected workspace. Choose another workspace.' : undefined
  if (selected) {
    const ctx=await requireWorkspace(selected.id)
    if ((!ctx.platformAdmin && ctx.role!=='admin') || ctx.sectionLevels.staff!=='full' || !ctx.features.includes('staff')) {
      choicesError='Workspace invitations require full Staff access.'
    } else if (!ctx.roleSettingsAvailable) {
      choicesError='Workspace roles are unavailable. Reload to check the current role options.'
    } else {
      const departmentRequest=Promise.resolve(ctx.db.from('workspace_departments').select('code,name')
        .eq('workspace_id',selected.id).order('name').order('code'))
      const [departments,groups,managers]=await Promise.all([
        departmentRequest,
        ctx.platformAdmin ? readPermissionGroups(ctx.db,selected.id) : null,
        staffManagerOptions(ctx,departmentRequest.then(result=>new Map(result.data?.map(row=>[row.code,row.name])))),
      ])
      const roles=ctx.builtinRoles.filter(role=>!role.archived && role.code!=='owner' && managesRole(ctx.role,role.code))
        .map(role=>({value:role.code,label:role.name}))
      if (groups?.status==='schema') {
        choicesError='Permission groups require the current database update before workspace invitations can be created.'
      } else if (groups?.status==='failed') {
        choicesError='Permission groups could not load. Reload to try again. Reference '+groups.reference+'.'
      } else if (departments.error || !managers || (groups && groups.status!=='ready')) {
        choicesError='Workspace invitation options could not load. Reload the page before inviting this person.'
      } else if (!roles.length) {
        choicesError='There are no eligible roles in this workspace.'
      } else {
        choices={roles,departments:departments.data,managers,groups:groups?.groups.filter(group=>!group.archived)??[],
          hasOwnerAuthority:ctx.platformAdmin}
      }
    }
  }
  return <main className={styles.page}>
    <PlatformHeader viewer={user} email={email} name={displayName} photo={avatarRevision} superAdmin={actor==='super-admin'}/>
    <div className={styles.heading}>
      <div><h1>Invite workspace member</h1>
        <p>Choose the workspace and the role the recipient will receive after accepting.</p></div>
    </div>
    <section className={styles.directory} aria-label="Workspace invitation">
      {rows.error ? <p className={styles.empty} role="alert">Invitation workspaces could not load. Reload to try again.</p>
        : <WorkspaceInvitationForm workspaces={listed} hasMore={(rows.data?.length??0)>pageSize}
          selected={selected??null} query={query} choices={choices} choicesError={choicesError}/>}
    </section>
  </main>
}
