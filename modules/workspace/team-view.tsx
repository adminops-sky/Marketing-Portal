import { reportingLines } from './reporting-lines'
import { staffInvitationHistory } from '@/modules/workspace/staff-email'
import { invitationRowKey, recentInvitationRows } from './staff-invitation'
import { FormSelect } from '@/components/ui/filter-select'
import Link from 'next/link'
import { Search, UserPlus } from 'lucide-react'
import { z } from 'zod'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { InviteForm } from '@/components/invite-form'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { staffRecoveryRecipient } from '@/lib/password-recovery'
import { directory } from './data'
import { requireWorkspace } from './session'
import { Submit } from '@/components/submit'
import { updateMemberRole } from './invitations'
import { createDepartment, updateDepartment } from './department-actions'
import { roleHasNoDepartment, sourceAdmins, workspaceRoles, type Role } from './contracts'
import { ProfileAvatar } from './profile-avatar-image'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
import { memberProfilePath, memberProfiles, teamDirectoryScopedRoles } from './member-profiles'
import { DetailSheet } from './detail-sheet'
import { StaffPasswordResetDialog } from './staff-dialogs'
import { StaffRowActions } from './staff-row-actions'
import { MemberLifecycleControls } from './member-lifecycle-controls'
import { InvitationCancelControl } from './invitation-cancel-control'
import { staffManagerOptions } from './staff-manager-options'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export async function Team({ ctx, query }: { ctx:Context; query:Record<string,string|string[]|undefined> }) {
  const [members, membershipRows, departmentRows] = await Promise.all([
    directory(ctx),
    ctx.db.from('workspace_members').select('user_id,department_code').eq('workspace_id',ctx.workspace.id),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',ctx.workspace.id).order('name'),
  ])
  if (membershipRows.error || departmentRows.error) throw new Error('Departments are unavailable')
  const departmentNames = new Map(departmentRows.data.map(d=>[d.code,d.name]))
  const departments = new Map(membershipRows.data.map(member=>[member.user_id,member.department_code]))
  const isAdmin = sourceAdmins.includes(ctx.role) && ctx.features.includes('staff')
  const canManageDepartments = ctx.sectionLevels[isAdmin?'staff':'team']==='full' && (isAdmin || (ctx.role==='md' && ctx.features.includes('team')))
  const assignments = members.length ? await ctx.db.rpc('workspace_member_custom_roles',{
    wid:ctx.workspace.id,member_ids:members.map(member=>member.member_id),
  }) : null
  if (assignments?.error && !['PGRST202','42883'].includes(assignments.error.code)) throw new Error('Team roles are unavailable')
  const customRoles = new Map(assignments?.data?.map(row=>[row.member_id,row]))
  const customRoleOptions = [...new Map(assignments?.data?.map(row=>[row.role_id,row.name]))]
    .sort(([, first],[, second])=>first.localeCompare(second))
  const term = typeof query.member === 'string' ? query.member.trim().slice(0,120) : ''
  const roleFilter = z.union([z.enum(workspaceRoles),z.uuid(),z.literal('super_admin')]).safeParse(query.role).data
  const termLower = term.toLowerCase()
  const ids = members.map(member => member.member_id)
  const [profiles,lines] = await Promise.all([memberProfiles(ctx,ids),reportingLines(ctx,ids)])
  const filtered = members.filter(member => {
    const profile = profiles.get(member.member_id)
    const customRole = customRoles.get(member.member_id)
    const platform = profile?.member_role==='super_admin'
    return (!roleFilter || (platform ? 'super_admin' : customRole?.role_id ?? member.member_role) === roleFilter) &&
      (!termLower || [member.email, profile?.display_name, profile?.job_title, platform ? 'Super Admin' : customRole?.name ?? ctx.roleNames[member.member_role as Role]]
        .some(value => value?.toLowerCase().includes(termLower)))
  })
  const photos = await workspaceAvatarPhotos(ctx, filtered.map(member=>member.member_id))
  const scoped = teamDirectoryScopedRoles.includes(ctx.role)
  const path = '/w/'+ctx.workspace.id+'/team'
  const destinations = ctx.role==='md' && canManageDepartments ? await ctx.db.rpc('member_move_destinations',{wid:ctx.workspace.id}) : null
  const action=updateMemberRole.bind(null,ctx.workspace.id)
  const departmentAction=updateDepartment.bind(null,ctx.workspace.id)
  const editableRoles = ctx.builtinRoles.filter(({code})=>code!=='owner' && (ctx.role==='owner'||!['admin','md'].includes(code)))
  const inviteRoles = ctx.builtinRoles.filter(({code,archived})=>!archived && code!=='owner' && (ctx.role!=='md'||code!=='admin'))
  const managers = canManageDepartments && inviteRoles.length ? await staffManagerOptions(ctx,departmentNames) : []
  const delegatedInvitations=['md','head','lead'].includes(ctx.role) ? await staffInvitationHistory(ctx.db,ctx.workspace.id) : null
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
    <section className={'panel '+styles.directory} aria-labelledby="team-members-title">
      <div className="panel-header"><div><h2 id="team-members-title">{scoped ? 'Team members' : 'Workspace members'}</h2>
        <p>{filtered.length} {filtered.length===1?'member':'members'}{members.length===200?' · Directory shows up to 200 members':''}</p></div></div>
      <form method="get" action={path} className={styles.timeFilters}>
        <Field label="Find a member"><Input name="member" type="search" maxLength={120} defaultValue={term} placeholder="Name, job title or email"/></Field>
        <FormSelect label="Workspace role" name="role" defaultValue={roleFilter??''}
          options={[{value:'',label:'All roles'}, {value:'super_admin',label:'Super Admin'}, ...workspaceRoles.map(value=>({value,label:ctx.roleNames[value]})),
            ...customRoleOptions.map(([value,label])=>({value,label}))]}/>
        <div className={styles.rowActions}>
          <Button type="submit" variant="outline" size="lg"><Search aria-hidden="true"/>Filter members</Button>
          {(term || roleFilter) && <Link href={path} className={buttonVariants({variant:'ghost',size:'lg'})}>Clear</Link>}
        </div>
      </form>
      {filtered.length ? <div className={styles.scrollTable} role="region" aria-label="Workspace member directory" tabIndex={0}>
        <table><thead><tr><th scope="col">Member</th><th scope="col" className={styles.fromTablet}>Workspace role</th>
          <th scope="col" className={styles.fromTablet}>Department</th>{canManageDepartments && <th scope="col" className={styles.end}>Access</th>}</tr></thead>
          <tbody>{filtered.map(member=>{
            const email=member.email??'Email unavailable'
            const profile = profiles.get(member.member_id)
            const name = profile?.display_name || email
            const you=member.member_id===ctx.user
            const customRole = customRoles.get(member.member_id)
            const role=profile?.member_role==='super_admin' ? 'Super Admin' : customRole?.name ?? ctx.roleNames[member.member_role as Role] ?? member.member_role
            const department=departments.get(member.member_id)
            const departmentLabel=department ? departmentNames.get(department) ?? department : 'Unassigned'
            const protectedMember = you || profile?.member_role==='super_admin' || member.member_role==='owner'
              || (ctx.role!=='owner'&&['admin','md'].includes(member.member_role))
            const canRemove = !you && (ctx.platformAdmin || (profile?.member_role!=='super_admin'
              && (ctx.role==='owner' || (member.member_role!=='owner' && (ctx.role==='admin' || member.member_role!=='admin')))))
            const canEditRole = isAdmin && ctx.sectionLevels.staff==='full' && !protectedMember && !customRole
            const canEditDepartment = canManageDepartments && !protectedMember && !roleHasNoDepartment(member.member_role)
            const resetEmail = isAdmin && ctx.sectionLevels.staff==='full' && !protectedMember ? staffRecoveryRecipient(ctx.role, ctx.user, member.member_id, member) : null
            return <tr key={member.member_id}>
              <th scope="row" className="team-member-email"><div className={styles.memberIdentity}>
                <ProfileAvatar initial={name} photoUrl={photos.get(member.member_id)} size={32}/><div>{you || profile
                  ? <Link className="quiet-link" href={memberProfilePath(ctx.workspace.id,member.member_id,'team')}>{name}{you ? ' (you)' : ''}<span className="sr-only"> profile</span></Link>
                  : <>{name}</>}
                  {profile?.job_title && <small>{profile.job_title}</small>}
                  {email!==name && <small>{email}</small>}
                  <small>Reports to <bdi>{lines?.get(member.member_id) ?? 'Unavailable'}</bdi></small>
                  <small className={styles.onMobile}>{role} · {departmentLabel}</small>
                </div>
              </div></th>
              <td className={styles.fromTablet}><span className="badge">{role}</span></td>
              <td className={styles.fromTablet}>{departmentLabel}</td>
              {canManageDepartments && <td className={styles.end}>{canEditRole||canEditDepartment||canRemove
                ? <StaffRowActions name={name} removalActions={canRemove && <MemberLifecycleControls wid={ctx.workspace.id} member={member.member_id}
                  name={email} email={null} filters="view=team" destinations={protectedMember ? [] : destinations?.data ?? []}/>}>
                  {(canEditRole || canEditDepartment) && <DetailSheet key={member.member_role+':'+(department??'')} title="Edit member access" description={email}
                  label="Edit access" accessibleLabel={'Edit access for '+email}>
                  {canEditRole && <section className={styles.sheetSection}>
                    <form className="form-grid single" action={action}>
                      <input type="hidden" name="member" value={member.member_id}/>
                      <FormSelect label="Workspace role" name="requested_role" defaultValue={member.member_role} aria-label={'Role for '+email}
                        options={[...editableRoles.filter(option=>!option.archived || option.code===member.member_role)
                          .map(({code,name})=>({value:code,label:name})),
                          ...(ctx.platformAdmin ? [{value:'super_admin',label:'Super Admin · All workspaces'}] : [])]}/>
                      <div className="form-actions"><Submit>Update role</Submit></div>
                    </form>
                  </section>}
                  {canEditDepartment && <section className={styles.sheetSection}>
                    <form className="form-grid single" action={departmentAction}>
                      <input type="hidden" name="member" value={member.member_id}/>
                      <FormSelect label="Department" aria-label={'Department for '+email} name="department" defaultValue={department??''}
                        options={[{value:'',label:'Unassigned',disabled:member.member_role==='head'}, ...departmentRows.data.map(item=>({value:item.code,label:item.name}))]}/>
                      <div className="form-actions"><Submit secondary>Save department</Submit></div>
                    </form>
                  </section>}
                </DetailSheet>}
                {resetEmail && <StaffPasswordResetDialog key={resetEmail} workspace={ctx.workspace.id} member={member.member_id} email={resetEmail}/>}
                </StaffRowActions> : <small>{you?'Your account':'Protected role'}</small>}</td>}
            </tr>
          })}</tbody>
        </table>
      </div> : <Empty title="No matching members">Try a different name, job title, email or role.</Empty>}
    </section>
  </>
}
