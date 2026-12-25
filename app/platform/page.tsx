import { Suspense } from 'react'
import { PendingInvitations, type InvitationFilters } from './pending-invitations'
import { SearchPalette } from '@/modules/search/search-palette'
import { formatPortalTime } from '@/lib/portal-time'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowUpRight, Box, Building2, List, Plus, ShieldCheck, UserPlus, Users } from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { Brand } from '@/components/brand'
import { Button, buttonVariants } from '@/components/ui/button'
import { authenticated } from '@/lib/supabase'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { hasPlatformAccess } from '@/modules/workspace/session'
import { ApproveAccountForm } from './approve-account-form'
import styles from './platform.module.css'

export const metadata = { title: 'Platform' }

const PAGE_SIZE = 30

function pageNumber(value?: string) {
  const page = Number(value ?? 1)
  return Number.isSafeInteger(page) && page > 0 && page <= 100000 ? page : 1
}

export default async function PlatformPage({ searchParams }: {
  searchParams: Promise<InvitationFilters>
}) {
  const [{ db, email, user }, query, platformAdmin] = await Promise.all([authenticated(), searchParams, hasPlatformAccess()])
  const page = pageNumber(query.page)
  const approvalPage = pageNumber(query.approvalPage)
  const offset = (page - 1) * PAGE_SIZE
  const approvalOffset = (approvalPage - 1) * PAGE_SIZE
  const workspaceQuery = platformAdmin
    ? db.from('workspaces').select('id,name,organizations(name)', { count:'exact' })
    : db.from('workspaces').select('id,name,organizations(name),workspace_members!inner()', { count:'exact' })
      .eq('workspace_members.user_id',user).eq('workspace_members.role','admin')
  const [workspaces, approvals] = await Promise.all([
    workspaceQuery.order('name').order('id').range(offset, offset + PAGE_SIZE - 1),
    db.rpc('pending_account_approvals', { page_offset: approvalOffset }),
  ])
  const { data, error, count } = workspaces
  if (page > 1 && error?.code === 'PGRST103') redirect(platformPath(1,approvalPage))
  if (error) throw new Error('Platform workspaces unavailable')
  if (!platformAdmin && !count) notFound()
  const next = (count ?? 0) > offset + PAGE_SIZE
  const requests = approvals.data ?? []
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

  function platformPath(workspacePage: number, accountPage: number) {
    const params = new URLSearchParams()
    if (workspacePage > 1) params.set('page',String(workspacePage))
    if (accountPage > 1) params.set('approvalPage',String(accountPage))
    return params.size ? '/platform?'+params : '/platform'
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <Brand />
      <div className={styles.account}>
        <bdi>{email}</bdi>
        <SearchPalette key={'search:'+user}/>
        <NotificationCenter key={'notifications:'+user} viewerId={user}/>
        <Link href="/settings/account/password?from=platform" className={buttonVariants({variant:'ghost'})}>Change password</Link>
        <form action={signOut}><Button type="submit" variant="ghost">Sign out</Button></form>
      </div>
    </header>
    <div className={styles.heading}>
      <div>
        <span className={styles.role}><ShieldCheck size={15} aria-hidden="true"/>{platformAdmin ? 'Super Admin' : 'Workspace Admin'}</span>
        <h1>{platformAdmin ? 'Platform administration' : 'Platform'}</h1>
        <p>{platformAdmin ? 'Open a workspace to manage its settings, members, and invitations.' : 'Choose a workspace you administer.'}</p>
      </div>
      <nav className={styles.tools} aria-label="Platform tools">
        <Link href="/platform/invitations/new" className={buttonVariants({variant:'outline'})}><UserPlus aria-hidden="true"/>Invite workspace member</Link>
        {platformAdmin && <Link href="/platform/users" className={buttonVariants({variant:'outline'})}><Users aria-hidden="true"/>Super Admin accounts</Link>}
        <Link href="/platform/logs" className={buttonVariants({variant:'outline'})}><List aria-hidden="true"/>User logs</Link>
        <Link href="/settings/demo?from=platform" className={buttonVariants({variant:'outline'})}><Box aria-hidden="true"/>Demo workspace</Link>
        <Link href="/?new=1" className={buttonVariants()}><Plus aria-hidden="true"/>Create workspace</Link>
      </nav>
    </div>
    <section className={styles.directory} id="pending-accounts" aria-labelledby="platform-approvals">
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
            {request.email_confirmed ? assignments?.error
              ? <small role="alert">Workspace assignments are unavailable.</small>
              : <ApproveAccountForm member={request.user_id} email={request.email} workspaces={workspaceOptions.get(request.user_id) ?? []}/>
              : <span className="badge">Email unconfirmed</span>}
          </li>)}
        </ul> : <p className={styles.empty}>{approvalPage > 1 ? 'No requests on this page.'
          : platformAdmin ? 'No accounts are awaiting approval.' : 'No accounts in your managed workspaces are awaiting approval.'}</p>}
      {(approvalPage > 1 || pending > approvalOffset + PAGE_SIZE) && <nav className={styles.pagination} aria-label="Approval pages">
        {approvalPage > 1 && <Link className={buttonVariants({ variant:'outline' })}
          href={platformPath(page,approvalPage-1)+'#pending-accounts'}>Previous</Link>}
        {pending > approvalOffset + PAGE_SIZE && <Link className={buttonVariants({ variant:'outline' })}
          href={platformPath(page,approvalPage+1)+'#pending-accounts'}>Next</Link>}
      </nav>}
    </section>
    {/* Keep directory links in place while the invitation list streams in. */}
    <Suspense fallback={<p role="status">Loading invitations and workspaces…</p>}>
      <PendingInvitations query={query} page={pageNumber(query.invitationPage)} workspaces={data}/>
      <section className={styles.directory} aria-labelledby="platform-workspaces">
        <header className={styles.directoryHeader}>
          <h2 id="platform-workspaces">Workspaces</h2>
          <span>{count ?? 0} total</span>
        </header>
        {data.length > 0 ? <ul className={styles.list}>
          {data.map(item => <li key={item.id} className={styles.workspaceEntry}>
            <Link prefetch={false} href={'/w/' + item.id} className={styles.workspaceLink}>
              <Building2 size={18} className={styles.building} aria-hidden="true"/>
              <span><strong>{item.name}</strong>
                {item.organizations?.name && item.organizations.name !== item.name && <small>{item.organizations.name}</small>}
              </span>
              <ArrowUpRight size={16} className={styles.arrow} aria-hidden="true"/>
            </Link>
            {platformAdmin && <Link prefetch={false} href={workspaceViewPath(item.id,'staff')} className={buttonVariants({variant:'ghost',size:'sm'})}
              aria-label={'Staff invitations in '+item.name}>Staff invitations</Link>}
            <Link prefetch={false} href={'/platform/users?workspace='+item.id} className={buttonVariants({variant:'outline',size:'sm',className:styles.manageUsers})}
              aria-label={'Manage users in '+item.name}>Manage users</Link>
          </li>)}
        </ul> : <div className={styles.empty}>
          <h3>{page === 1 ? 'No workspaces yet' : 'No workspaces on this page'}</h3>
          <p>{page === 1 ? 'Create the first workspace when you’re ready to add your team.' : 'Go back to see more workspaces.'}</p>
        </div>}
        {(page > 1 || next) && <nav className={styles.pagination} aria-label="Workspace pages">
          {page > 1 && <Link prefetch={false} className={buttonVariants({ variant:'outline' })} href={platformPath(page-1,approvalPage)}>Previous</Link>}
          {next && <Link prefetch={false} className={buttonVariants({ variant:'outline' })} href={platformPath(page+1,approvalPage)}>Next</Link>}
        </nav>}
      </section>
    </Suspense>
  </main>
}
