import { Suspense } from 'react'
import { PendingInvitations, readInvitations, type InvitationFilters } from './pending-invitations'
import { formatPortalTime } from '@/lib/portal-time'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronRight, Plus, UserPlus, Users } from 'lucide-react'
import { PendingLink } from '@/components/pending-link'
import { buttonVariants } from '@/components/ui/button'
import { Pagination } from '@/components/pagination'
import { defaultPageSize, pageNumber, pageSize } from '@/lib/page-size'
import { authenticated } from '@/lib/supabase'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { hasPlatformAccess } from '@/modules/workspace/session'
import { declineAccount } from './approval-actions'
import { ApproveAccountForm } from './approve-account-form'
import { PlatformHeader } from './platform-header'
import styles from './platform.module.css'

export const metadata = { title: 'Platform' }

export default async function PlatformPage({ searchParams }: {
  searchParams: Promise<InvitationFilters>
}) {
  const [{ db, email, user, displayName, avatarRevision }, query, platformAdmin] = await Promise.all([authenticated(), searchParams, hasPlatformAccess()])
  const page = pageNumber(query.page)
  const approvalPage = pageNumber(query.approvalPage)
  const size = pageSize(query.size)
  const invitationPage = pageNumber(query.invitationPage)
  const invitations = readInvitations(db,query,invitationPage,size)
  const offset = (page - 1) * size
  const approvalOffset = (approvalPage - 1) * size
  const workspaceQuery = platformAdmin
    ? db.from('workspaces').select('id,name,organizations(name)', { count:'exact' })
    : db.from('workspaces').select('id,name,organizations(name),workspace_members!inner()', { count:'exact' })
      .eq('workspace_members.user_id',user).eq('workspace_members.role','admin')
  const [workspaces, approvals] = await Promise.all([
    workspaceQuery.order('name').order('id').range(offset, offset + size - 1),
    db.rpc('pending_account_approvals', { page_offset: approvalOffset, ...(size===defaultPageSize ? {} : { page_size:size }) }),
  ])
  const { data, error, count } = workspaces
  if (page > 1 && error?.code === 'PGRST103') redirect(platformPath({page:''}))
  if (error) throw new Error('Platform workspaces unavailable')
  if (!platformAdmin && !count) notFound()
  const requests = approvals.data ?? []
  // The last request of the last page was approved or declined.
  if (approvalPage > 1 && approvals.data && !requests.length) redirect(platformPath({approvalPage:''})+'#pending-accounts')
  const pending = requests[0]?.total ?? 0
  const assignments = requests.length
    ? await db.rpc('pending_account_workspace_options',{requested_members:requests.map(request=>request.user_id)})
    : null
  const workspaceOptions = new Map<string,{ value:string;label:string }[]>()
  for (const row of assignments?.data ?? []) {
    const options = workspaceOptions.get(row.member_id) ?? []
    options.push({value:row.workspace_id,label:row.workspace_name})
    workspaceOptions.set(row.member_id,options)
  }

  // Each list here turns its own pages, so a link changes one part of the address and keeps the rest.
  function platformPath(change: InvitationFilters) {
    const params = new URLSearchParams()
    for (const [key,value] of Object.entries({...query,...change})) if (typeof value === 'string' && value) params.set(key,value)
    return params.size ? '/platform?'+params : '/platform'
  }
  const resized = (rows: number) => platformPath({size:String(rows),page:'',approvalPage:'',invitationPage:''})

  const approvalSection = <section className={styles.directory} id="pending-accounts" aria-labelledby="platform-approvals">
    <header className={styles.directoryHeader}>
      <h2 id="platform-approvals">Account approvals</h2>
      {requests.length > 0 && <span>{pending} pending</span>}
    </header>
    {approvals.error ? <p className={styles.empty} role="alert">{approvals.error.code === '42501'
      ? 'Account approvals require full staff management access in a workspace you administer.'
      : 'Account approvals are temporarily unavailable.'}</p>
      : requests.length ? <ul className={styles.list}>
        {requests.map(request => <li key={request.user_id} className={styles.approvalRow}>
          <div className="min-w-0 wrap-anywhere">
            <strong><bdi>{request.email}</bdi></strong>
            <small>Requested <time dateTime={request.requested_at}>{formatPortalTime(request.requested_at)}</time></small>
          </div>
          <div className={styles.rowActions}>
            {request.email_confirmed ? assignments?.error
              ? <small role="alert">Workspace assignments are unavailable.</small>
              : <ApproveAccountForm member={request.user_id} email={request.email} workspaces={workspaceOptions.get(request.user_id) ?? []}/>
              : <span className="badge">Email unconfirmed</span>}
            {platformAdmin && <RecordRemovalDialog label="Decline" accessibleLabel={'Decline '+request.email} size="sm" triggerVariant="ghost"
              pendingLabel="Declining…" confirmation={request.email} action={declineAccount.bind(null,request.user_id)}
              description={<>Delete the sign-in of <bdi className="wrap-anywhere">{request.email}</bdi>? An invitation that is still open for this address ends too. They can register again.</>}/>}
          </div>
        </li>)}
      </ul> : <p className={styles.empty}>{platformAdmin ? 'No accounts are awaiting approval.' : 'No accounts in your managed workspaces are awaiting approval.'}</p>}
    <Pagination label="Approval pages" className={styles.pagination} page={approvalPage} size={size}
      total={pending} href={n => platformPath({approvalPage:String(n)})+'#pending-accounts'}
      sizeHref={n => resized(n)+'#pending-accounts'}/>
  </section>

  return <main className={styles.page}>
    <PlatformHeader viewer={user} email={email} name={displayName} photo={avatarRevision} superAdmin={platformAdmin} current="workspaces"/>
    <div className={styles.heading}>
      <div>
        <h1>{platformAdmin ? 'Platform administration' : 'Platform'}</h1>
        <p>{platformAdmin ? 'Open a workspace to manage its settings, members, and invitations.' : 'Choose a workspace you administer.'}</p>
      </div>
      <div className={styles.tools}>
        <Link href="/platform/invitations/new" className={buttonVariants({variant:'outline',size:'lg'})}><UserPlus aria-hidden="true"/>Invite workspace member</Link>
        <Link href="/?new=1" className={buttonVariants({size:'lg'})}><Plus aria-hidden="true"/>Create workspace</Link>
      </div>
    </div>
    {/* People waiting to get in come first. With nobody waiting, the workspaces do. */}
    {requests.length > 0 && approvalSection}
    <section className={styles.directory} aria-labelledby="platform-workspaces">
      <header className={styles.directoryHeader}>
        <h2 id="platform-workspaces">Workspaces</h2>
        <span>{count ?? 0} total</span>
      </header>
      {data.length > 0 ? <ul className={styles.list}>
        {data.map(item => <li key={item.id} className={styles.workspaceEntry}>
          <PendingLink prefetch={false} href={'/w/' + item.id} className={styles.workspaceLink}>
            <span className="workspace-initial" aria-hidden="true" data-initial={item.name.slice(0,1).toUpperCase()}/>
            <span><strong>{item.name}</strong>
              {item.organizations?.name && item.organizations.name !== item.name && <small>{item.organizations.name}</small>}
            </span>
            <ChevronRight size={16} className={styles.arrow} aria-hidden="true"/>
          </PendingLink>
          {platformAdmin && <Link prefetch={false} href={workspaceViewPath(item.id,'staff')} className={buttonVariants({variant:'ghost',size:'sm'})}
            aria-label={'Staff invitations in '+item.name}><UserPlus aria-hidden="true"/><span>Staff invitations</span></Link>}
          <Link prefetch={false} href={'/platform/users?workspace='+item.id} className={buttonVariants({variant:'ghost',size:'sm'})}
            aria-label={'Manage users in '+item.name}><Users aria-hidden="true"/><span>Manage users</span></Link>
        </li>)}
      </ul> : <div className={styles.empty}>
        <h3>{page === 1 ? 'No workspaces yet' : 'No workspaces on this page'}</h3>
        <p>{page === 1 ? 'Create the first workspace when you’re ready to add your team.' : 'Go back to see more workspaces.'}</p>
      </div>}
      <Pagination label="Workspace pages" className={styles.pagination} page={page} total={count ?? 0} size={size}
        href={n => platformPath({page:String(n)})} sizeHref={resized}/>
    </section>
    {requests.length === 0 && approvalSection}
    <Suspense fallback={<p role="status" className={styles.directory+' '+styles.empty}>Loading invitations…</p>}>
      <PendingInvitations read={invitations} query={query} page={invitationPage} size={size} workspaces={data} href={platformPath} sizeHref={resized}/>
    </Suspense>
  </main>
}
