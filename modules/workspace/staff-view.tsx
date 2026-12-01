import { formatPortalTime } from '@/lib/portal-time'
import { FormSelect } from '@/components/ui/filter-select'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Building2, Mail, Pencil, ShieldCheck, UserRoundMinus } from 'lucide-react'
import { z } from 'zod'
import { Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { buttonVariants } from '@/components/ui/button'
import { Pagination } from '@/components/pagination'
import { staffRecoveryRecipient } from '@/lib/password-recovery'
import type { ApplicationDatabase } from '@/lib/database'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import { signedProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { sourceAdmins, type Role } from './contracts'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { profileAvatarRevision } from './profile-avatar'
import { ProfileAvatar } from './profile-avatar-image'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
import { workspaceAccessLabels, type requireWorkspace } from './session'
import { workspaceViewPath } from './navigation'
import { StaffAccessDialog, StaffInviteDialog, StaffPasswordResetDialog } from './staff-dialogs'
import { workspaceFeatureKeys } from './features'
import { StaffFeatureForm } from './staff-feature-form'
import { OwnerStaffDetails, ownerStaffWorkload } from './owner-staff-view'
import { StaffAccessLevelForm } from './staff-access-level-form'
import { StaffRowActions } from './staff-row-actions'
import { RecordRemovalDialog } from './record-controls'
import { deleteStaffAccount, removeStaffMember } from './staff-actions'
import { RefreshInvitationsAtExpiry } from './staff-invitation-refresh'
import styles from './staff.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string,string|string[]|undefined>
const pageSize = 30
const hoursFormat = new Intl.NumberFormat('en',{maximumFractionDigits:1})

type StaffInvitation = ApplicationDatabase['public']['Functions']['staff_invitation_status']['Returns'][number]

function RecentInvitations({ invitations, departmentNames, roleNames }: { invitations: StaffInvitation[]; departmentNames: Map<string,string>; roleNames: Record<Role,string> }) {
  const nextExpiry = invitations.reduce((first, invite) => Math.min(first,invite.expires_at ? Date.parse(invite.expires_at) : Infinity), Infinity)
  return <section className="panel" aria-labelledby="staff-invitations">
    <div className="panel-header"><div><h2 id="staff-invitations">Recent invitations</h2><p>Staff email invitations expire after one hour.</p></div></div>
    {Number.isFinite(nextExpiry) && <RefreshInvitationsAtExpiry nextExpiry={nextExpiry}/>}
    {invitations.length ? <div className="overflow-x-auto" role="region" aria-label="Invitation status table" tabIndex={0}>
      <table className="min-w-[24rem]">
        <thead><tr><th scope="col">Invitee</th><th scope="col" className="hidden md:table-cell">Role</th>
          <th scope="col" className="hidden md:table-cell">Department</th><th scope="col">Status</th>
          <th scope="col" className="hidden md:table-cell">Updated</th><th scope="col">Expires</th></tr></thead>
        <tbody>{invitations.map(invite=>{
          const role = roleNames[invite.member_role as Role]
          const department = invite.department_code ? departmentNames.get(invite.department_code) ?? invite.department_code : 'Unassigned'
          const accepted = invite.status === 'accepted'
          return <tr key={invite.email}>
            <th scope="row" className="wrap-anywhere"><div>{invite.display_name || invite.email}</div>{invite.display_name && <small>{invite.email}</small>}
              <small className="block md:hidden">{role} · {department}</small>
            </th>
            <td className="hidden md:table-cell">{role}</td>
            <td className="hidden md:table-cell">{department}</td>
            <td><span className={accepted ? 'badge badge-green' : 'badge'}>{accepted ? 'Accepted' : 'Pending'}</span></td>
            <td className="hidden tabular-nums md:table-cell"><time dateTime={invite.updated_at}>{formatPortalTime(invite.updated_at)}</time></td>
            <td className="tabular-nums">{invite.expires_at ? <time dateTime={invite.expires_at}>{formatPortalTime(invite.expires_at)}</time> : '—'}</td>
          </tr>
        })}</tbody>
      </table>
    </div> : <div className={styles.invitationEmpty}>
      <Mail size={17} aria-hidden="true"/>
      <div><strong>No recent invitations</strong><p>New invitations will appear here.</p></div>
    </div>}
  </section>
}

function memberPage(path: string, department: string, page: number) {
  const query = new URLSearchParams()
  if (department) query.set('department',department)
  if (page > 1) query.set('page',String(page))
  return query.size ? path+'?'+query : path
}

async function StaffFeatureAccess({ctx, member, back}: { ctx: Context; member: string; back: string }) {
  const wid = ctx.workspace.id
  const [person, access, level, assignment] = await Promise.all([
    ctx.db.rpc('staff_directory',{wid}).eq('member_id',member).maybeSingle(),
    ctx.db.rpc('staff_feature_access',{wid,member}),
    ctx.role==='owner' ? ctx.db.from('workspace_members').select('access_level').eq('workspace_id',wid).eq('user_id',member).maybeSingle() : null,
    ctx.db.rpc('workspace_member_custom_roles',{wid,member_ids:[member]}).maybeSingle(),
  ])
  if (access.error?.code==='42501') notFound()
  if (person.error || access.error) throw new Error('Member permissions are unavailable')
  if (!person.data) notFound()
  const name = person.data.display_name || person.data.email || 'Workspace member'
  const customRole = assignment.data
  const backAction = <Link className={buttonVariants({variant:'outline',size:'lg'})} href={back}>
    <ArrowLeft aria-hidden="true"/> Back to staff
  </Link>
  if (customRole) return <>
    <PageHeading title={name} description={'This member’s permissions come from the '+customRole.name+' role.'} action={backAction}/>
    {ctx.role==='owner' && <Link className={buttonVariants({variant:'outline'})}
      href={workspaceViewPath(wid,'roles')+'?role='+customRole.role_id}>Edit workspace role</Link>}
  </>
  if (!access.data.length) notFound()
  const byFeature = new Map(access.data.map(row=>[row.feature,row]))
  const rows = workspaceFeatureKeys.map(feature=>{
    const row = byFeature.get(feature)
    if (!row) throw new Error('Feature permissions are incomplete')
    return { feature, allowed:row.allowed, override:row.override }
  })

  return <>
    <PageHeading title={name} description="Choose which workspace sections this person can open. Their role still controls the actions available within each section."
      action={backAction}/>
    {level?.data && <StaffAccessLevelForm wid={wid} member={member} level={level.data.access_level}/>}
    {level?.error && <div className="notice warning" role="status">
      {['42703','PGRST204'].includes(level.error.code)
        ? 'Update the database to set View, Editor or Full access.' : 'The workspace access level is temporarily unavailable.'}
    </div>}
    <StaffFeatureForm key={member} workspace={wid} member={member}
      staffRole={sourceAdmins.includes(person.data.member_role as Role)} rows={rows}/>
  </>
}

export async function StaffManagement({ ctx, query = {} }: { ctx: Context; query?: Query }) {
  if (!sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff')) notFound()
  const wid = ctx.workspace.id
  const path = '/w/'+wid+'/settings/team'
  const isOwner = ctx.role === 'owner'
  const canManage = ctx.accessLevel==='full'
  const assignableRoles = ctx.builtinRoles.filter(({code})=>isOwner || !['owner','admin','md'].includes(code))
  const inviteRoles = assignableRoles.filter(({code,archived})=>code!=='owner' && !archived)
  const department = typeof query.department === 'string' && /^[A-Z][A-Z0-9]{1,7}$/.test(query.department) ? query.department : ''
  const page = typeof query.page === 'string' && /^[1-9][0-9]{0,4}$/.test(query.page) ? Number(query.page) : 1
  const listFilters = memberPage('',department,page).slice(1)
  if (query.details !== undefined) {
    const member = z.uuid().safeParse(query.details)
    if (!isOwner || !member.success) notFound()
    return <OwnerStaffDetails ctx={ctx} member={member.data} returnQuery={listFilters}/>
  }
  if (query.access !== undefined) {
    const member = z.uuid().safeParse(query.access)
    if (!canManage || !member.success || member.data===ctx.user) notFound()
    return <StaffFeatureAccess ctx={ctx} member={member.data} back={memberPage(path,department,page)}/>
  }
  const membersQuery = ctx.db.rpc('staff_roster',{ wid },{ count:'exact' })
    .order('joined_at',{ ascending:false }).order('member_id').range((page-1)*pageSize,page*pageSize-1)
  if (department) membersQuery.eq('department_code',department)

  const [members, invitations, departments, roles] = await Promise.all([
    membersQuery,
    ctx.db.rpc('staff_invitation_status',{ wid }),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid).order('is_core',{ascending:false}).order('name'),
    isOwner ? ctx.db.rpc('workspace_custom_roles',{wid}) : null,
  ])
  if (members.error || invitations.error || departments.error) throw new Error('Staff management is unavailable')
  const total = members.count ?? members.data.length
  const departmentNames = new Map(departments.data.map(row=>[row.code,row.name]))
  const photosAvailable = !!cloudinaryConfig()
  const ids = members.data.map(member=>member.member_id)
  const [photos, workload, levels, profiles, assignments] = await Promise.all([
    workspaceAvatarPhotos(ctx,ids),ownerStaffWorkload(ctx,ids),
    ids.length ? ctx.db.from('workspace_members').select('user_id,access_level').eq('workspace_id',wid).in('user_id',ids) : null,
    memberProfiles(ctx,ids),
    ids.length ? ctx.db.rpc('workspace_member_custom_roles',{wid,member_ids:ids}) : null,
  ])
  const roleError = roles?.error ?? assignments?.error
  if (roleError && !['PGRST202','42883'].includes(roleError.code)) throw new Error('Staff role assignments are unavailable')
  const workloads = new Map(workload.data?.map(row=>[row.member_id,row]))
  const memberLevels = new Map(levels?.data?.map(row=>[row.user_id,row.access_level]))
  const customRoles = new Map(assignments?.data?.map(row=>[row.member_id,row]))

  return <>
    <PageHeading title="Staff management" description="Manage people, reporting lines and workspace access."
      action={<div className="flex flex-wrap gap-2">
        {isOwner && <Link href={workspaceViewPath(wid,'roles')} className={buttonVariants({variant:'outline',size:'lg'})}>Workspace roles</Link>}
        {isOwner && <Link href={memberPage(workspaceViewPath(wid,'departments'),department,page)}
          className={buttonVariants({variant:'outline',size:'lg'})}><Building2 aria-hidden="true"/>Manage departments</Link>}
        {canManage && inviteRoles.length > 0 && <StaffInviteDialog workspace={wid} roles={inviteRoles} departments={departments.data}/>}
      </div>}/>
    <section className={'panel mb-4 '+styles.memberPanel} id="staff-members" aria-labelledby="staff-members-heading">
      <div className="panel-header flex-wrap items-center">
        <div><h2 id="staff-members-heading">Workspace members</h2><p>{total} {total === 1 ? 'member' : 'members'}</p></div>
        <form action={path} method="get" className="flex max-w-full flex-wrap items-end gap-2">
          <FormSelect label="Department" aria-label="Filter by department" name="department" defaultValue={department}
            options={[{value:'',label:'All departments'}, ...departments.data.map(item=>({value:item.code,label:item.name}))]}/>
          <button type="submit" className={buttonVariants({ variant:'outline',size:'lg' })}>Apply</button>
        </form>
      </div>
      {['PGRST202','42883'].includes(workload.error?.code ?? '') && <p className="notice warning px-4" role="status">
        Apply the staff controls database migration to enable reporting lines, account counts and hours.
      </p>}
      {members.data.length ? <div className={styles.rosterContainer}>
        <table className={styles.roster} role="table" aria-labelledby="staff-members-heading"
          data-owner={isOwner || undefined} data-admin={!isOwner && canManage || undefined}>
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader" className={styles.identityCell}>Person</th>
            <th scope="col" role="columnheader" className={styles.roleCell}>Role</th>
            <th scope="col" role="columnheader" className={styles.departmentCell}>Department</th>
            {isOwner && <>
              <th scope="col" role="columnheader">Reports to</th>
              <th scope="col" role="columnheader" className={styles.workload}>Workload</th>
            </>}
            {canManage && <th scope="col" role="columnheader" className={styles.actionsCell}>Actions</th>}</tr></thead>
          <tbody role="rowgroup">{members.data.map(member=>{
            const name = member.display_name || member.email || 'Unnamed member'
            const revision = profileAvatarRevision({ avatar_revision: member.avatar_revision })
            const photoUrl = photos.get(member.member_id) ?? (photosAvailable && revision ? signedProfilePhoto(member.member_id,revision) : undefined)
            const role = member.member_role as Role
            const customRole = customRoles.get(member.member_id)
            const canRemove = canManage && member.member_id !== ctx.user && (isOwner || !['owner','admin','md'].includes(role))
            const canEdit = canRemove && role !== 'owner' && (isOwner || !customRole)
            const resetEmail = staffRecoveryRecipient(ctx.role, ctx.user, member.member_id, member)
            const featureQuery = new URLSearchParams(listFilters)
            featureQuery.set('access',member.member_id)
            const detailQuery = new URLSearchParams(listFilters)
            detailQuery.set('details',member.member_id)
            const stats = workloads.get(member.member_id)
            const departmentLabel = member.department_code ? departmentNames.get(member.department_code) ?? member.department_code : 'Unassigned'
            const title = stats?.job_title ?? member.job_title
            const isSelf = member.member_id===ctx.user
            const platformSelf = isSelf && ctx.platformAdmin
            const level = isSelf ? ctx.accessLevel : customRole?.access_level ?? memberLevels.get(member.member_id)
            const roleName = customRole?.name ?? ctx.roleNames[role]
            return <tr role="row" key={member.member_id} data-self={isSelf || undefined}>
              <th scope="row" role="rowheader" className={styles.identityCell}>
                <div className={styles.identity}>
                  <ProfileAvatar initial={name} photoUrl={photoUrl} size={32}/>
                  <div className={styles.identityText}>
                    <div className={styles.identityName}>{profiles.has(member.member_id)
                      ? <Link className="quiet-link" href={memberProfilePath(wid, member.member_id, 'staff')}>
                        <bdi>{name}</bdi><span className="sr-only"> profile</span>
                      </Link> : <bdi>{name}</bdi>}
                      {isSelf && <small>You</small>}
                    </div>
                    {title && <small className={styles.identityTitle}><bdi>{title}</bdi></small>}
                    {member.email && member.email !== name && <small className={styles.identityEmail}><bdi dir="ltr">{member.email}</bdi></small>}
                  </div>
                </div>
              </th>
              <td role="cell" className={styles.roleCell}>
                <span className={styles.cellLabel} aria-hidden="true">Role</span>
                <span className={styles.roleName} data-platform={platformSelf || undefined}>
                  {platformSelf ? <><ShieldCheck size={14} aria-hidden="true"/>Super Admin</> : <bdi>{roleName}</bdi>}
                </span>
                {level && <small className={styles.accessLabel}>{platformSelf ? <><bdi>{roleName}</bdi> in this workspace</> : workspaceAccessLabels[level]}</small>}
              </td>
              <td role="cell" className={styles.departmentCell}>
                <span className={styles.cellLabel} aria-hidden="true">Department</span>
                <bdi className={styles.departmentName} data-unassigned={!member.department_code || undefined}>{departmentLabel}</bdi>
              </td>
              {isOwner && <>
                <td role="cell">
                  <span className={styles.cellLabel} aria-hidden="true">Reports to</span>
                  <bdi>{stats?.supervisor_name || '—'}</bdi>
                </td>
                <td role="cell" className={styles.workload}>
                  <span className={styles.cellLabel} aria-hidden="true">Workload</span>
                  {stats ? <>
                    <span><strong>{stats.active_accounts}</strong> {stats.active_accounts === 1 ? 'account' : 'accounts'}</span>
                    <span><strong>{hoursFormat.format(stats.logged_seconds/3600)}</strong> h in 30 days</span>
                    {stats.monthly_hours !== null && <small>{hoursFormat.format(stats.monthly_hours)} h/month target</small>}
                  </> : '—'}
                </td>
              </>}
              {canManage && <td role="cell" className={styles.actionsCell}><div className={styles.actions}>
                {isOwner && <Link className={buttonVariants({variant:'outline',size:'sm'})} href={path+'?'+detailQuery}
                  aria-label={'Edit staff details for '+name}><Pencil aria-hidden="true"/>Edit details</Link>}
                {canRemove ? <StaffRowActions name={name} removalActions={<>
                  <RecordRemovalDialog label="Remove workspace access" accessibleLabel={'Remove workspace access for '+name}
                    size="sm" pendingLabel="Removing…" action={removeStaffMember.bind(null,wid,member.member_id,listFilters)}
                    triggerVariant="ghost" triggerIcon={<UserRoundMinus aria-hidden="true"/>}
                    description={name+' will lose access to this workspace and their tasks here will become unassigned.'}/>
                  {role !== 'owner' && member.email && <RecordRemovalDialog label="Delete account"
                    accessibleLabel={'Delete account for '+name} confirmationEmail={member.email}
                    size="sm" pendingLabel="Deleting…" action={deleteStaffAccount.bind(null,wid,member.member_id,listFilters)}
                    description={<>Permanently delete <strong><bdi>{name}</bdi></strong>’s sign-in, profile, memberships, and personal time entries. Shared work is kept.</>}/>}
                </>}>
                  {canEdit && <StaffAccessDialog workspace={wid} member={member.member_id} memberName={name}
                    memberRole={role} customRole={customRole} customRoles={roles?.data ?? []}
                    roles={assignableRoles.filter(option=>customRole
                      ? option.code!=='owner' && !option.archived
                      : !option.archived || option.code===role)}
                    memberDepartment={member.department_code ?? ''} departments={departments.data}/>}
                  {canEdit && !customRole && <Link className={buttonVariants({variant:'ghost',size:'sm'})} href={path+'?'+featureQuery}
                    aria-label={'Permissions for '+name}><ShieldCheck aria-hidden="true"/> Permissions</Link>}
                  {role !== 'owner' && resetEmail && <StaffPasswordResetDialog key={resetEmail} workspace={wid} member={member.member_id} email={resetEmail}/>}
                </StaffRowActions> : !isOwner && <small>{member.member_id === ctx.user ? 'Your access' : 'Protected role'}</small>}
              </div></td>}
            </tr>
          })}</tbody>
        </table>
      </div> : <Empty title="No members on this page">Choose another department or return to the first page.</Empty>}
      {total>0 && <Pagination label="Staff pages" page={page} total={total} size={pageSize}
        href={next=>memberPage(path,department,next)+'#staff-members'}/>}
    </section>
    <RecentInvitations invitations={invitations.data} departmentNames={departmentNames} roleNames={ctx.roleNames}/>
  </>
}
