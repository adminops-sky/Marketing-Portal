import { SearchPalette } from '@/modules/search/search-palette'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, RotateCcw, ShieldCheck } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Submit } from '@/components/submit'
import { formatPortalTime } from '@/lib/portal-time'
import { authenticated } from '@/lib/supabase'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { platformNavigationRole } from '@/modules/workspace/session'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { removeUserLogs, restoreUserLog } from './actions'
import styles from '../platform.module.css'

export const metadata = { title: 'User logs' }

const pageSize = 30
const notices:Record<string,string> = {
  removed:'Log removed from your view.', cleared:'User logs cleared from your view.', restored:'Log restored.',
  permission:'You no longer have access to this log.', rate:'Too many log changes. Wait a minute and try again.', error:'The log could not be restored. Try again.',
}
const categories = [
  { value:'all', label:'All events' },
  { value:'sign-in', label:'Sign-ins' },
  { value:'account', label:'Account changes' },
  { value:'staff', label:'Staff changes' },
  { value:'work', label:'Workspace activity' },
]
const workspaceEntities: Record<string, string> = {
  project: 'Project', task: 'Task', time_entry: 'Time entry', client_account: 'Client account',
  campaign: 'Campaign', listening_source: 'Listening source', report: 'Report',
}
const eventLabels: Record<string,string> = {
  platform_access_granted: 'Super Admin access granted',
  platform_access_revoked: 'Super Admin access revoked',
  signal_review_updated: 'Signal review changed',
  ...Object.fromEntries(['created','updated','deleted'].flatMap(action =>
    Object.entries(workspaceEntities).map(([key, label]) => [key + '_' + action, label + ' ' + action])
  )),
  segmentation_created: 'Segmentation rules saved',
  segmentation_updated: 'Segmentation rules changed',
  segmentation_deleted: 'Segmentation rules removed',
  section_permissions_created: 'Section permissions set',
  section_permissions_updated: 'Section permissions changed',
  section_permissions_deleted: 'Section permissions reset',
  signed_in:'Signed in',
  account_created:'Account created',
  account_updated:'Account details updated',
  photo_added:'Profile photo added',
  photo_replaced:'Profile photo replaced',
  photo_removed:'Profile photo removed',
  account_deleted:'Account deleted',
  account_approved:'Account approved',
  staff_added:'Workspace access granted',
  staff_removed:'Workspace access removed',
  staff_access_changed:'Workspace permissions changed',
  staff_details_changed:'Staff details updated',
  staff_reporting_changed:'Reporting or target hours changed',
  report_reviewer_assigned:'Report reviewer assigned',
  report_reviewer_removed:'Report reviewer removed',
}

export default async function PlatformLogsPage({ searchParams }: {
  searchParams: Promise<{ category?: string | string[]; q?: string | string[]; before?: string | string[]; view?:string|string[]; notice?:string|string[] }>
}) {
  const [{ db, user }, query, role] = await Promise.all([authenticated(), searchParams, platformNavigationRole()])
  if (!role) notFound()
  const superAdmin = role === 'super-admin'
  const category = categories.find(option => option.value === query.category)?.value ?? 'all'
  const email = typeof query.q === 'string' ? query.q.trim().slice(0,254) : ''
  const cursor = typeof query.before === 'string' && /^\d+$/.test(query.before) ? Number(query.before) : 0
  const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null
  const removed = query.view==='removed'
  const filters = {category,person:email}
  const args = {...filters,before_event:before}
  const response = await db.rpc('platform_user_log_view',{...args,removed})
  const controls = !['PGRST202','42883'].includes(response.error?.code ?? '')
  const {data,error} = !controls && !removed ? await db.rpc('platform_user_events',args) : response
  if (error && error.code !== '42501') console.error('Platform user logs unavailable', { code:error.code })
  const events = data?.slice(0,pageSize) ?? []
  const older = data && data.length > pageSize ? events.at(-1)?.event_id : undefined
  const filtered = category !== 'all' || Boolean(email)
  const notice = typeof query.notice==='string' && Object.hasOwn(notices,query.notice) ? notices[query.notice] : null

  function logPath(next?: number, showRemoved=removed, keepFilters=true) {
    const params = new URLSearchParams()
    if (keepFilters && category !== 'all') params.set('category',category)
    if (keepFilters && email) params.set('q',email)
    if (showRemoved) params.set('view','removed')
    if (next) params.set('before',String(next))
    return '/platform/logs' + (params.size ? '?' + params : '')
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <Brand/>
      <div className={styles.headerActions}><SearchPalette key={'search:'+user}/>
        <NotificationCenter key={'notifications:'+user} viewerId={user}/>
      <Link href="/platform" className={buttonVariants({variant:'ghost'})}>
        <ArrowLeft aria-hidden="true"/>Back to platform
      </Link></div>
    </header>
    <div className={styles.heading}>
      <div>
        <span className={styles.role}><ShieldCheck size={15} aria-hidden="true"/>{superAdmin ? 'Super Admin' : 'Workspace Admin'}</span>
        <h1>User logs</h1>
        <p>{superAdmin ? 'Account and workspace activity from the last 30 days.'
          : 'Activity from the last 30 days in the workspaces you administer.'}</p>
      </div>
    </div>
    <section className={styles.directory} aria-labelledby="user-activity">
      <header className={styles.directoryHeader}>
        <h2 id="user-activity">Activity</h2>
        {controls && <div className={styles.logHeadingActions}>
          <nav aria-label="Log visibility" className={styles.logTabs}>
            <Link href={logPath(undefined,false)} aria-current={!removed?'page':undefined}>Recent</Link>
            <Link href={logPath(undefined,true)} aria-current={removed?'page':undefined}>Removed</Link>
          </nav>
          {superAdmin && !error && !removed && <RecordRemovalDialog label="Clear all logs" accessibleLabel="Clear all logs from my view"
            size="default" triggerVariant="ghost" confirmation="all"
            description="Clear all retained events from your view, across filters and pages. The audit history is retained."
            action={removeUserLogs.bind(null,null,filters)}/>}
        </div>}
      </header>
      <form action="/platform/logs" className={styles.logFilters}>
        {removed && <input type="hidden" name="view" value="removed"/>}
        <FormSelect label="Event type" name="category" options={categories} defaultValue={category}/>
        <Field label="User or actor email"><Input name="q" type="search" maxLength={254} defaultValue={email}/></Field>
        <div className={styles.logFilterActions}>
          <Button type="submit" variant="secondary">Apply filters</Button>
          {filtered && <Link href={logPath(undefined,removed,false)} className={buttonVariants({variant:'ghost'})}>Clear filters</Link>}
        </div>
      </form>
      {notice && <p className={styles.logNotice} role="status">{notice}</p>}
      {error ? <p className={styles.empty} role="alert">{error.code === '42501'
        ? 'User logs require full staff management access in a workspace you administer.'
        : 'User logs are temporarily unavailable. Reload the page to try again.'}</p>
        : events.length ? <ul className={styles.list}>
          {events.map(event => <li key={event.event_id} className={styles.logRow}>
            <div>
              <strong>{eventLabels[event.event_code] ?? 'User activity'}</strong>
              {event.workspace_name && <small><bdi>{event.workspace_name}</bdi></small>}
            </div>
            <div>
              <span>{event.user_email ? <bdi>{event.user_email}</bdi> : 'Account unavailable'}</span>
              {event.actor_email && !event.same_user && <small>By <bdi>{event.actor_email}</bdi></small>}
            </div>
            <time dateTime={event.happened_at}>{formatPortalTime(event.happened_at)}</time>
            {controls && (removed ? <form action={restoreUserLog.bind(null,event.event_id,filters)}>
              <Submit secondary><RotateCcw size={14} aria-hidden="true"/>Restore</Submit>
            </form> : <RecordRemovalDialog label="Remove" accessibleLabel={'Remove '+(eventLabels[event.event_code] ?? 'user activity')+' log'}
              size="default" triggerVariant="ghost" confirmation={String(event.event_id)}
              description="Remove this entry from your view. You can restore it from Removed."
              action={removeUserLogs.bind(null,event.event_id,filters)}/>)}
          </li>)}
        </ul> : <p className={styles.empty}>{filtered || before ? 'No events match this view.' : removed ? 'No removed events.' : 'No events in your recent view.'}</p>}
      {(before !== null || older) && <nav className={styles.pagination} aria-label="User log pages">
        {before !== null && <Link href={logPath()} className={buttonVariants({variant:'outline'})}>Newest events</Link>}
        {older && <Link href={logPath(older)} className={buttonVariants({variant:'outline'})}>Older events <ArrowRight aria-hidden="true"/></Link>}
      </nav>}
    </section>
  </main>
}
