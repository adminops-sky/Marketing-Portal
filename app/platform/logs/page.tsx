import { DatePickerField } from '@/components/ui/date-picker'
import { SearchPalette } from '@/modules/search/search-palette'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, RotateCcw, ClipboardList, LogIn, UserRound, Users } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Submit } from '@/components/submit'
import { z } from 'zod'
import { ProfileAvatar } from '@/modules/workspace/profile-avatar-image'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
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
  log_view_cleared:'Log view cleared',
  log_view_entry_removed:'Entry hidden from log view',
  log_view_entry_restored:'Entry restored to log view',
  staff_added:'Workspace access granted',
  staff_removed:'Workspace access removed',
  staff_access_changed:'Workspace permissions changed',
  staff_details_changed:'Staff details updated',
  staff_reporting_changed:'Reporting or target hours changed',
  report_reviewer_assigned:'Report reviewer assigned',
  report_reviewer_removed:'Report reviewer removed',
}

export default async function PlatformLogsPage({ searchParams }: {
  searchParams: Promise<{ category?: string | string[]; q?: string | string[]; before?: string | string[]; view?:string|string[]; notice?:string|string[]; from?:string|string[]; to?:string|string[] }>
}) {
  const [{ db, user }, query, role] = await Promise.all([authenticated(), searchParams, platformNavigationRole()])
  if (!role) notFound()
  const superAdmin = role === 'super-admin'
  const category = categories.find(option => option.value === query.category)?.value ?? 'all'
  const email = typeof query.q === 'string' ? query.q.trim().slice(0,254) : ''
  const cursor = typeof query.before === 'string' && /^\d+$/.test(query.before) ? Number(query.before) : 0
  const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null
  const removed = query.view==='removed'
  const today=portalWallTime(new Date()).day
  const minDay=new Date(Date.parse(today)-30*86_400_000).toISOString().slice(0,10)
  const from=z.iso.date().safeParse(query.from).data
  const to=z.iso.date().safeParse(query.to).data
  const invalid=Boolean((query.from && !from) || (query.to && !to) ||
    (from && (from<minDay || from>today || (to && from>to))) || (to && (to<minDay || to>today)))
  const filters = {category,person:email,from,to}
  const args = {category,person:email,before_event:before}
  const page=invalid ? null : await db.rpc('platform_user_log_page',{...args,removed,from_day:from ?? null,to_day:to ?? null})
  const legacy=['PGRST202','42883'].includes(page?.error?.code ?? '')
    ? await db.rpc('platform_user_log_view',{...args,removed}) : null
  const controls=!legacy || !['PGRST202','42883'].includes(legacy.error?.code ?? '')
  const olderReader=legacy && !controls && !removed ? await db.rpc('platform_user_events',args) : null
  const needsDates=Boolean((from || to) && legacy)
  const error=olderReader ? olderReader.error : legacy ? legacy.error : page?.error
  if (error && error.code !== '42501') console.error('Platform user logs unavailable', { code:error.code })
  const data=needsDates ? [] : page?.data?.items ?? olderReader?.data ?? legacy?.data
  const events=data?.slice(0,pageSize) ?? []
  const older=data && data.length>pageSize ? events.at(-1)?.event_id : undefined
  const filterCount=Number(category!=='all')+Number(Boolean(email))+Number(Boolean(from || to))
  const filtered=filterCount>0
  const notice = typeof query.notice==='string' && Object.hasOwn(notices,query.notice) ? notices[query.notice] : null

  function logPath(next?: number, showRemoved=removed, keepFilters=true) {
    const params = new URLSearchParams()
    if (keepFilters && category !== 'all') params.set('category',category)
    if (keepFilters && email) params.set('q',email)
    if (keepFilters && from) params.set('from',from)
    if (keepFilters && to) params.set('to',to)
    if (showRemoved) params.set('view','removed')
    if (next) params.set('before',String(next))
    return '/platform/logs' + (params.size ? '?' + params : '')
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <Brand/>
      <div className={styles.headerActions}>
        <SearchPalette key={'search:'+user}/>
        <NotificationCenter key={'notifications:'+user} viewerId={user}/>
        <Link href="/platform" className={buttonVariants({variant:'ghost',size:'sm'})}><ArrowLeft aria-hidden="true"/>Platform</Link>
      </div>
    </header>
    <div className={styles.logTitle}>
      <h1>User logs</h1>
      <p>{superAdmin ? 'Account and workspace activity visible for the last 30 days.'
        : 'Activity visible for the last 30 days in the workspaces you administer.'}</p>
    </div>
    <section className={styles.directory} aria-labelledby="user-activity">
      <header className={styles.directoryHeader}>
        <div><h2 id="user-activity">Activity</h2>
          {page?.data && <small className="text-muted-foreground">{page.data.total.toLocaleString()} matching {page.data.total===1 ? 'event' : 'events'}</small>}
        </div>
        {controls && <div className={styles.logHeadingActions}>
          <nav aria-label="Log visibility" className={styles.logTabs}>
            <Link href={logPath(undefined,false)} aria-current={!removed?'page':undefined}>Recent</Link>
            <Link href={logPath(undefined,true)} aria-current={removed?'page':undefined}>Removed</Link>
          </nav>
          {superAdmin && !error && !removed && <RecordRemovalDialog label="Clear all logs" accessibleLabel="Clear all logs from my view"
            size="default" triggerVariant="ghost" confirmation="all"
            description="Clear all events shown in your Recent view, across filters and pages. You can restore entries from Removed. The audit history is retained."
            action={removeUserLogs.bind(null,null,filters)}/>}
        </div>}
      </header>
      <form action="/platform/logs" className={styles.logFilters}>
        {removed && <input type="hidden" name="view" value="removed"/>}
        <FormSelect label="Event type" name="category" options={categories} defaultValue={category}/>
        <Field label="User or actor email"><Input name="q" type="search" maxLength={254} defaultValue={email}/></Field>
        {(!legacy || from || to) && <>
          <DatePickerField label="From date" name="from" min={minDay} max={today} defaultValue={from}/>
          <DatePickerField label="Through date" name="to" min={minDay} max={today} defaultValue={to}/>
        </>}
        <div className={styles.logFilterActions}>
          <Button type="submit" variant="secondary">Apply filters</Button>
          {filtered && <Link href={logPath(undefined,removed,false)} className={buttonVariants({variant:'ghost'})}>Clear filters ({filterCount})</Link>}
        </div>
      </form>
      {notice && <p className={styles.logNotice} role="status">{notice}</p>}
      {invalid ? <p className={styles.empty} role="alert">Choose an ordered range within the last 30 days.</p>
        : needsDates ? <p className={styles.empty} role="status">Date filters require the latest database update.</p>
        : error ? <p className={styles.empty} role="alert">{error.code === '42501'
        ? 'User logs require full staff management access in a workspace you administer.'
        : 'User logs are temporarily unavailable. Reload the page to try again.'}</p>
        : events.length ? <div className={styles.logRecords} role="region" aria-label="Activity records" tabIndex={0}>
          <ul className={styles.list}>
          {events.map(event => {
            const Icon=event.event_code==='signed_in' ? LogIn : event.event_code.startsWith('staff_') ? Users
              : event.event_code.startsWith('account_') ? UserRound : ClipboardList
            return <li key={event.event_id} className={styles.logRow}>
            <div className={styles.logEvent}>
              <Icon size={16} aria-hidden="true"/>
              <div><strong>{eventLabels[event.event_code] ?? 'User activity'}</strong>
              {event.workspace_name && <small><bdi>{event.workspace_name}</bdi></small>}</div>
            </div>
            <div className={styles.logEvent}>
              <ProfileAvatar initial={event.user_email ?? '?'} size={24}/>
              <div><span>{event.user_email ? <bdi>{event.user_email}</bdi> : 'Account unavailable'}</span>
              {event.actor_email && !event.same_user && <small>By <bdi>{event.actor_email}</bdi></small>}</div>
            </div>
            <time dateTime={event.happened_at} aria-label={formatPortalTime(event.happened_at)+' Cairo time'}>{formatPortalTime(event.happened_at)}</time>
            {controls && (removed ? <form action={restoreUserLog.bind(null,event.event_id,filters)}>
              <Submit secondary><RotateCcw size={14} aria-hidden="true"/>Restore</Submit>
            </form> : <RecordRemovalDialog label="Remove" accessibleLabel={'Remove '+(eventLabels[event.event_code] ?? 'user activity')+' log'}
              size="sm" triggerVariant="ghost" confirmation={String(event.event_id)}
              description="Remove this entry from your view. You can restore it from Removed."
              action={removeUserLogs.bind(null,event.event_id,filters)}/>)}
          </li>})}
        </ul></div> : <p className={styles.empty}>{filtered || before ? 'No events match this view.' : removed ? 'No removed events.' : 'No events in your recent view.'}</p>}
      {(before !== null || older) && <nav className={styles.pagination} aria-label="User log pages">
        {before !== null && <Link href={logPath()} className={buttonVariants({variant:'outline'})}>Newest events</Link>}
        {older && <Link href={logPath(older)} className={buttonVariants({variant:'outline'})}>Older events <ArrowRight aria-hidden="true"/></Link>}
      </nav>}
    </section>
  </main>
}
