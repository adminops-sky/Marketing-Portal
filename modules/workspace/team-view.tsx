import { Suspense, type ComponentProps, type ReactNode } from 'react'
import { DataTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { sortRows, tableState, type TableState } from '@/lib/table-state'
import { workspaceViewPath } from './navigation'
import { directoryFilters } from './directory-filters'
import directoryStyles from './directory.module.css'
import { reportingLines } from './reporting-lines'
import { staffInvitationHistory } from '@/modules/workspace/staff-email'
import { invitationRowKey, recentInvitationRows } from './staff-invitation'
import { FormSelect } from '@/components/ui/filter-select'
import Link from 'next/link'
import { UserPlus } from 'lucide-react'
import { z } from 'zod'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { InviteForm } from '@/components/invite-form'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { staffRecoveryRecipient } from '@/lib/password-recovery'
import { directory } from './data'
import { requireWorkspace } from './session'
import { Submit } from '@/components/submit'
import { updateMemberRole } from './invitations'
import { createDepartment, updateDepartment } from './department-actions'
import { roleHasNoDepartment, sourceAdmins, workspaceRoles, type Role } from './contracts'
import { PresenceStatus } from './presence'
import { ProfileAvatar } from './profile-avatar-image'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
import { memberProfilePath, memberProfiles, teamDirectoryScopedRoles } from './member-profiles'
import { DetailSheet } from './detail-sheet'
import { slicePage } from '@/lib/page-size'
import { StaffPasswordResetDialog } from './staff-dialogs'
import { StaffRowActions } from './staff-row-actions'
import { MemberLifecycleControls } from './member-lifecycle-controls'
import { InvitationCancelControl } from './invitation-cancel-control'
import { staffManagerOptions } from './staff-manager-options'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export async function Team({ ctx, query }: { ctx:Context; query:Record<string,string|string[]|undefined> }) {
  const wid = ctx.workspace.id
  const isAdmin = sourceAdmins.includes(ctx.role) && ctx.features.includes('staff')
  const canManageDepartments = ctx.sectionLevels[isAdmin?'staff':'team']==='full' && (isAdmin || (ctx.role==='md' && ctx.features.includes('team')))
  const inviteRoles = ctx.builtinRoles.filter(({code,archived})=>!archived && code!=='owner' && (ctx.role!=='md'||code!=='admin'))
  const directoryRead = directory(ctx)
  const details = directoryRead.then(rows=>memberDetails(ctx,rows.map(member=>member.member_id)))
  const departmentRead = Promise.resolve(ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid).order('name'))
  const [members, membershipRows, departmentRows, assignments, destinations, managers, delegatedInvitations] = await Promise.all([
    directoryRead,
    ctx.db.from('workspace_members').select('user_id,department_code').eq('workspace_id',wid),
    departmentRead,
    directoryRead.then(rows=>rows.length ? ctx.db.rpc('workspace_member_custom_roles',{wid,member_ids:rows.map(member=>member.member_id)}) : null),
    ctx.role==='md' && canManageDepartments ? ctx.db.rpc('member_move_destinations',{wid}) : null,
    canManageDepartments && inviteRoles.length ? staffManagerOptions(ctx,departmentRead.then(({data})=>new Map(data?.map(d=>[d.code,d.name])))) : [],
    ['md','head','lead'].includes(ctx.role) ? staffInvitationHistory(ctx.db,wid) : null,
  ])
  if (membershipRows.error || departmentRows.error) throw new Error('Departments are unavailable')
  const departments = new Map(membershipRows.data.map(member=>[member.user_id,member.department_code]))
  if (assignments?.error && !['PGRST202','42883'].includes(assignments.error.code)) throw new Error('Team roles are unavailable')
  const customRoles = new Map(assignments?.data?.map(row=>[row.member_id,row]))
  const customRoleOptions = [...new Map(assignments?.data?.map(row=>[row.role_id,row.name]))]
    .sort(([, first],[, second])=>first.localeCompare(second))
  const {q}=directoryFilters(query)
  const roleFilter = z.union([z.enum(workspaceRoles),z.uuid(),z.literal('super_admin')]).safeParse(query.role).data ?? ''
  const table=tableState(workspaceViewPath(ctx.workspace.id,'team'),query,{sorts:['name','role','department'],sort:'name',filters:{q,role:roleFilter}})
  const scoped = teamDirectoryScopedRoles.includes(ctx.role)
  const recentInvitations = recentInvitationRows(delegatedInvitations?.data ?? [])
  return <>
    <PageHeading title={isAdmin?'User management':'Team'}
      description={isAdmin ? 'Invite teammates and manage their workspace roles and departments.'
        : scoped ? 'Find people in your team and reporting lines.' : 'See who has access to this workspace.'}
      action={ctx.role==='owner' && <Link href={'/w/'+ctx.workspace.id+'/settings/team'} className={buttonVariants({variant:'outline',size:'lg'})}>
        Staff details and departments
      </Link>}/>
    {recentInvitations.length>0 && <section className="panel" aria-labelledby="team-invitations">
      <div className="panel-header"><h2 id="team-invitations">Your invitations</h2></div>
      <ul className="divide-y px-4">{recentInvitations.map(invite=>
        <li key={invitationRowKey(invite)} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <span><bdi>{invite.email}</bdi> <small className="capitalize">{invite.status}</small></span>
          <InvitationCancelControl invite={invite} from="team"/>
        </li>)}</ul>
    </section>}
    {ctx.sectionLevels.team==='full' && ctx.role==='md' && <details className="panel create-panel">
      <summary>Create department</summary>
      <form className="form-grid" action={createDepartment.bind(null,ctx.workspace.id)}>
        <Field label="Department name"><Input name="name" maxLength={60} required/></Field>
        <Field label="Department code"><Input name="code" pattern="[A-Za-z][A-Za-z0-9]{1,7}" maxLength={8} required/></Field>
        <div className="form-actions"><Submit>Create department</Submit></div>
      </form>
    </details>}
    {canManageDepartments && inviteRoles.length > 0 && <details className="panel create-panel">
      <summary><UserPlus size={18}/> Invite teammate</summary>
      <InviteForm departments={departmentRows.data} workspace={ctx.workspace.id} roles={inviteRoles} managers={managers ?? []}/>
    </details>}
    <TablePanel fill id="team-members" label="Workspace member directory">
      <TableFilters label="Member directory" table={table}>
        <TableSearch label="Find a member" placeholder="Name, job title or email" value={q}/>
        <FormSelect label="Workspace role" hideLabel name="role" defaultValue={roleFilter}
          options={[{value:'',label:'All roles'}, {value:'super_admin',label:'Super Admin'}, ...workspaceRoles.map(value=>({value,label:ctx.roleNames[value]})),
            ...customRoleOptions.map(([value,label])=>({value,label}))]}/>
      </TableFilters>
      {members.length===200 && <p className="notice">This list shows up to 200 members.</p>}
      <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable label="Members" table={table} columns={memberColumns({access:canManageDepartments})}/>}>
        <TeamRows ctx={ctx} q={q} roleFilter={roleFilter} table={table} members={members} details={details} customRoles={customRoles} isAdmin={isAdmin}
          canManageDepartments={canManageDepartments} departments={departmentRows.data} departmentOf={departments} destinations={destinations?.data ?? []}/>
      </Suspense>
    </TablePanel>
  </>
}

type Member=Awaited<ReturnType<typeof directory>>[number]
const memberDetails=(ctx:Context,ids:string[])=>Promise.all([memberProfiles(ctx,ids),reportingLines(ctx,ids)])
type CustomRole={role_id:string;name:string}
type TeamRow=Member & {id:string;name:string;title:string|null;role:string;department:string;platform:boolean;you:boolean;profile:boolean;line:string;photo?:string;controls:ReactNode}

async function TeamRows({ctx,q,roleFilter,table,members,details,customRoles,departmentOf,departments,destinations,canManageDepartments,isAdmin}:{
  ctx:Context;q:string;roleFilter:string;table:TableState;members:Member[];details:ReturnType<typeof memberDetails>;customRoles:Map<string,CustomRole>;departmentOf:Map<string,string|null>
  departments:{code:string;name:string}[];destinations:ComponentProps<typeof MemberLifecycleControls>['destinations'];canManageDepartments:boolean;isAdmin:boolean
}) {
  const wid=ctx.workspace.id
  const [profiles,lines]=await details
  const departmentNames=new Map(departments.map(({code,name})=>[code,name]))
  const all=members.map(member=>{
    const profile=profiles.get(member.member_id), custom=customRoles.get(member.member_id)
    const platform=profile?.member_role==='super_admin', code=departmentOf.get(member.member_id)
    return {...member,id:member.member_id,platform,profile:!!profile,you:member.member_id===ctx.user,
      name:profile?.display_name || member.email || 'Email unavailable',title:profile?.job_title ?? null,
      roleKey:platform ? 'super_admin' : custom?.role_id ?? member.member_role,
      role:platform ? 'Super Admin' : custom?.name ?? ctx.roleNames[member.member_role as Role] ?? member.member_role,
      department:code ? departmentNames.get(code) ?? code : 'Unassigned',line:lines?.get(member.member_id) ?? 'Unavailable'}
  })
  const needle=q.toLowerCase()
  const found=sortRows(all.filter(member=>(!roleFilter || member.roleKey===roleFilter)
    && [member.email,member.name,member.title,member.role].some(value=>value?.toLowerCase().includes(needle))),table.sort,(row,key)=>row[key as 'name'|'role'|'department'])
  const {rows,page}=slicePage(found,table.page,table.size)
  const photos=await workspaceAvatarPhotos(ctx,rows.map(member=>member.id))
  const editableRoles=ctx.builtinRoles.filter(({code})=>code!=='owner' && (ctx.role==='owner'||!['admin','md'].includes(code)))
  const controls=(member:typeof rows[number])=>{
    const {id,name,platform,you,member_role:role}=member
    const email=member.email ?? 'Email unavailable', department=departmentOf.get(id)
    const protectedMember=you || platform || role==='owner' || (ctx.role!=='owner'&&['admin','md'].includes(role))
    const canRemove=!you && (ctx.platformAdmin || (!platform && (ctx.role==='owner' || (role!=='owner' && (ctx.role==='admin' || role!=='admin')))))
    const canEditRole=isAdmin && ctx.sectionLevels.staff==='full' && !protectedMember && !customRoles.has(id)
    const canEditDepartment=!protectedMember && !roleHasNoDepartment(role)
    const resetEmail=isAdmin && ctx.sectionLevels.staff==='full' && !protectedMember ? staffRecoveryRecipient(ctx.role,ctx.user,id,member) : null
    if (!canEditRole && !canEditDepartment && !canRemove) return <small>{you?'Your account':'Protected role'}</small>
    return <StaffRowActions name={name} removalActions={canRemove && <MemberLifecycleControls wid={wid} member={id}
      name={email} email={null} filters="view=team" destinations={protectedMember ? [] : destinations}/>}>
      {(canEditRole || canEditDepartment) && <DetailSheet key={role+':'+(department??'')} title="Edit member access" description={email}
        label="Edit access" accessibleLabel={'Edit access for '+email}>
        {canEditRole && <section className={styles.sheetSection}>
          <form className="form-grid single" action={updateMemberRole.bind(null,wid)}>
            <input type="hidden" name="member" value={id}/>
            <FormSelect label="Workspace role" name="requested_role" defaultValue={role} aria-label={'Role for '+email}
              options={[...editableRoles.filter(option=>!option.archived || option.code===role).map(({code,name})=>({value:code,label:name})),
                ...(ctx.platformAdmin ? [{value:'super_admin',label:'Super Admin · All workspaces'}] : [])]}/>
            <div className="form-actions"><Submit>Update role</Submit></div>
          </form>
        </section>}
        {canEditDepartment && <section className={styles.sheetSection}>
          <form className="form-grid single" action={updateDepartment.bind(null,wid)}>
            <input type="hidden" name="member" value={id}/>
            <FormSelect label="Department" aria-label={'Department for '+email} name="department" defaultValue={department??''}
              options={[{value:'',label:'Unassigned',disabled:role==='head'}, ...departments.map(item=>({value:item.code,label:item.name}))]}/>
            <div className="form-actions"><Submit secondary>Save department</Submit></div>
          </form>
        </section>}
      </DetailSheet>}
      {resetEmail && <StaffPasswordResetDialog key={resetEmail} workspace={wid} member={id} email={resetEmail}/>}
    </StaffRowActions>
  }
  return <DataTable label="Members" table={{...table,page}} total={found.length} columns={memberColumns({wid,access:canManageDepartments})}
    rows={rows.map(member=>({...member,photo:photos.get(member.id),controls:canManageDepartments && controls(member)}))}
    empty={<Empty title="No matching members">Try a different name, job title, email or role.</Empty>}/>
}

function memberColumns({wid='',access}:{wid?:string;access:boolean}):Column<TeamRow>[] {
  return [
    {label:'Member',sort:'name',cell:({id,name,email,title,photo,profile,you})=><div className={styles.memberIdentity}>
      <ProfileAvatar initial={name} photoUrl={photo} size={32}/><div>{you || profile
        ? <Link className="quiet-link" href={memberProfilePath(wid,id,'team')}>{name}{you ? ' (you)' : ''}<span className="sr-only"> profile</span></Link>
        : <>{name}</>}
        {title && <small>{title}</small>}
        {email && email!==name && <small>{email}</small>}
        <PresenceStatus member={id}/>
      </div>
    </div>},
    {label:'Workspace role',sort:'role',cell:({role})=><span className="badge">{role}</span>},
    {label:'Department',sort:'department',cell:({department})=>department},
    {label:'Reports to',cell:({line})=><bdi>{line}</bdi>},
    ...(access ? [{label:'Access',corner:true,cell:({controls}:TeamRow)=><div className={directoryStyles.actions}>{controls}</div>}] : []),
  ]
}
