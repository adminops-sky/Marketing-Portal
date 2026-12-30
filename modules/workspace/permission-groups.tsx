import { AdminAssignments } from '@/modules/administration/admin-assignments'
import type { CustomRole } from '@/modules/administration/custom-role-permissions'
import Link from 'next/link'
import { Suspense } from 'react'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { GroupEditor, GroupAssignment, RetryPermissionGroups } from './permission-group-controls'
import { readPermissionGroups, type PermissionGroupFailure } from './permission-group-data'
import { workspaceFeatures, isWorkspaceFeature } from './features'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function mayManagePermissionGroups(ctx:Context) {
  return (ctx.role==='owner' || ctx.role==='admin') && ctx.sectionLevels.staff==='full' && ctx.features.includes('staff')
}

export function PermissionGroupsUnavailable({failure}:{failure:PermissionGroupFailure}) {
  return <div className="notice warning flex-wrap" role="status">
    {failure.status==='schema' ? <>Permission groups require a workspace database update. Contact your portal administrator.</>
      : failure.status==='forbidden' ? <>You no longer have access to manage these permission groups.</>
      : failure.status==='session' ? <>Your session ended. <Link className="quiet-link" href="/login">Sign in again</Link></>
      : failure.status==='failed' && <>
        <span>Permission groups could not load. Reference <code>{failure.reference}</code></span>
        <RetryPermissionGroups/>
      </>}
  </div>
}

export function PermissionGroups({ctx,member,roles}:{ctx:Context;member?:string;roles?:CustomRole[]}) {
  if (!mayManagePermissionGroups(ctx)) return null
  return <Suspense fallback={<p className="notice" role="status">Loading permission groups…</p>}>
    <PermissionGroupCatalog ctx={ctx} member={member} roles={roles}/>
  </Suspense>
}

async function PermissionGroupCatalog({ctx,member,roles}:{ctx:Context;member?:string;roles?:CustomRole[]}) {
  const wid = ctx.workspace.id
  const result = await readPermissionGroups(ctx.db,wid,member)
  if (result.status!=='ready') return <PermissionGroupsUnavailable failure={result}/>
  const { groups } = result
  if (member) {
    const active=groups.filter(group=>!group.archived)
    if (!active.length) return <section className="panel">
      <div className="panel-header flex-wrap gap-3">
        <div><h2>Permission groups</h2>
          <p>A group sets the level of its sections for the people in it. That can be more or less than their role gives.</p>
        </div>
        <Link className="quiet-link" href={workspaceViewPath(wid,'roles')+'#permission-groups'}>Set up permission groups</Link>
      </div>
    </section>
    return <GroupAssignment key={member+JSON.stringify(active)} wid={wid} member={member} groups={active}/>
  }
  const admins = roles ? await ctx.db.rpc('workspace_admin_assignments',{wid}) : null
  return <>
    {admins?.error ? <p role="status" className="notice warning">Administrator assignments could not load.</p>
      : admins && roles && <AdminAssignments wid={wid} user={ctx.user} people={admins.data} groups={groups.filter(g=>!g.archived)}
        roles={[
          ...ctx.builtinRoles.filter(role=>role.code!=='owner' && role.code!=='admin')
            .map(role=>({value:role.code,label:role.name,archived:role.archived})),
          ...roles.map(role=>({value:role.role_id,label:role.name})),
        ]}/>}
  <section className="panel scroll-mt-24" id="permission-groups" aria-labelledby="permission-groups-heading">
    <div className="panel-header flex-wrap gap-2">
      <div><h2 id="permission-groups-heading">Permission groups</h2>
        <p>Each member has one primary role. Assign multiple groups in Staff management to adjust section access within that role’s limits.</p>
      </div>
      <GroupEditor wid={wid} key={groups.length}/>
    </div>
    {!groups.length ? <p className="px-4 pb-4 text-sm text-muted-foreground">No groups yet. Create a group to share permissions across roles.</p>
      : <ul className="divide-y">{groups.map(group=><li key={group.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
          <strong dir="auto">{group.name}</strong> <span className="badge">{group.archived?'Archived':'Active'}</span>
          <span className="ms-2">{group.member_count} {group.member_count===1?'member':'members'}</span>
          {group.purpose && <p dir="auto">{group.purpose}</p>}
          <p className="text-muted-foreground">{Object.entries(group.entries).map(([key,value])=>
            (isWorkspaceFeature(key)?workspaceFeatures[key].label:key)+' · '+value.level+(value.blocked.length?' (restricted)':'')).join(', ')}</p>
        </div>
        {!group.archived && <GroupEditor wid={wid} group={group} key={group.revision}/>}
      </li>)}</ul>}
  </section>
  </>
}
