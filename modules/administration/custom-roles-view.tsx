import { Suspense } from 'react'
import { WorkspaceCrmRoles } from '@/modules/workspace/staff-crm'
import { PermissionGroups } from '@/modules/workspace/permission-groups'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Plus, ShieldCheck } from 'lucide-react'
import { z } from 'zod'
import { Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { buttonVariants } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { canAssignTaskTo, canSupervise, roleLabels, taskOperators, workspaceRoles, type BuiltinRoleOption, type Role } from '@/modules/workspace/contracts'
import { workspaceFeatures, isWorkspaceFeature } from '@/modules/workspace/features'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import type { requireWorkspace } from '@/modules/workspace/session'
import { deleteCustomRole, setBuiltinRoleArchived } from './custom-role-actions'
import { BuiltinRoleForm, BuiltinRolePermissions, CustomRoleForm } from './custom-role-form'
import { builtinRoleEditor, customRoleAccessLabels, customRoleEditor } from './custom-role-permissions'

const roleDescriptions: Record<Role,string> = {
  owner: 'Manages workspace settings, staff access, and custom roles.',
  admin: 'Administers workspace operations, integrations, and permitted staff access.',
  md: 'Oversees work across departments and reviews department heads’ work.',
  head: 'Coordinates department work, delegates tasks, and reviews time entries.',
  manager: 'Manages marketing work and reviews tasks within their department.',
  lead: 'Coordinates team assignments and reviews work from members and analysts.',
  member: 'Works on assigned tasks and logs their own time.',
  analyst: 'Works on assigned tasks and reviews market signals when permitted.',
  viewer: 'Reads permitted workspace sections without making changes.',
}

// Admins cannot manage people in these roles, so they cannot change the roles either.
const adminProtected:Role[] = ['admin','md']
const manages: Partial<Record<Role,string>> = {
  owner:'Every role', admin:'Department head and below', md:'Invites and removes staff',
}

// Read from the same rules that guard the actions, so this table cannot drift from what people can do.
function RoleHierarchy({roles}:{roles:BuiltinRoleOption[]}) {
  const name=(code:Role)=>roles.find(role=>role.code===code)?.name ?? roleLabels[code]
  const list=(codes:Role[])=>codes.length ? codes.map(name).join(', ') : '—'
  return <section className="panel" aria-labelledby="role-hierarchy">
    <header className="panel-header"><div><h2 id="role-hierarchy">Role hierarchy</h2>
      <p>Highest role first. Heads, managers and leads assign work inside their own department.</p></div></header>
    <Table>
      <TableHeader><TableRow><TableHead>Role</TableHead><TableHead>Assigns tasks to</TableHead>
        <TableHead>Manages access for</TableHead><TableHead>Reports to</TableHead></TableRow></TableHeader>
      <TableBody>{workspaceRoles.map((role,index)=>{
        const reports=workspaceRoles.filter(target=>target!==role && canAssignTaskTo(role,'x',target,'x',false) && target!=='viewer')
        return <TableRow key={role}>
          <TableHead scope="row"><span className="me-2 tabular-nums text-muted-foreground">{index+1}</span><bdi>{name(role)}</bdi></TableHead>
          <TableCell className="whitespace-normal">{reports.length>4 ? 'Themself and everyone below' : taskOperators.includes(role) ? 'Themself, '+list(reports) : '—'}</TableCell>
          <TableCell className="whitespace-normal">{manages[role] ?? '—'}</TableCell>
          <TableCell className="whitespace-normal">{list(workspaceRoles.filter(boss=>boss!==role && canSupervise(boss,role)).slice(-2))}</TableCell>
        </TableRow>
      })}</TableBody>
    </Table>
  </section>
}

function BuiltInRoles({ workspace, roles, editable, protectAdmin=false }: { workspace:string; roles:BuiltinRoleOption[]; editable:boolean; protectAdmin?:boolean }) {
  const path = workspaceViewPath(workspace,'roles')
  return <section className="panel" aria-labelledby="built-in-roles">
    <header className="panel-header">
      <div><h2 id="built-in-roles">Built-in roles</h2>
        <p>Rename roles for this workspace or archive roles you no longer assign.</p>
      </div>
    </header>
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-y border-border bg-muted/50 px-4 py-3">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true"/>
      <div className="min-w-0 flex-[1_1_14rem]">
        <h3 className="text-sm font-semibold">Super Admin</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">Manages all workspaces from platform administration.</p>
      </div>
      <span className="badge">Protected platform role</span>
    </div>
    <ul className="m-0 list-none divide-y divide-border p-0" aria-label="Built-in workspace roles">
      {roles.map(role=><li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" key={role.code}>
        <div className="min-w-0 flex-[1_1_16rem]">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold wrap-anywhere"><bdi>{role.name}</bdi></h3>
            {(role.code==='owner' || (protectAdmin && adminProtected.includes(role.code))) && <span className="badge">Protected</span>}
            {role.archived && <span className="badge">Archived</span>}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{roleDescriptions[role.code]}</p>
        </div>
        {editable && role.code!=='owner' && !(protectAdmin && adminProtected.includes(role.code)) && <div className="flex flex-wrap gap-2">
          <Link className={buttonVariants({variant:'outline',size:'sm'})} href={path+'?role='+role.code}
            aria-label={'Edit '+role.name}>Edit role</Link>
          {!role.archived && <RecordRemovalDialog label="Archive role" accessibleLabel={'Archive '+role.name}
            size="sm" pendingLabel="Archiving…" action={setBuiltinRoleArchived.bind(null,workspace,role.code,true)}
            description={<>Archive <strong className="wrap-anywhere">{role.name}</strong> to hide it from new assignments and invitations. Current members keep their access.</>}/>}
        </div>}
      </li>)}
    </ul>
  </section>
}

export async function CustomRoles({ ctx, editing }: { ctx: Awaited<ReturnType<typeof requireWorkspace>>; editing: unknown }) {
  if (!['admin','owner'].includes(ctx.role) || !ctx.features.includes('staff')) notFound()
  const editable = ctx.sectionLevels.staff==='full'
  const canConfigure = ctx.platformAdmin || ctx.role==='admin'
  const wid = ctx.workspace.id
  const path = workspaceViewPath(wid,'roles')
  const { data:roles,error } = await ctx.db.rpc('workspace_custom_roles',{wid})

  if (error && ['PGRST202','42883'].includes(error.code)) return <>
    <PageHeading title="Workspace roles" description="Browse built-in roles and manage reusable workspace permissions."/>
    <p role="status" className="notice warning">Apply the custom roles migration to manage workspace roles.</p>
    <BuiltInRoles workspace={wid} roles={ctx.builtinRoles} editable={false}/>
  </>
  if (error) throw new Error('Workspace roles are unavailable')

  if (editing !== undefined) {
    if (!editable) notFound()
    const back = <Link className={buttonVariants({variant:'outline',size:'lg'})} href={path}>
      <ArrowLeft aria-hidden="true"/> Back to roles
    </Link>
    const builtin = ctx.roleSettingsAvailable && ctx.builtinRoles.find(option=>option.code===editing && option.code!=='owner' && !(ctx.role==='admin' && !ctx.platformAdmin && adminProtected.includes(option.code)))
    if (builtin) {
      const result = canConfigure ? await ctx.db.rpc('read_workspace_builtin_permissions',{wid,builtin_role:builtin.code}) : null
      const permissions = builtinRoleEditor.safeParse(result?.data).data
      return <>
        <PageHeading title={'Edit '+builtin.name}
          description={canConfigure ? 'Manage this built-in role in the current workspace.' : 'Rename this role throughout the workspace.'} action={back}/>
        <div className="grid max-w-5xl gap-4">
          <BuiltinRoleForm workspace={wid} role={builtin}/>
          {permissions && <BuiltinRolePermissions workspace={wid} role={builtin} policy={permissions}/>}
          {result && !permissions && <p role="status" className="notice warning">
            {result.data && !result.error ? 'Apply the role section access database update to edit permissions.' : 'Role permissions could not load. Reload to try again.'}
          </p>}
          {!result && <p className="text-sm text-muted-foreground">Section access is managed by administrators.</p>}
        </div>
      </>
    }
    const role = roles.find(item=>item.role_id===editing)
    if (editing !== 'new' && (!z.uuid().safeParse(editing).success || !role)) notFound()
    const result = await ctx.db.rpc('read_workspace_custom_role_editor',{wid,role_id:role?.role_id??'00000000-0000-0000-0000-000000000000'})
    const policy = role ? customRoleEditor.safeParse(result.data).data : undefined
    return <>
      <PageHeading title={role ? 'Edit '+role.name : 'Create custom role'}
        description={role ? 'Changes apply to every member assigned this role.' : 'Choose the sections members can open with this role.'}
        action={back}/>
      {result.error || (role && !policy) ? <p role="status" className="notice warning">
        {['PGRST202','42883'].includes(result.error?.code??'') ? 'Apply the role section access database update to edit permissions.' : 'Role permissions could not load. Reload to try again.'}
      </p> : <CustomRoleForm workspace={wid} roleId={role?.role_id} role={policy}/>}
    </>
  }

  return <>
    <PageHeading title="Workspace roles" description="Browse built-in roles and create reusable access settings for your staff."
      action={<div className="flex flex-wrap gap-2">
        <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'staff')}>Open Staff management</Link>
        {editable && <Link className={buttonVariants({size:'lg'})} href={path+'?role=new'}><Plus aria-hidden="true"/> Create role</Link>}
      </div>}/>
    <div className="grid gap-4">
      <RoleHierarchy roles={ctx.builtinRoles}/>
      <section className="panel" aria-labelledby="custom-roles">
        <header className="panel-header"><div><h2 id="custom-roles">Custom roles</h2>
          <p>Assign custom roles from Staff management.</p></div></header>
        {roles.length ? <ul className="m-0 list-none divide-y divide-border border-t border-border p-0">
          {roles.map(role=><li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-4 py-4" key={role.role_id}>
            <div className="min-w-0 flex-[1_1_16rem]">
              <h3 className="text-base font-semibold wrap-anywhere"><bdi>{role.name}</bdi></h3>
              <p className="text-sm text-muted-foreground">{customRoleAccessLabels[role.access_level]} · {role.member_count} {role.member_count===1 ? 'member' : 'members'}</p>
              {role.features.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">
                {role.features.filter(isWorkspaceFeature).map(feature=><span className="badge" key={feature}>{workspaceFeatures[feature].label}</span>)}
              </div>}
            </div>
            {editable && <div className="flex flex-wrap gap-2">
              <Link className={buttonVariants({variant:'outline',size:'sm'})} href={path+'?role='+role.role_id} aria-label={'Edit '+role.name}>Edit role</Link>
              {role.member_count===0 ? <RecordRemovalDialog label="Delete role" accessibleLabel={'Delete '+role.name}
                size="sm" pendingLabel="Deleting…" action={deleteCustomRole.bind(null,wid,role.role_id)}
                description={<>Permanently delete <strong className="wrap-anywhere">{role.name}</strong>?</>}/>
                : <small className="self-center text-muted-foreground">Reassign members to delete</small>}
            </div>}
          </li>)}
        </ul> : <Empty title="No custom roles">Create a role to choose which sections members can open.</Empty>}
      </section>
      <Suspense fallback={<p role="status">Loading CRM permissions…</p>}>
        <WorkspaceCrmRoles ctx={ctx}/>
      </Suspense>
      <PermissionGroups ctx={ctx} roles={roles}/>
      <BuiltInRoles workspace={wid} roles={ctx.builtinRoles} editable={editable && ctx.roleSettingsAvailable} protectAdmin={ctx.role==='admin' && !ctx.platformAdmin}/>
    </div>
  </>
}
