import { staffInvitationHistory } from '@/modules/workspace/staff-email'
import { SearchPalette } from '@/modules/search/search-palette'
import { invitationRowKey, recentInvitationRows } from '@/modules/workspace/staff-invitation'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { Field, Notice } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { buttonVariants } from '@/components/ui/button'
import { formatPortalTime } from '@/lib/portal-time'
import { supabaseConfig } from '@/lib/config'
import { authenticated } from '@/lib/supabase'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import type { ApplicationDatabase } from '@/lib/database'
import { AssigneePicker } from '@/modules/workspace/assignee-picker'
import { staffManagerOptions } from '@/modules/workspace/staff-manager-options'
import { RecordEditForm, RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { hasPlatformAccess, requireWorkspace } from '@/modules/workspace/session'
import { WorkspaceRemovalControl } from '@/modules/workspace/member-lifecycle-controls'
import { StaffRowActions } from '@/modules/workspace/staff-row-actions'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { InvitationCancelControl } from '@/modules/workspace/invitation-cancel-control'
import { AccountRoleFields } from './account-role-fields'
import { PlatformInviteForm } from './invite-form'
import { createPlatformUser, removePlatformUser, revokeSuperAdmin, removePlatformWorkspaceMember, savePlatformUser,
  removeUnfinishedInvitationAccount } from './actions'
import styles from '../platform.module.css'

export const metadata={title:'Manage users'}
const pageSize=30
type UserRow=ApplicationDatabase['public']['Functions']['platform_user_accounts']['Returns'][number]

export default async function PlatformUsers({searchParams}:{
  searchParams:Promise<{workspace?:string|string[];edit?:string|string[];create?:string;page?:string;recover?:string;notice?:string}>
}) {
  const query=await searchParams
  const workspace=z.uuid().safeParse(query.workspace).data
  if (query.workspace!==undefined && !workspace) notFound()
  const wid=workspace ?? null
  const [{db,user}, superAdmin, ctx]=await Promise.all([
    authenticated(),hasPlatformAccess(),workspace ? requireWorkspace(workspace) : null,
  ])
  if ((!ctx && !superAdmin) || (ctx && (!ctx.features.includes('staff') || (!superAdmin && ctx.role!=='admin')))) notFound()
  const canManage=!ctx || ctx.sectionLevels.staff==='full'
  const page=/^[1-9][0-9]{0,4}$/.test(query.page ?? '')?Number(query.page):1
  const editing=z.uuid().safeParse(query.edit).data
  if (query.edit!==undefined && (!editing || !canManage)) notFound()
  const creating=query.create==='1'
  // The creator chooses the first password, so workspace Admins send an invitation instead.
  if (creating && (!ctx || !superAdmin)) notFound()
  const recoveryPage=/^[1-9][0-9]{0,4}$/.test(query.recover ?? '')?Number(query.recover):1
  const [list,target,departments,invitationWorkspaces,pending,recoverable,unfinished]=await Promise.all([
    db.rpc('platform_user_accounts',{wid},{count:'exact'}).order('created_at',{ascending:false}).order('member_id')
      .range((page-1)*pageSize,page*pageSize-1),
    editing ? db.rpc('platform_user_accounts',{wid}).eq('member_id',editing).maybeSingle() : null,
    ctx ? db.from('workspace_departments').select('code,name').eq('workspace_id',ctx.workspace.id).order('name') : null,
    !ctx ? db.rpc('platform_invitation_workspaces') : null,
    !ctx ? staffInvitationHistory(db,null) : null,
    !ctx ? db.rpc('platform_recoverable_accounts',undefined,{count:'exact'}).range((recoveryPage-1)*pageSize,recoveryPage*pageSize-1) : null,
    !ctx ? db.rpc('platform_unfinished_invitation_accounts') : null,
  ])
  if (list.error?.code==='42501' || list.error?.code==='PGRST103') notFound()
  if (target && !target.data?.editable) notFound()

  function path(values:Record<string,string>={}) {
    const params=new URLSearchParams(values)
    if (workspace) params.set('workspace',workspace)
    return '/platform/users'+(params.size?'?'+params:'')
  }

  const visibleIds=list.data?.map(row=>row.member_id) ?? []
  const workspaceRoles=wid && superAdmin && visibleIds.length ? await db.from('workspace_members')
    .select('user_id,role').eq('workspace_id',wid).in('user_id',visibleIds) : null
  const actualRoles=new Map(workspaceRoles?.data?.map(row=>[row.user_id,row.role]))
  const ownerCandidates=wid && [...actualRoles.values()].includes('owner')
    ? await db.rpc('platform_user_accounts',{wid}).eq('approval_pending',false).order('display_name').order('member_id')
    : null
  const availableRoles=ctx?.builtinRoles.filter(option=>option.code!=='owner' && (superAdmin || !['admin','md'].includes(option.code))) ?? []
  const departmentRows=departments?.data ?? []
  const departmentNames=new Map(departmentRows.map(item=>[item.code,item.name]))
  const endpoint=supabaseConfig()?.url
  const localPasswordConfigured=process.env.NODE_ENV==='development' && !!process.env.INITIAL_PASSWORD_DEV_ONLY && !!endpoint
    && ['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname)
  const managers=ctx && creating ? await staffManagerOptions(ctx,departmentNames) : []
  const person=target?.data
  const canPromote=superAdmin && !!ctx && !!person && !person.approval_pending
  const roleOptions:{value:string;label:string}[]=availableRoles.filter(option=>!option.archived || option.code===person?.member_role)
    .map(option=>({value:option.code,label:option.name}))
  if (canPromote) roleOptions.push({value:'super_admin',label:'Super Admin · All workspaces'})
  const title=ctx ? ctx.workspace.name+' users' : 'Super Admin accounts'

  function roleName(row:UserRow) {
    return row.member_role==='super_admin' ? 'Super Admin'
      : row.custom_role_name ?? availableRoles.find(option=>option.code===row.member_role)?.name
        ?? ctx?.builtinRoles.find(option=>option.code===row.member_role)?.name ?? row.member_role
  }

  const recentInvitations = recentInvitationRows(pending?.data ?? [])
  return <main className={styles.page}>
    <header className={styles.header}>
      <Brand/>
      <div className={styles.headerActions}>
        <SearchPalette key={'search:'+user+':'+(wid??'platform')} workspace={wid??undefined}/>
        <NotificationCenter key={'notifications:'+user} viewerId={user}/>
        <Link className={buttonVariants({variant:'ghost'})} href="/platform"><ArrowLeft aria-hidden="true"/>Back to platform</Link>
      </div>
    </header>
    <div className={styles.heading}>
      <div>
        <h1><bdi>{title}</bdi></h1>
        <p>{ctx ? superAdmin ? 'Create accounts and manage staff details in this workspace.' : 'Manage staff details in this workspace. Invite new people from Staff management.' : 'Manage accounts that can administer all workspaces.'}</p>
      </div>
      {canManage && !creating && !editing && (ctx
        ? superAdmin ? <Link href={path({create:'1'})} className={buttonVariants()}><Plus aria-hidden="true"/>Create user</Link>
          : <Link href={'/w/'+ctx.workspace.id+'/settings/team'} className={buttonVariants()}>Open Staff management</Link>
        : <DetailSheet primary title="Invite Super Admin" label={<><Plus aria-hidden="true"/>Invite Super Admin</>}
          description="Choose the workspace the recipient will open after accepting.">
          <PlatformInviteForm workspaces={invitationWorkspaces?.data ?? []}/>
        </DetailSheet>)}
    </div>
    <Notice code={query.notice}/>
    {(creating || person) && <section className={styles.directory} aria-labelledby="account-form-heading">
      <header className={styles.directoryHeader}>
        <h2 id="account-form-heading">{person?'Edit account':'Create user'}</h2>
        <Link href={path()} className={buttonVariants({variant:'ghost'})}>Cancel</Link>
      </header>
      <div className={styles.userEditor}>
        <RecordEditForm kind="account" submitLabel={person?'Save changes':'Create account'}
          action={person ? savePlatformUser.bind(null,wid,person.member_id) : createPlatformUser.bind(null,wid)}>
          <Field label="Display name"><Input name="name" autoComplete="off" required maxLength={80} defaultValue={person?.display_name}/></Field>
          <Field label="Job title"><Input name="title" autoComplete="off" maxLength={100} defaultValue={person?.job_title}/></Field>
          {person ? person.email && <Field label="Sign-in email"><Input value={person.email} readOnly type="email"/></Field> : <>
            <Field label="Sign-in email"><Input name="email" autoComplete="off" type="email" required maxLength={254}/></Field>
            <Field label="Initial password"><Input name="password" autoComplete="new-password" type="password" required={!localPasswordConfigured} minLength={8} maxLength={128}
              aria-describedby="initial-password-help"/></Field>
            <p className={styles.formHelp} id="initial-password-help">{localPasswordConfigured?'Leave blank to use the configured local test password.':'Use at least 8 characters and share the password privately. The user can change it after signing in.'}</p>
          </>}
          {ctx && !person?.custom_role_name && roleOptions.length>0 && <AccountRoleFields
            options={roleOptions} departments={departmentRows}
            initialRole={person?.member_role ?? (roleOptions.some(option=>option.value==='member')?'member':roleOptions[0].value)}
            initialDepartment={person?.department_code ?? ''}/>}
          {creating && <AssigneePicker label="Reports to" name="supervisor" options={managers ?? []} disabled={managers===null} emptyLabel="No manager"
            placeholder="Search managers" triggerLabel="Show reporting managers"
            description={managers===null?'Manager choices are temporarily unavailable. You can set the reporting line in Staff management.':undefined}/>}
          {person?.custom_role_name && <p className={styles.formHelp}>This account uses the <bdi>{person.custom_role_name}</bdi> custom role. Manage its role in Staff management.</p>}
        </RecordEditForm>
      </div>
    </section>}
    <section className={styles.directory} aria-labelledby="users-heading">
      <header className={styles.directoryHeader}>
        <h2 id="users-heading">{ctx?'Workspace accounts':'Active Super Admin accounts'}</h2>
        {!list.error && <span>{list.count ?? 0} total</span>}
      </header>
      {list.error ? <p className={styles.empty} role="alert">Accounts could not load. Refresh to try again.</p> :
        list.data.length ? <ul className={styles.list}>
          {list.data.map(row=>{
            const name=row.display_name || row.email || 'User'
            const scopedRemoval=wid && ctx && superAdmin && row.member_id!==user && actualRoles.has(row.member_id)
              ? <WorkspaceRemovalControl name={name} workspace={ctx.workspace.name} role={roleName(row)} keepsPlatformAccess={row.member_role==='super_admin'}
                owner={actualRoles.get(row.member_id)==='owner'} successors={ownerCandidates?.data?.filter(candidate=>candidate.member_id!==row.member_id)
                  .map(candidate=>({id:candidate.member_id,name:candidate.display_name || candidate.email || 'Workspace member'})) ?? []}
                action={removePlatformWorkspaceMember.bind(null,wid,row.member_id)}/>
              : null
            return <li key={row.member_id} className={styles.userRow}>
              <div className={styles.userIdentity}>
                <strong><bdi>{name}</bdi></strong>
                {row.member_id===user && <span className={styles.selfLabel}>You</span>}
                {row.email && row.email!==name && <small><bdi>{row.email}</bdi></small>}
                {row.job_title && <small><bdi>{row.job_title}</bdi></small>}
              </div>
              <div className={styles.userAccess}>
                <strong><bdi>{roleName(row)}</bdi></strong>
                {row.department_code && <small><bdi>{departmentNames.get(row.department_code) ?? row.department_code}</bdi></small>}
                {row.approval_pending ? <small className={styles.pending}>Awaiting approval</small>
                  : <small>Created <time dateTime={row.created_at}>{formatPortalTime(row.created_at)}</time></small>}
              </div>
              {(row.editable || scopedRemoval || (row.deletable && row.email)) && <div className={styles.userActions}>
                {row.editable && <Link href={path({edit:row.member_id})} className={buttonVariants({variant:'outline',size:'sm'})}
                  aria-label={'Edit '+name}><Pencil aria-hidden="true"/>Edit</Link>}
                {scopedRemoval && actualRoles.get(row.member_id)!=='owner' && row.member_role!=='super_admin' &&
                  <Link href={'/w/'+wid+'/settings/team?access='+row.member_id} className={buttonVariants({variant:'outline',size:'sm'})}
                    aria-label={'Permission groups for '+name}>Permission groups</Link>}
                {scopedRemoval && <StaffRowActions name={name} removalActions={scopedRemoval}>{null}</StaffRowActions>}
                {row.deletable && row.email && (ctx ? <RecordRemovalDialog label="Delete account" accessibleLabel={'Delete account for '+name}
                  size="sm" pendingLabel="Deleting…" confirmationEmail={row.email} action={removePlatformUser.bind(null,wid,row.member_id)}
                  description={<>Permanently delete the sign-in and profile for <strong><bdi>{name}</bdi></strong>? Shared work is kept, but personal time entries and completion history are removed. Transfer sole ownership before deletion.</>}/>
                  : <RecordRemovalDialog label="Revoke Super Admin" accessibleLabel={'Revoke Super Admin for '+name}
                    size="sm" pendingLabel="Revoking…" confirmationEmail={row.email} action={revokeSuperAdmin.bind(null,row.member_id)}
                    description={<><bdi>{name}</bdi> will lose platform-wide access. They’ll become a Member in each workspace. Ownership and sign-in stay intact.</>}/>)}
                {!ctx && row.deletable && row.email && <RecordRemovalDialog label="Delete account" accessibleLabel={'Permanently delete account for '+name}
                  size="sm" triggerVariant="ghost" confirmationEmail={row.email} pendingLabel="Deleting…"
                  action={removePlatformUser.bind(null,null,row.member_id)}
                  description={<>Permanently delete <bdi>{name}</bdi>’s sign-in and personal account, including personal time entries and completion history? Transfer any sole ownership before deleting.</>}/>}
              </div>}
            </li>
          })}
        </ul> : <p className={styles.empty}>No accounts to show.</p>}
      {(page>1 || (list.count ?? 0)>page*pageSize) && <nav className={styles.pagination} aria-label="Account pages">
        {page>1 && <Link className={buttonVariants({variant:'outline'})} href={path({page:String(page-1)})}>Previous</Link>}
        {(list.count ?? 0)>page*pageSize && <Link className={buttonVariants({variant:'outline'})} href={path({page:String(page+1)})}>Next</Link>}
      </nav>}
    </section>
    {!ctx && <>
      <section className={styles.directory} aria-labelledby="platform-invitations">
        <header className={styles.directoryHeader}><h2 id="platform-invitations">Super Admin invitations</h2></header>
        {pending?.error ? <p className={styles.empty} role="status">Invitation history is unavailable.</p> :
          recentInvitations.length ? <ul className={styles.list}>{recentInvitations.map(invite=>
            <li className={styles.userRow} key={invitationRowKey(invite)}>
              <div className={styles.userIdentity}><strong><bdi>{invite.display_name || invite.email}</bdi></strong>
                <small><bdi>{invite.email}</bdi></small><small>Invited by <bdi>{invite.inviter_name}</bdi></small></div>
              <div className={styles.userAccess}><strong><bdi>{invite.workspace_name}</bdi></strong>
                <small className="capitalize">{invite.status}</small>
                {invite.status==='pending' && <small>Expires <time dateTime={invite.expires_at}>{formatPortalTime(invite.expires_at)}</time></small>}</div>
              <div className={styles.userActions}><InvitationCancelControl invite={invite} from="platform"/></div>
            </li>)}</ul> : <p className={styles.empty}>No Super Admin invitations yet.</p>}
      </section>
      {unfinished?.data?.length ? <section className={styles.directory} aria-labelledby="unfinished-invitation-accounts">
        <header className={styles.directoryHeader}><h2 id="unfinished-invitation-accounts">Pending setup accounts</h2></header>
        <ul className={styles.list}>{unfinished.data.map(account=><li className={styles.userRow} key={account.invitation_id}>
          <div className={styles.userIdentity}><strong><bdi>{account.email}</bdi></strong>
            <small><bdi>{account.workspace_name}</bdi></small></div>
          <div className={styles.userAccess}><strong>Email verification pending</strong></div>
          <div className={styles.userActions}>
            <RecordRemovalDialog label="Remove setup account" accessibleLabel={'Remove setup account for '+account.email}
              size="sm" triggerVariant="ghost" confirmationEmail={account.email} pendingLabel="Removing…"
              action={removeUnfinishedInvitationAccount.bind(null,account.workspace_id,account.invitation_id,account.member_id)}
              description={<>Permanently remove the unfinished sign-in for <bdi>{account.email}</bdi> and revoke its setup link?</>}/>
          </div>
        </li>)}</ul>
      </section> : null}
      <section className={styles.directory} aria-labelledby="recoverable-accounts" id="recoverable">
        <header className={styles.directoryHeader}><h2 id="recoverable-accounts">Removed and unassigned accounts</h2></header>
        {recoverable?.error ? <p className={styles.empty} role="status">Recoverable accounts are unavailable.</p> :
          recoverable?.data.length ? <ul className={styles.list}>{recoverable.data.map(account=>
            <li className={styles.userRow} key={account.member_id}>
              <div className={styles.userIdentity}><strong><bdi>{account.display_name || account.email}</bdi></strong><small><bdi>{account.email}</bdi></small></div>
              <div className={styles.userAccess}><strong>{account.has_workspace?'Has workspace access':'No workspace access'}</strong>
                {account.workspace_name && <small>Removed from <bdi>{account.workspace_name}</bdi>
                  {account.removed_at && <> on <time dateTime={account.removed_at}>{formatPortalTime(account.removed_at)}</time></>}</small>}</div>
              <div className={styles.userActions}><DetailSheet title="Reinvite account" label="Reinvite" triggerSize="sm"
                description="Choose the workspace and role for this existing account.">
                <PlatformInviteForm workspaces={invitationWorkspaces?.data ?? []} account={{email:account.email,
                  name:account.display_name || account.email,workspace:account.workspace_id}}/>
              </DetailSheet></div>
            </li>)}</ul> : <p className={styles.empty}>No removed or unassigned accounts.</p>}
        {(recoveryPage>1 || (recoverable?.count ?? 0)>recoveryPage*pageSize) && <nav className={styles.pagination} aria-label="Recoverable account pages">
          {recoveryPage>1 && <Link className={buttonVariants({variant:'outline'})} href={path({recover:String(recoveryPage-1)})+'#recoverable'}>Previous</Link>}
          {(recoverable?.count ?? 0)>recoveryPage*pageSize && <Link className={buttonVariants({variant:'outline'})}
            href={path({recover:String(recoveryPage+1)})+'#recoverable'}>Next</Link>}
        </nav>}
      </section>
    </>}
  </main>
}
