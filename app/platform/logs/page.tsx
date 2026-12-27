import { DatePickerField } from '@/components/ui/date-picker'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowRight, RotateCcw, ClipboardList, LogIn, UserRound, Users } from 'lucide-react'
import { BulkBar, BulkPick, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { Field } from '@/components/fields'
import { FilterForm } from '@/components/filter-form'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { PageSizes } from '@/components/pagination'
import { Submit } from '@/components/submit'
import { defaultPageSize, pageSize, pageSizes, sizeParam } from '@/lib/page-size'
import { z } from 'zod'
import { formatPortalDate, formatPortalTime, portalWallTime } from '@/lib/portal-time'
import { authenticated } from '@/lib/supabase'
import { platformNavigationRole } from '@/modules/workspace/session'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { changeUserLogs, removeUserLogs, restoreUserLog } from './actions'
import { LogActivity } from './log-activity'
import { PlatformHeader } from '../platform-header'
import styles from '../platform.module.css'

export const metadata = { title: 'User logs' }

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
  searchParams: Promise<{ category?: string | string[]; q?: string | string[]; before?: string | string[]; size?: string | string[]; view?:string|string[]; notice?:string|string[]; from?:string|string[]; to?:string|string[] }>
}) {
  const [{ db, user, email:viewerEmail, displayName, avatarRevision }, query, role] = await Promise.all([authenticated(), searchParams, platformNavigationRole()])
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
  const size = pageSize(query.size)
  const filters = {category,person:email,from,to,size}
  const args = {category,person:email,before_event:before}
  const page=invalid ? null : await db.rpc('platform_user_log_page',{...args,removed,from_day:from ?? null,to_day:to ?? null,
    ...(size===defaultPageSize ? {} : {page_size:size})})
  const legacy=['PGRST202','42883'].includes(page?.error?.code ?? '')
    ? await db.rpc('platform_user_log_view',{...args,removed}) : null
  const controls=!legacy || !['PGRST202','42883'].includes(legacy.error?.code ?? '')
  const olderReader=legacy && !controls && !removed ? await db.rpc('platform_user_events',args) : null
  const needsDates=Boolean((from || to) && legacy)
  const error=olderReader ? olderReader.error : legacy ? legacy.error : page?.error
  if (error && error.code !== '42501') console.error('Platform user logs unavailable', { code:error.code })
  const data=needsDates ? [] : page?.data?.items ?? olderReader?.data ?? legacy?.data
  // Older databases send 30 events and cannot send more.
  const shown=legacy ? Math.min(size,defaultPageSize) : size
  const events=data?.slice(0,shown) ?? []
  const byDay=Map.groupBy(events,event=>portalWallTime(event.happened_at).day)
  // The daily counts arrive with migration 20261226160000. Until then the list stands alone.
  const days=page?.data?.days
  const older=data && data.length>shown ? events.at(-1)?.event_id : undefined
  const filterCount=Number(category!=='all')+Number(Boolean(email))+Number(Boolean(from || to))
  const filtered=filterCount>0
  const notice = typeof query.notice==='string' && Object.hasOwn(notices,query.notice) ? notices[query.notice] : null

  function logPath(next?: number, showRemoved=removed, keepFilters=true, rows=size) {
    const params = new URLSearchParams(sizeParam(rows))
    if (keepFilters && category !== 'all') params.set('category',category)
    if (keepFilters && email) params.set('q',email)
    if (keepFilters && from) params.set('from',from)
    if (keepFilters && to) params.set('to',to)
    if (showRemoved) params.set('view','removed')
    if (next) params.set('before',String(next))
    return '/platform/logs' + (params.size ? '?' + params : '')
  }

  return <main className={styles.page}>
    <PlatformHeader viewer={user} email={viewerEmail} name={displayName} photo={avatarRevision} superAdmin={superAdmin} current="logs"/>
    <div className={styles.heading}>
      <div><h1>User logs</h1>
      <p>{superAdmin ? 'Account and workspace activity visible for the last 30 days.'
        : 'Activity visible for the last 30 days in the workspaces you administer.'}</p></div>
    </div>
    <section className={styles.directory} aria-labelledby="user-activity">
      <header className={styles.directoryHeader}>
        <div><h2 id="user-activity">Activity</h2>
          {page?.data && <small>{page.data.total.toLocaleString()} matching {page.data.total===1 ? 'event' : 'events'}</small>}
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
      <FilterForm action="/platform/logs" className={styles.logFilters}>
        {removed && <input type="hidden" name="view" value="removed"/>}
        {size!==defaultPageSize && <input type="hidden" name="size" value={size}/>}
        <FormSelect label="Event type" name="category" options={categories} defaultValue={category}/>
        <Field label="User or actor email"><Input key={email} name="q" type="search" maxLength={254} defaultValue={email}/></Field>
        {(!legacy || from || to) && <>
          <DatePickerField key={'from'+from} label="From date" name="from" min={minDay} max={today} defaultValue={from}/>
          <DatePickerField key={'to'+to} label="Through date" name="to" min={minDay} max={today} defaultValue={to}/>
        </>}
        <div className={styles.logFilterActions}>
          <Button type="submit" variant="secondary">Apply filters</Button>
          {filtered && <Link href={logPath(undefined,removed,false)} className={buttonVariants({variant:'ghost'})}>Clear filters ({filterCount})</Link>}
        </div>
      </FilterForm>
      {notice && <p className={styles.logNotice} role="status">{notice}</p>}
      {!error && !!days?.length && <LogActivity days={days} from={from ?? minDay} to={to ?? today}/>}
      {invalid ? <p className={styles.empty} role="alert">Choose an ordered range within the last 30 days.</p>
        : needsDates ? <p className={styles.empty} role="status">Date filters require the latest database update.</p>
        : error ? <p className={styles.empty} role="alert">{error.code === '42501'
        ? 'User logs require full staff management access in a workspace you administer.'
        : 'User logs are temporarily unavailable. Reload the page to try again.'}</p>
        : events.length ? <BulkRows noun="entry" rows={controls ? events.map(event=>({id:String(event.event_id),
          name:[eventLabels[event.event_code] ?? 'User activity',event.user_email,formatPortalTime(event.happened_at)].filter(Boolean).join(' · ')})) : []}>
          {controls && <div className={styles.logPick}><BulkPickAll/></div>}
          <div className={styles.logRecords} role="region" aria-label="Activity records" tabIndex={0}>
          {[...byDay].map(([day,entries]) => <section key={day} aria-labelledby={'day-'+day}>
          <h3 id={'day-'+day} className={styles.logDay}>{day===today ? 'Today' : formatPortalDate(day+'T12:00:00Z')}</h3>
          <ul className={styles.list}>
          {entries.map(event => {
            const Icon=event.event_code==='signed_in' ? LogIn : event.event_code.startsWith('staff_') ? Users
              : event.event_code.startsWith('account_') ? UserRound : ClipboardList
            const label=eventLabels[event.event_code] ?? 'User activity'
            return <li key={event.event_id} className={styles.logRow}>
            <span className={styles.logMark}><BulkPick id={String(event.event_id)}/><Icon size={16} aria-hidden="true"/></span>
            <div><strong>{label}</strong>
              {event.workspace_name && <small><bdi>{event.workspace_name}</bdi></small>}</div>
            <div><span>{event.user_email ? <bdi>{event.user_email}</bdi> : 'Account unavailable'}</span>
              {event.actor_email && !event.same_user && <small>By <bdi>{event.actor_email}</bdi></small>}</div>
            <time dateTime={event.happened_at} aria-label={formatPortalTime(event.happened_at)+' Cairo time'}>{formatPortalTime(event.happened_at).split(', ').at(-1)}</time>
            {controls && (removed ? <form action={restoreUserLog.bind(null,event.event_id,filters)}>
              <Submit secondary><RotateCcw size={14} aria-hidden="true"/>Restore</Submit>
            </form> : <RecordRemovalDialog label="Remove" accessibleLabel={'Remove '+label+' log'}
              size="icon" triggerVariant="ghost" confirmation={String(event.event_id)}
              description="Remove this entry from your view. You can restore it from Removed."
              action={removeUserLogs.bind(null,event.event_id,filters)}/>)}
          </li>})}
        </ul></section>)}</div>
          <BulkBar actions={[removed ? {label:'Restore',done:'restored',run:changeUserLogs.bind(null,false)}
            : {label:'Remove',done:'removed from your view',run:changeUserLogs.bind(null,true),confirm:'You can restore them from Removed.'}]}/>
          </BulkRows> : <p className={styles.empty}>{filtered || before ? 'No events match this view.' : removed ? 'No removed events.' : 'No events in your recent view.'}</p>}
      {(before !== null || older || events.length>pageSizes[0]) && <nav className={'pagination '+styles.pagination} aria-label="User log pages">
        <PageSizes size={size} href={rows=>logPath(undefined,removed,true,rows)}/>
        {before !== null && <Link href={logPath()} className={buttonVariants({variant:'outline'})}>Newest events</Link>}
        {older && <Link href={logPath(older)} className={buttonVariants({variant:'outline'})}>Older events <ArrowRight aria-hidden="true"/></Link>}
      </nav>}
    </section>
  </main>
}
