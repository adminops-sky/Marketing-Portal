import { PermissionGroups, PermissionGroupsUnavailable, mayManagePermissionGroups } from './permission-groups'
import { readPermissionGroups } from './permission-group-data'
import { ReportsTo, reportingLines as loadReportingLines } from './reporting-lines'
import { staffInvitationHistory } from '@/modules/workspace/staff-email'
import { invitationRowKey, recentInvitationRows } from './staff-invitation'
import { formatPortalTime } from '@/lib/portal-time'
import { FormSelect } from '@/components/ui/filter-select'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Building2, Mail, Pencil, ShieldCheck } from 'lucide-react'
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
import { staffManagerOptions } from './staff-manager-options'
import type { AssigneeOption } from './assignee-picker'
import { saveInvitationSupervisor } from './staff-actions'
import { StaffAccessDialog, StaffInviteDialog, StaffPasswordResetDialog } from './staff-dialogs'
import { workspaceFeatureKeys } from './features'
import { StaffFeatureForm } from './staff-feature-form'
import { OwnerStaffDetails, ownerStaffWorkload } from './owner-staff-view'
import { saveStaffSupervisor } from './owner-staff-actions'
import { InvitationCancelControl } from './invitation-cancel-control'
import { StaffSupervisorField } from './staff-supervisor-field'
import { StaffRowActions } from './staff-row-actions'
import { MemberLifecycleControls } from './member-lifecycle-controls'
import { RefreshInvitationsAtExpiry } from './staff-invitation-refresh'
import { staffCrm, CrmUnavailable, StaffCrmEditor } from './staff-crm'
import styles from './staff.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string,string|string[]|undefined>
const pageSize = 30
const hoursFormat = new Intl.NumberFormat('en',{maximumFractionDigits:1})

type StaffInvitation = Omit<ApplicationDatabase['public']['Functions']['staff_invitation_lifecycle']['Returns'][number],'expires_at'|'inviter_name'> & {expires_at:string|null;delivery_status?:string|null;can_resend?:boolean}

function RecentInvitations({invitations,departmentNames,roleNames,managers,ctx}:{
  invitations:StaffInvitation[];departmentNames:Map<string,string>;roleNames:Record<Role,string>;
  managers:(AssigneeOption & {role:string;department?:string|null})[];ctx:Context
}) {
  const nextExpiry = invitations.reduce((first, invite) => Math.min(first,invite.status==='pending' && invite.expires_at ? Date.parse(invite.expires_at) : Infinity), Infinity)
  return <section className="panel" aria-labelledby="staff-invitations">
    <div className="panel-header"><div><h2 id="staff-invitations">Recent invitations</h2><p>Staff email invitations expire after one hour.</p></div></div>
    {Number.isFinite(nextExpiry) && <RefreshInvitationsAtExpiry nextExpiry={nextExpiry}/>}
    {invitations.length ? <div className="overflow-x-auto" role="region" aria-label="Invitation status table" tabIndex={0}>
      <table className="min-w-[44rem]">
        <thead><tr><th scope="col">Invitee</th><th scope="col" className="hidden md:table-cell">Role</th>
          <th scope="col" className="hidden md:table-cell">Department</th><th scope="col">Reports to</th><th scope="col">Status</th>
          <th scope="col" className="hidden md:table-cell">Updated</th><th scope="col">Expires</th><th scope="col">Actions</th></tr></thead>
        <tbody>{invitations.map(invite=>{
          const role = invite.member_role==='super_admin'?'Super Admin':roleNames[invite.member_role as Role]
          const department = invite.department_code ? departmentNames.get(invite.department_code) ?? invite.department_code : 'Unassigned'
          const accepted = invite.status === 'accepted'
          const options=managers.filter(manager=>invite.member_role==='super_admin' ? manager.role==='super_admin'
            : invite.member_role==='md' ? ['owner','admin'].includes(manager.role)
            : ['owner','admin','md','super_admin'].includes(manager.role) || (ctx.role==='owner' && manager.role==='head')
              || manager.department===invite.department_code)
            .map(manager=>({value:manager.id,label:[manager.name,manager.detail].filter(Boolean).join(' — ')}))
          const canEdit=invite.status==='pending' && ctx.sectionLevels.staff==='full' && (invite.member_role==='super_admin'?ctx.platformAdmin:
            ctx.role==='owner' || !['admin','md'].includes(invite.member_role))
          return <tr key={invitationRowKey(invite)}>
            <th scope="row" className="wrap-anywhere"><div>{invite.display_name || invite.email}</div>{invite.display_name && <small>{invite.email}</small>}
              <small className="block md:hidden">{role} · {department}</small>
            </th>
            <td className="hidden md:table-cell">{role}</td>
            <td className="hidden md:table-cell">{department}</td>
            <td>{canEdit && invite.expires_at ? <StaffSupervisorField key={invite.expires_at+invite.reports_to}
              name={invite.display_name || invite.email} current={invite.reports_to ?? ''}
              options={invite.reports_to && !options.some(option=>option.value===invite.reports_to)
                ? [...options,{value:invite.reports_to,label:invite.supervisor_name || 'Current manager'}] : options}
              save={saveInvitationSupervisor.bind(null,ctx.workspace.id,invite.email,invite.expires_at)}/>
              : <bdi>{invite.supervisor_name || '—'}</bdi>}</td>
            <td><span className={accepted ? 'badge badge-green' : 'badge'}><span className="capitalize">{invite.status}</span></span></td>
            <td className="hidden tabular-nums md:table-cell"><time dateTime={invite.updated_at}>{formatPortalTime(invite.updated_at)}</time></td>
            <td className="tabular-nums">{invite.status==='pending' && invite.expires_at ? <time dateTime={invite.expires_at}>{formatPortalTime(invite.expires_at)}</time> : '—'}</td>
            <td>{invite.expires_at && <InvitationCancelControl invite={{...invite,expires_at:invite.expires_at}} from="staff"/>}</td>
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
  const [person, access, assignment, functions] = await Promise.all([
    ctx.db.rpc('staff_directory',{wid}).eq('member_id',member).maybeSingle(),
    ctx.db.rpc('staff_section_access',{wid,member}),
    ctx.db.rpc('workspace_member_custom_roles',{wid,member_ids:[member]}).maybeSingle(),
    ctx.db.rpc('staff_function_access',{wid,member}),
  ])
  const backAction = <Link className={buttonVariants({variant:'outline',size:'lg'})} href={back}>
    <ArrowLeft aria-hidden="true"/> Back to staff
  </Link>
  const unavailable = <PageHeading title="Member permissions" action={backAction}
    description="Permissions could not be loaded. Refresh to try again."/>
  if ([person.error, access.error, assignment.error].some(error=>error?.code==='42501')) notFound()
  if (person.error || assignment.error) return unavailable
  if (!person.data) notFound()
  const name = person.data.display_name || person.data.email || 'Workspace member'
  const customRole = assignment.data
  const roleName = customRole?.name ?? ctx.builtinRoles.find(role=>role.code===person.data?.member_role)?.name ?? person.data.member_role
  const heading = <PageHeading title={name} description={'Primary role · '+roleName} action={backAction}/>
  if (customRole) return <>
    {heading}
    <StaffCrmEditor ctx={ctx} member={member}/>
    <PermissionGroups ctx={ctx} member={member}/>
    <Link className={buttonVariants({variant:'outline'})}
      href={workspaceViewPath(wid,'roles')+'?role='+customRole.role_id}>Edit workspace role</Link>
  </>
  if (access.error || functions?.error) return unavailable
  if (!access.data.length) notFound()
  const byFeature = new Map(access.data.map(row=>[row.feature,row]))
  const rows = workspaceFeatureKeys.flatMap(feature=>{
    const row = byFeature.get(feature)
    return row ? [{ ...row,feature }] : []
  })

  if (rows.length !== workspaceFeatureKeys.length) return unavailable

  return <>
    {heading}
    <StaffCrmEditor ctx={ctx} member={member}/>
    <ReportsTo ctx={ctx} member={member}/>
    {person.data.member_role!=='owner' && person.data.member_role!=='super_admin' && <PermissionGroups ctx={ctx} member={member}/>}
    <StaffFeatureForm key={member+JSON.stringify(rows)} workspace={wid} member={member} canSetLevels
      staffRole={sourceAdmins.includes(person.data.member_role as Role)} rows={rows} functions={functions?.data ?? []}/>
  </>
}

export async function StaffManagement({ ctx, query = {} }: { ctx: Context; query?: Query }) {
  if (!sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff')) notFound()
  const wid = ctx.workspace.id
  const path = '/w/'+wid+'/settings/team'
  const isOwner = ctx.role === 'owner'
  const canManage = ctx.sectionLevels.staff==='full'
  const assignableRoles = ctx.builtinRoles.filter(({code})=>code!=='owner' && (isOwner || !['admin','md'].includes(code)))
  const inviteRoles = ctx.builtinRoles.filter(({archived,code})=>!archived && code!=='owner')
  const department = typeof query.department === 'string' && /^[A-Z][A-Z0-9]{1,7}$/.test(query.department) ? query.department : ''
  const page = typeof query.page === 'string' && /^[1-9][0-9]{0,4}$/.test(query.page) ? Number(query.page) : 1
  const listFilters = memberPage('',department,page).slice(1)
  if (query.crm !== undefined) {
    const member=z.uuid().safeParse(query.crm)
    if (!canManage || !member.success) notFound()
    return <StaffCrmEditor ctx={ctx} member={member.data} back={memberPage(path,department,page)}/>
  }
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

  const [destinations, members, lifecycle, departments, roles, groups, crm] = await Promise.all([
    ctx.db.rpc('member_move_destinations',{wid}),membersQuery,
    staffInvitationHistory(ctx.db,wid),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid).order('is_core',{ascending:false}).order('name'),
    canManage ? ctx.db.rpc('workspace_custom_roles',{wid}) : null,
    mayManagePermissionGroups(ctx) ? readPermissionGroups(ctx.db,wid) : null,
    staffCrm(ctx),
  ])
  if (members.error || departments.error) throw new Error('Staff management is unavailable')
  const legacyInvitations=lifecycle.error ? await ctx.db.rpc('staff_invitation_details',{wid}) : null
  const invitations=recentInvitationRows<StaffInvitation>(lifecycle.data ?? legacyInvitations?.data?.map(invite=>({
    ...invite,workspace_id:wid,workspace_name:ctx.workspace.name,can_cancel:false,
  })) ?? [])
  const invitationError=!!(lifecycle.error && legacyInvitations?.error)
  const total = members.count ?? members.data.length
  const departmentNames = new Map(departments.data.map(row=>[row.code,row.name]))
  const photosAvailable = !!cloudinaryConfig()
  const ids = members.data.map(member=>member.member_id)
  const [photos, workload, levels, profiles, assignments, reporting, reportingLines, managers, ownerCandidates, supervisorsByMember] = await Promise.all([
    workspaceAvatarPhotos(ctx,ids),ownerStaffWorkload(ctx,ids),
    ids.length ? ctx.db.from('workspace_members').select('user_id,access_level').eq('workspace_id',wid).in('user_id',ids) : null,
    memberProfiles(ctx,ids),
    ids.length ? ctx.db.rpc('workspace_member_custom_roles',{wid,member_ids:ids}) : null,
    canManage && ids.length ? ctx.db.rpc('staff_reporting_options',{wid,members:ids}) : null,
    ids.length ? ctx.db.rpc('staff_reporting_lines',{wid,members:ids}) : null,
    staffManagerOptions(ctx,departmentNames),
    ctx.platformAdmin && members.data.some(member=>member.member_role==='owner' && member.member_id!==ctx.user)
      ? ctx.db.rpc('platform_user_accounts',{wid}).eq('approval_pending',false).order('display_name').order('member_id') : null,
    loadReportingLines(ctx,ids),
  ])
  const roleError = roles?.error ?? assignments?.error
  if (roleError && !['PGRST202','42883'].includes(roleError.code)) throw new Error('Staff role assignments are unavailable')
  if (reportingLines?.error) console.warn('Staff reporting lines could not be loaded',{code:reportingLines.error.code})
  const managerByMember = new Map(reportingLines?.data?.map(line=>[line.member_id,line]))
  if (reporting?.error) console.warn('Staff reporting options lookup failed',reporting.error.code)
  const reportingOptions = new Map(reporting?.data?.map(row => [row.member_id,
    z.array(z.object({value:z.uuid(),label:z.string()})).safeParse(row.options).data]))
  const workloads = new Map(workload.data?.map(row=>[row.member_id,row]))
  const memberLevels = new Map(levels?.data?.map(row=>[row.user_id,row.access_level]))
  const customRoles = new Map(assignments?.data?.map(row=>[row.member_id,row]))

  return <>
    <PageHeading title="Staff management" description="Manage people, reporting lines and workspace access."
      action={<div className="flex flex-wrap gap-2">
        <Link href={workspaceViewPath(wid,'roles')} className={buttonVariants({variant:'outline',size:'lg'})}>Workspace roles</Link>
        <Link href={memberPage(workspaceViewPath(wid,'departments'),department,page)}
          className={buttonVariants({variant:'outline',size:'lg'})}><Building2 aria-hidden="true"/>{isOwner ? 'Manage departments' : 'Departments'}</Link>
        {canManage && (inviteRoles.length > 0 || ctx.platformAdmin) && <StaffInviteDialog
          groups={groups?.status==='ready' ? groups.groups : []}
          groupNotice={groups && groups.status!=='ready' ? <PermissionGroupsUnavailable failure={groups}/> : null}
          owner={isOwner} workspace={wid} roles={inviteRoles}
          departments={departments.data} managers={managers ?? []} allowSuperAdmin={ctx.platformAdmin}/>}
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
      {reporting?.error && <div className="notice warning flex flex-wrap items-center gap-2" role="status">
        <span>Supervisor choices could not load.</span>
        <a className="quiet-link underline" href={memberPage(path,department,page)+'#staff-members'}>Reload members</a>
      </div>}
      {crm?.unavailable && <CrmUnavailable error={crm.error}/>}
      {members.data.length ? <div className={styles.rosterContainer}>
        <table className={styles.roster} role="table" aria-labelledby="staff-members-heading"
          data-owner={isOwner || undefined} data-admin={!isOwner && canManage || undefined}>
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader" className={styles.identityCell}>Person</th>
            <th scope="col" role="columnheader" className={styles.roleCell}>Role</th>
            <th scope="col" role="columnheader" className={styles.departmentCell}>Department</th>
            <th scope="col" role="columnheader">Reports to</th>
            {isOwner && <th scope="col" role="columnheader" className={styles.workload}>Workload</th>}
            {canManage && <th scope="col" role="columnheader" className={styles.actionsCell}>Actions</th>}</tr></thead>
          <tbody role="rowgroup">{members.data.map(member=>{
            const name = member.display_name || member.email || 'Unnamed member'
            const revision = profileAvatarRevision({ avatar_revision: member.avatar_revision })
            const photoUrl = photos.get(member.member_id) ?? (photosAvailable && revision ? signedProfilePhoto(member.member_id,revision) : undefined)
            const role = member.member_role as Role
            const customRole = customRoles.get(member.member_id)
            const platformMember = profiles.get(member.member_id)?.member_role==='super_admin' || (member.member_id===ctx.user && ctx.platformAdmin)
            const canManageRow = canManage && (!platformMember || ctx.platformAdmin) && member.member_id !== ctx.user && (isOwner || !['owner','admin','md'].includes(role))
            const canRemove = canManage && member.member_id!==ctx.user && (ctx.platformAdmin ||
              (!platformMember && (isOwner || (ctx.role==='admin' && role!=='owner'))))
            const canEdit = canManageRow && !platformMember && role !== 'owner'
            const resetEmail = staffRecoveryRecipient(ctx.role, ctx.user, member.member_id, member)
            const crmAccess = crm?.roster?.get(member.member_id)
            const featureQuery = new URLSearchParams(listFilters)
            featureQuery.set('access',member.member_id)
            const detailQuery = new URLSearchParams(listFilters)
            detailQuery.set('details',member.member_id)
            const stats = workloads.get(member.member_id)
            const supervisors = reportingOptions.get(member.member_id)
            const line = managerByMember.get(member.member_id)
            const currentSupervisor = line?.reports_to ?? ''
            const departmentLabel = member.department_code ? departmentNames.get(member.department_code) ?? member.department_code : 'Unassigned'
            const title = stats?.job_title ?? member.job_title
            const isSelf = member.member_id===ctx.user
            const level = customRole?.access_level ?? memberLevels.get(member.member_id)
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
                <span className={styles.roleName} data-platform={platformMember || undefined}>
                  {platformMember ? <><ShieldCheck size={14} aria-hidden="true"/>Super Admin</> : <bdi>{roleName}</bdi>}
                </span>
                {level && !platformMember && <small className={styles.accessLabel}>Default: {workspaceAccessLabels[level]}</small>}
                {crmAccess && <div className={styles.accessLabel}>
                  <Link className={'quiet-link '+styles.crmLink} prefetch={false} aria-label={'CRM access for '+name}
                    href={path+'?crm='+member.member_id+(listFilters?'&'+listFilters:'')}>
                    {crmAccess.member.code || crmAccess.member.administrator ? <>CRM: <bdi>{crmAccess.role}</bdi></> : 'Assign CRM access'}
                  </Link>
                  {crmAccess.visibility && <span className="block text-muted-foreground">{crmAccess.visibility}</span>}
                </div>}
              </td>
              <td role="cell" className={styles.departmentCell}>
                <span className={styles.cellLabel} aria-hidden="true">Department</span>
                <bdi className={styles.departmentName} data-unassigned={!member.department_code || undefined}>{departmentLabel}</bdi>
              </td>
              <td role="cell" className={styles.reportingCell}>
                  <span className={styles.cellLabel} aria-hidden="true">Reports to</span>
                  {line && supervisors ? <StaffSupervisorField key={currentSupervisor} name={name}
                    current={currentSupervisor} options={currentSupervisor && !supervisors.some(option=>option.value===currentSupervisor)
                      ? [...supervisors,{value:currentSupervisor,label:line.supervisor_name || 'Current supervisor'}] : supervisors}
                    save={saveStaffSupervisor.bind(null,wid,member.member_id,line.reports_to)}/>
                    : <bdi>{supervisorsByMember?.get(member.member_id) ?? line?.supervisor_name ?? 'Unavailable'}</bdi>}
                  {line && supervisors && currentSupervisor && <small className="block wrap-anywhere"><bdi>{supervisorsByMember?.get(member.member_id)}</bdi></small>}
                </td>
                {isOwner && <td role="cell" className={styles.workload}>
                  <span className={styles.cellLabel} aria-hidden="true">Workload</span>
                  {stats ? <>
                    <span><strong>{stats.active_accounts}</strong> {stats.active_accounts === 1 ? 'account' : 'accounts'}</span>
                    <span><strong>{hoursFormat.format(stats.logged_seconds/3600)}</strong> h in 30 days</span>
                    {stats.monthly_hours !== null && <small>{hoursFormat.format(stats.monthly_hours)} h/month target</small>}
                  </> : '—'}
                </td>}
              {canManage && <td role="cell" className={styles.actionsCell}><div className={styles.actions}>
                {(role==='admin' && !platformMember || platformMember && ctx.platformAdmin) &&
                  <Link className={buttonVariants({variant:'outline',size:'sm'})}
                    href={workspaceViewPath(wid,'roles')+'#admin-'+member.member_id}
                    aria-label={'Roles and groups for '+name}>Duties</Link>}
                {isOwner && <Link className={buttonVariants({variant:'outline',size:'sm'})} href={path+'?'+detailQuery}
                  aria-label={'Edit details for '+name}><Pencil aria-hidden="true"/>Edit details</Link>}
                {(canEdit || canRemove) ? <StaffRowActions name={name} removalActions={canRemove && <MemberLifecycleControls
                  wid={wid} member={member.member_id} name={name} email={canManageRow && (ctx.platformAdmin || ctx.role==='admin') ? member.email : null} filters={listFilters}
                  workspaceName={ctx.workspace.name} roleLabel={roleName} keepsPlatformAccess={platformMember} owner={role==='owner'} platformAdmin={ctx.platformAdmin} successors={role==='owner' && ctx.platformAdmin
                    ? (ownerCandidates?.data ?? []).filter(person=>person.member_id!==member.member_id)
                      .map(person=>({id:person.member_id,name:person.display_name || person.email || 'Workspace member'})) : undefined}
                  destinations={canManageRow && (ctx.platformAdmin || ctx.role==='admin') ? destinations.data ?? [] : []}/>}>
                  {canEdit && <StaffAccessDialog allowSuperAdmin={ctx.platformAdmin} workspace={wid} member={member.member_id} memberName={name}
                    memberRole={role} customRole={customRole} customRoles={roles?.data ?? []}
                    roles={assignableRoles.filter(option=>!option.archived || (!customRole && option.code===role))}
                    memberDepartment={member.department_code ?? ''} departments={departments.data}/>}
                  {canEdit && <Link className={buttonVariants({variant:'ghost',size:'sm'})} href={path+'?'+featureQuery}
                    aria-label={'Permissions for '+name}><ShieldCheck aria-hidden="true"/> Permissions</Link>}
                  {!platformMember && role !== 'owner' && resetEmail && <StaffPasswordResetDialog key={resetEmail} workspace={wid} member={member.member_id} email={resetEmail}/>}
                </StaffRowActions> : !isOwner && <small>{member.member_id === ctx.user ? 'Your access' : 'Protected role'}</small>}
              </div></td>}
            </tr>
          })}</tbody>
        </table>
      </div> : <Empty title="No members on this page">Choose another department or return to the first page.</Empty>}
      {total>0 && <Pagination label="Staff pages" page={page} total={total} size={pageSize}
        href={next=>memberPage(path,department,next)+'#staff-members'}/>}
    </section>
    {invitationError ? <p className="notice warning" role="status">Invitation history is temporarily unavailable.</p>
      : <RecentInvitations invitations={invitations} departmentNames={departmentNames} roleNames={ctx.roleNames} managers={managers ?? []} ctx={ctx}/>}
  </>
}
