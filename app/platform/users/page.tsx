import { staffInvitationHistory } from '@/modules/workspace/staff-email'
import { invitationRowKey, recentInvitationRows } from '@/modules/workspace/staff-invitation'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Pencil, Plus, ShieldCheck } from 'lucide-react'
import { z } from 'zod'
import { Field, Notice } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { Pagination } from '@/components/pagination'
import { buttonVariants } from '@/components/ui/button'
import { pageNumber, pageSize, sizeParam } from '@/lib/page-size'
import { formatPortalTime } from '@/lib/portal-time'
import { supabaseConfig } from '@/lib/config'
import { authenticated } from '@/lib/supabase'
import type { ApplicationDatabase } from '@/lib/database'
import { AssigneePicker } from '@/modules/workspace/assignee-picker'
import { staffManagerOptions } from '@/modules/workspace/staff-manager-options'
import { RecordEditForm, RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { directoryPage } from '@/modules/workspace/data'
import { hasPlatformAccess, requireWorkspace } from '@/modules/workspace/session'
import { WorkspaceRemovalControl } from '@/modules/workspace/member-lifecycle-controls'
import { StaffRowActions } from '@/modules/workspace/staff-row-actions'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { Person, PersonPhotos } from '@/modules/workspace/person'
import { platformAvatarPhotos, workspaceAvatarPhotos } from '@/modules/workspace/workspace-avatar-photos'
import { InvitationCancelControl } from '@/modules/workspace/invitation-cancel-control'
import { BulkBar, BulkPick, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { FormSection } from '../form-section'
import { AccountRoleFields } from './account-role-fields'
import { PlatformInviteForm } from './invite-form'
import { PlatformHeader } from '../platform-header'
import { createPlatformUser, deleteAccountsWithoutWorkspace, removePlatformUser, revokeSuperAdmin, removePlatformWorkspaceMember, savePlatformUser,
  removeUnfinishedInvitationAccount } from './actions'
import styles from '../platform.module.css'

export const metadata={title:'Manage users'}
type UserRow=ApplicationDatabase['public']['Functions']['platform_user_accounts']['Returns'][number]

export default async function PlatformUsers({searchParams}:{
  searchParams:Promise<{workspace?:string|string[];edit?:string|string[];create?:string;page?:string;recover?:string;size?:string;notice?:string}>
}) {
  const query=await searchParams
  const workspace=z.uuid().safeParse(query.workspace).data
  if (query.workspace!==undefined && !workspace) notFound()
  const wid=workspace ?? null
  const [{db,user,email,displayName,avatarRevision}, superAdmin, ctx]=await Promise.all([
    authenticated(),hasPlatformAccess(),workspace ? requireWorkspace(workspace) : null,
  ])
  if ((!ctx && !superAdmin) || (ctx && (!ctx.features.includes('staff') || (!superAdmin && ctx.role!=='admin')))) notFound()
  const canManage=!ctx || ctx.sectionLevels.staff==='full'
  const page=pageNumber(query.page)
  const size=pageSize(query.size)
  const editing=z.uuid().safeParse(query.edit).data
  if (query.edit!==undefined && (!editing || !canManage)) notFound()
  const creating=query.create==='1'
  // The creator chooses the first password, so workspace Admins send an invitation instead.
  if (creating && (!ctx || !superAdmin)) notFound()
  const recoveryPage=pageNumber(query.recover)
  const [list,target,departments,invitationWorkspaces,pending,recoverable,unfinished]=await Promise.all([
    db.rpc('platform_user_accounts',{wid},{count:'exact'}).order('created_at',{ascending:false}).order('member_id')
      .range((page-1)*size,page*size-1),
    editing ? db.rpc('platform_user_accounts',{wid}).eq('member_id',editing).maybeSingle() : null,
    ctx ? db.from('workspace_departments').select('code,name').eq('workspace_id',ctx.workspace.id).order('name') : null,
    !ctx ? db.rpc('platform_invitation_workspaces') : null,
    !ctx ? staffInvitationHistory(db,null) : null,
    !ctx ? directoryPage(recoveryPage,size,(from,to)=>db.rpc('platform_recoverable_accounts',undefined,{count:'exact'}).range(from,to)) : null,
    !ctx ? db.rpc('platform_unfinished_invitation_accounts') : null,
  ])
  if (list.error?.code==='42501' || list.error?.code==='PGRST103') notFound()
  if (target && !target.data?.editable) notFound()

  function path(values:Record<string,string>={}) {
    const params=new URLSearchParams(values)
    if (workspace) params.set('workspace',workspace)
    return '/platform/users'+(params.size?'?'+params:'')
  }

  const here={...sizeParam(size),...(page>1 ? {page:String(page)} : {}),...(recoveryPage>1 ? {recover:String(recoveryPage)} : {})}

  const visibleIds=list.data?.map(row=>row.member_id) ?? []
  async function owners() {
    const roles=wid && superAdmin && visibleIds.length ? await db.from('workspace_members')
      .select('user_id,role').eq('workspace_id',wid).in('user_id',visibleIds) : null
    const actual=new Map(roles?.data?.map(row=>[row.user_id,row.role]))
    return [actual,wid && [...actual.values()].includes('owner')
      ? await db.rpc('platform_user_accounts',{wid}).eq('approval_pending',false).order('display_name').order('member_id')
      : null] as const
  }
  const availableRoles=ctx?.builtinRoles.filter(option=>option.code!=='owner' && (superAdmin || !['admin','md'].includes(option.code))) ?? []
  const departmentRows=departments?.data ?? []
  const departmentNames=new Map(departmentRows.map(item=>[item.code,item.name]))
  const endpoint=supabaseConfig()?.url
  const localPasswordConfigured=process.env.NODE_ENV==='development' && !!process.env.INITIAL_PASSWORD_DEV_ONLY && !!endpoint
    && ['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname)
  const [[actualRoles,ownerCandidates],managers]=await Promise.all([owners(),ctx && creating ? staffManagerOptions(ctx,departmentNames) : []])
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
    <PlatformHeader viewer={user} email={email} name={displayName} photo={avatarRevision} superAdmin={superAdmin} current={ctx?'workspaces':'users'} workspace={workspace}/>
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
        <Link href={path(here)} className={buttonVariants({variant:'ghost'})}>Cancel</Link>
      </header>
      <div className={styles.userEditor}>
        <RecordEditForm kind="account" submitLabel={person?'Save changes':'Create account'}
          action={person ? savePlatformUser.bind(null,wid,person.member_id) : createPlatformUser.bind(null,wid)}>
          <FormSection title="Person" about="The name colleagues see in the portal.">
            <Field label="Display name"><Input name="name" autoComplete="off" required maxLength={80} defaultValue={person?.display_name}/></Field>
            <Field label="Job title"><Input name="title" autoComplete="off" maxLength={100} defaultValue={person?.job_title}/></Field>
            {person?.email && <Field label="Sign-in email"><Input value={person.email} readOnly type="email"/></Field>}
          </FormSection>
          {creating && <FormSection title="Sign-in" about="Share the password privately. The person can change it after signing in.">
            <Field label="Sign-in email"><Input name="email" autoComplete="off" type="email" required maxLength={254}/></Field>
            <Field label="Initial password"><Input name="password" autoComplete="new-password" type="password" required={!localPasswordConfigured} minLength={8} maxLength={128}
              aria-describedby="initial-password-help"/></Field>
            <p className={styles.wide+' '+styles.formHelp} id="initial-password-help">{localPasswordConfigured?'Leave the password blank to use the configured local test password.':'Use at least 8 characters for the password.'}</p>
          </FormSection>}
          {ctx && <FormSection title="Access" about={creating ? 'What they may open, and who they report to.' : 'What they may open.'}>
          {!person?.custom_role_name && roleOptions.length>0 && <AccountRoleFields
            options={roleOptions} departments={departmentRows}
            initialRole={person?.member_role ?? (roleOptions.some(option=>option.value==='member')?'member':roleOptions[0].value)}
            initialDepartment={person?.department_code ?? ''} editing={!!person}/>}
          {creating && <AssigneePicker label="Reports to" name="supervisor" options={managers ?? []} disabled={managers===null} emptyLabel="No manager"
            placeholder="Search managers" triggerLabel="Show reporting managers"
            description={managers===null?'Manager choices are temporarily unavailable. You can set the reporting line in Staff management.':undefined}/>}
          {person?.custom_role_name && <p className={styles.formHelp}>This account uses the <bdi>{person.custom_role_name}</bdi> custom role. Manage its role in Staff management.</p>}
          </FormSection>}
        </RecordEditForm>
      </div>
    </section>}
    <section className={styles.directory} aria-labelledby="users-heading">
      <header className={styles.directoryHeader}>
        <h2 id="users-heading">{ctx?'Workspace accounts':'Active Super Admin accounts'}</h2>
        {!list.error && <span>{list.count ?? 0} total</span>}
      </header>
      {list.error ? <p className={styles.empty} role="alert">Accounts could not load. Refresh to try again.</p> :
        list.data.length ? <PersonPhotos photos={ctx ? workspaceAvatarPhotos(ctx,visibleIds) : platformAvatarPhotos(db,visibleIds)}><ul className={styles.list+' '+styles.accounts}>
          {list.data.map(row=>{
            const name=row.display_name || row.email || 'User'
            const scopedRemoval=wid && ctx && superAdmin && row.member_id!==user && actualRoles.has(row.member_id)
              ? <WorkspaceRemovalControl name={name} workspace={ctx.workspace.name} role={roleName(row)} keepsPlatformAccess={row.member_role==='super_admin'}
                owner={actualRoles.get(row.member_id)==='owner'} successors={ownerCandidates?.data?.filter(candidate=>candidate.member_id!==row.member_id)
                  .map(candidate=>({id:candidate.member_id,name:candidate.display_name || candidate.email || 'Workspace member'})) ?? []}
                action={removePlatformWorkspaceMember.bind(null,wid,row.member_id)}/>
              : null
            const deletable=row.deletable ? row.email : null
            return <li key={row.member_id} className={styles.userRow}>
              <div className={styles.withPhoto}>
                <strong><Person id={row.member_id} name={name} size={32}/></strong>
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
              {(row.editable || scopedRemoval || deletable) && <div className={styles.userActions}>
                {row.editable && <Link href={path({...here,edit:row.member_id})} className={buttonVariants({variant:'outline',size:'sm'})}
                  aria-label={'Edit '+name}><Pencil aria-hidden="true"/>Edit</Link>}
                {(scopedRemoval || deletable) && <StaffRowActions name={name} removalActions={<>
                  {scopedRemoval}
                  {deletable && !ctx && <RecordRemovalDialog label="Revoke Super Admin" accessibleLabel={'Revoke Super Admin for '+name}
                    size="sm" triggerVariant="ghost" pendingLabel="Revoking…" confirmationEmail={deletable} action={revokeSuperAdmin.bind(null,row.member_id)}
                    description={<><bdi>{name}</bdi> will lose platform-wide access. They’ll become a Member in each workspace. Ownership and sign-in stay intact.</>}/>}
                  {deletable && <RecordRemovalDialog label="Delete account" accessibleLabel={(ctx?'Delete':'Permanently delete')+' account for '+name}
                    size="sm" pendingLabel="Deleting…" confirmationEmail={deletable} action={removePlatformUser.bind(null,wid,row.member_id)}
                    description={ctx
                      ? <>Permanently delete the sign-in and profile for <strong><bdi>{name}</bdi></strong>? Shared work is kept, but personal time entries and completion history are removed. Transfer sole ownership before deletion.</>
                      : <>Permanently delete <bdi>{name}</bdi>’s sign-in and personal account, including personal time entries and completion history? Transfer any sole ownership before deleting.</>}/>}
                </>}>
                  {scopedRemoval && actualRoles.get(row.member_id)!=='owner' && row.member_role!=='super_admin' &&
                    <Link href={'/w/'+wid+'/settings/team?access='+row.member_id}><ShieldCheck size={16} aria-hidden="true"/>Permission groups</Link>}
                </StaffRowActions>}
              </div>}
            </li>
          })}
        </ul></PersonPhotos> : <p className={styles.empty}>No accounts to show.</p>}
      <Pagination label="Account pages" className={styles.pagination} page={page} total={list.count ?? 0} size={size}
        href={n=>path({...here,page:String(n)})} sizeHref={n=>path({size:String(n)})}/>
    </section>
    {!ctx && <>
      <section className={styles.directory} aria-labelledby="platform-invitations">
        <header className={styles.directoryHeader}><h2 id="platform-invitations">Super Admin invitations</h2></header>
        {pending?.error ? <p className={styles.empty} role="status">Invitation history is unavailable.</p> :
          recentInvitations.length ? <ul className={styles.list+' '+styles.accounts}>{recentInvitations.map(invite=>
            <li className={styles.userRow} key={invitationRowKey(invite)}>
              <div><strong><bdi>{invite.display_name || invite.email}</bdi></strong>
                <small><bdi>{invite.email}</bdi></small><small>Invited by <bdi>{invite.inviter_name}</bdi></small></div>
              <div className={styles.userAccess}><strong><bdi>{invite.workspace_name}</bdi></strong>
                <small className="capitalize">{invite.status}</small>
                {invite.status==='pending' && <small>Expires <time dateTime={invite.expires_at}>{formatPortalTime(invite.expires_at)}</time></small>}</div>
              <div className={styles.userActions}><InvitationCancelControl invite={invite} from="platform"/></div>
            </li>)}</ul> : <p className={styles.empty}>No Super Admin invitations yet.</p>}
      </section>
      {unfinished?.data?.length ? <section className={styles.directory} aria-labelledby="unfinished-invitation-accounts">
        <header className={styles.directoryHeader}><h2 id="unfinished-invitation-accounts">Pending setup accounts</h2></header>
        <ul className={styles.list+' '+styles.accounts}>{unfinished.data.map(account=><li className={styles.userRow} key={account.invitation_id}>
          <div><strong><bdi>{account.email}</bdi></strong>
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
        <header className={styles.directoryHeader}><h2 id="recoverable-accounts">Removed and unassigned accounts</h2>
          {!!recoverable?.total && <span>{recoverable.total} total</span>}</header>
        {recoverable?.error ? <p className={styles.empty} role="status">Recoverable accounts are unavailable.</p> :
          recoverable?.rows.length ? <BulkRows noun="account" rows={recoverable.rows.filter(account=>!account.has_workspace).map(account=>
            ({id:account.member_id,name:account.email,version:account.email}))}>
          <div className={styles.logPick}><BulkPickAll/></div>
          <ul className={styles.list+' '+styles.accounts}>{recoverable.rows.map(account=>
            <li className={styles.userRow} key={account.member_id}>
              <div className={styles.picked}><BulkPick id={account.member_id}/>
                <div className={styles.withPhoto}><strong><Person id={account.member_id} name={account.display_name || account.email} size={32}/></strong>
                  {account.display_name && <small><bdi>{account.email}</bdi></small>}</div></div>
              <div className={styles.userAccess}>{account.has_workspace?'Still in a workspace':'No workspace'}
                {account.workspace_name && <small>Removed from <bdi>{account.workspace_name}</bdi>
                  {account.removed_at && <> on <time dateTime={account.removed_at}>{formatPortalTime(account.removed_at)}</time></>}</small>}</div>
              <div className={styles.userActions}>{!account.has_workspace && <RecordRemovalDialog label="Delete account" accessibleLabel={'Permanently delete account for '+(account.display_name || account.email)}
                size="icon" pendingLabel="Deleting…" confirmationEmail={account.email} action={removePlatformUser.bind(null,null,account.member_id)}
                description={<>Permanently delete the sign-in and profile for <strong><bdi>{account.display_name || account.email}</bdi></strong>? Shared work is kept, but personal time entries and completion history are removed.</>}/>}
                <DetailSheet title="Reinvite account" label="Reinvite" triggerSize="sm"
                description="Choose the workspace and role for this existing account.">
                <PlatformInviteForm workspaces={invitationWorkspaces?.data ?? []} account={{email:account.email,
                  name:account.display_name,workspace:account.workspace_id}}/>
              </DetailSheet></div>
            </li>)}</ul>
          <BulkBar actions={[{label:'Delete',done:'deleted',run:deleteAccountsWithoutWorkspace,
            confirm:'Their sign-ins, profiles, personal time entries and completion history are deleted for good. Shared work is kept.'}]}/>
          </BulkRows> : <p className={styles.empty}>No removed or unassigned accounts.</p>}
        <Pagination label="Recoverable account pages" className={styles.pagination} page={recoverable?.page ?? 1}
          total={recoverable?.total ?? 0} size={size} href={n=>path({...here,recover:String(n)})+'#recoverable'}
          sizeHref={n=>path({size:String(n)})+'#recoverable'}/>
      </section>
    </>}
  </main>
}
